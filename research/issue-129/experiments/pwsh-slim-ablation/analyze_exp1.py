#!/usr/bin/env python3
"""实验 1（pwsh-slim 三因子消融 2x2x2=8 臂）结果汇总与统计分析。

数据来源：
  - bench runs/attempts_<arm>_r*.jsonl（作答阶段记录）与 results_<arm>_r*.jsonl（after 判分记录）
  - bench runs/_logs/<rid>/session 下的原始会话事件（只读解析，不复制原始会话）
  - 插件运行日志 pwsh-ab-eval.ndjson（apply / redirect / redirect-result-error 等事件）
  - bench runs/_setup/verified_<experiment>.json（setup 通行证，仅取版本与保真状态）
"""
import argparse, collections, concurrent.futures, glob, json, math, os, random, re, statistics, sys, time
from datetime import datetime, timezone

BENCH_DIR = "D:/lib/dsh-bench-v1.3.1"
sys.path.insert(0, os.path.join(BENCH_DIR, "bench"))
import events as bench_events  # 支持 .jsonl / .jsonl.zstd

ARM_ORDER = ["amp-000", "amp-100", "amp-010", "amp-001", "amp-110", "amp-101", "amp-011", "amp-111"]
EXPECTED_PER_ARM = 87
# clean27 的 27 道计分题 x3 遍；office O06/O08 各 3 遍只做结构校验，不进正确率。
EXPECTED_SCORED_PER_ARM = 81
EXPECTED_STRUCTURAL_PER_ARM = 6
BOOT_SEED = 20261215
N_BOOT = 10000
PWSH_ROUTING_NOTE = (
    "Routing: on Windows, run ordinary shell, file search, git, build, test, and script commands with fl_bash instead (Bash syntax, much lower overhead). "
    "Keep this pwsh tool for Windows-native PowerShell work: registry, Windows services, PowerShell modules, COM/.NET automation, WinRT/OCR. "
    "Sandbox limits: under the DSH Windows sandbox, WMI/CIM is blocked in both restricted modes, and read-only mode runs in ConstrainedLanguage so COM objects and non-core .NET static calls fail; a denied command carries a [sandbox: ...] marker — follow the escalation guidance below instead of retrying elsewhere."
)

POSIX_COMMANDS = {
    "ls", "cat", "grep", "find", "git", "npm", "node", "python", "pytest", "sed", "awk", "echo",
    "mkdir", "cp", "mv", "rm", "touch", "curl", "wget", "head", "tail", "wc", "sort", "uniq",
    "cut", "tr", "tee", "xargs", "pwd", "cd", "python3", "pip", "pip3", "diff", "cmp", "printf",
    "basename", "dirname", "realpath", "seq", "nl", "tac", "comm", "paste", "fold", "du",
    "md5sum", "sha256sum", "base64",
}
PS_VERBS = {
    "add", "clear", "close", "compare", "complete", "convert", "convertfrom", "convertto", "copy", "disable",
    "enable", "enter", "exit", "expand", "export", "find", "foreach", "format", "get", "group", "hide",
    "import", "install", "invoke", "join", "lock", "measure", "move", "new", "open", "optimize", "out",
    "pop", "protect", "push", "read", "receive", "register", "remove", "rename", "repair", "request",
    "reset", "resize", "resolve", "restart", "restore", "resume", "save", "search", "select", "send",
    "set", "show", "skip", "split", "start", "step", "stop", "submit", "suspend", "switch", "tee",
    "test", "trace", "unblock", "uninstall", "unlock", "unprotect", "unregister", "update", "use", "wait",
    "watch", "where", "write",
}
PS_ALIASES = {
    "gci", "gcm", "gi", "gp", "gps", "gsv", "gv", "gl", "gm", "gdr", "gal", "gni", "gjb", "ghy",
    "gc", "gcb", "gcd", "gcl", "gcs", "gkl", "sl", "ni", "ri", "si", "cpi", "mi", "rni", "cli",
    "sc", "ac", "ii", "iex", "iwr", "irm", "select", "where", "foreach", "?", "%", "type", "clear",
    "kill", "man", "mount", "ps", "dir",
}
VERB_NOUN_RX = re.compile(r"^([A-Za-z]+)-([A-Za-z][A-Za-z0-9]*)$")
PS_VAR_RX = re.compile(r"\$(?:env:|_\b|true\b|false\b|null\b|PSVersionTable\b|LASTEXITCODE\b|ErrorActionPreference\b|PSScriptRoot\b|PSItem\b)", re.I)
PS_LITERAL_RX = re.compile(r"@\{|@'|@\"|\[[A-Za-z_][\w.]*\]::|[A-Za-z_][\w.]*::[A-Za-z_]")
PS_PARAM_RX = re.compile(r"\s-(?:Force|Recurse|ErrorAction|ErrorVariable|OutVariable|OutBuffer|WarningAction|WarningVariable|PipelineVariable|InformationAction|Verbose|Debug|WhatIf|Confirm|PassThru|NoNewline|Raw|LiteralPath|Filter|Include|Exclude|Depth|Encoding|Name|Value|Property|File|Directory|Path)\b")
PS_OPERATOR_RX = re.compile(r"\s-(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|replace|split|join)\b", re.I)
PS_ASSIGN_RX = re.compile(r"(?:^|[;\n])\s*\$[A-Za-z_][A-Za-z0-9_:]*\s*=")
PS_SCRIPT_RX = re.compile(r"\.(?:ps1|psm1|psd1)$", re.I)
TOKEN_RX = re.compile(r"^[^\s;|&<>()\"']+")
SEGMENT_SPLIT_RX = re.compile(r"[|;&\n(){}]+")
PWSH_KNOWN_KEYS = {"description", "command", "timeoutMs", "workdir", "run_in_background", "sandbox_permissions", "justification"}
INVALID_OUTPUT_MARKERS = ("INVALID_TOOL_OUTPUT", "ToolOutputError", "ToolNotFoundError")


def first_token(text):
    if not isinstance(text, str):
        return None
    s = text.lstrip()
    if not s:
        return None
    m = TOKEN_RX.match(s)
    return m.group(0) if m else None


def contains_ps_syntax(text):
    if PS_VAR_RX.search(text) or PS_LITERAL_RX.search(text) or PS_PARAM_RX.search(text) or PS_OPERATOR_RX.search(text) or PS_ASSIGN_RX.search(text):
        return True
    for seg in (p.strip() for p in SEGMENT_SPLIT_RX.split(text)):
        if not seg:
            continue
        tok = first_token(seg)
        if not tok:
            continue
        if tok.lower() in PS_ALIASES:
            return True
        m = VERB_NOUN_RX.match(tok)
        if m and m.group(1).lower() in PS_VERBS:
            return True
        if PS_SCRIPT_RX.search(tok):
            return True
    return False


def analyze_pwsh_command(command):
    """与插件 lib/redirect.js 的 analyzePwshCommand 同口径：POSIX 首 token 且无 PowerShell 语法。"""
    if not isinstance(command, str):
        return {"posix": False, "first_token": None, "reason": "invalid-command"}
    text = command.strip()
    if not text:
        return {"posix": False, "first_token": None, "reason": "empty-command"}
    tok = first_token(text)
    if not tok:
        return {"posix": False, "first_token": None, "reason": "unparseable-first-token"}
    if PS_SCRIPT_RX.search(tok):
        return {"posix": False, "first_token": tok, "reason": "powershell-script"}
    if contains_ps_syntax(text):
        return {"posix": False, "first_token": tok, "reason": "powershell-syntax"}
    if tok.startswith("./") or tok.startswith("../") or tok.lower() in POSIX_COMMANDS:
        return {"posix": True, "first_token": tok, "reason": "ok"}
    return {"posix": False, "first_token": tok, "reason": "not-whitelisted"}


def dispatch_block_reason(args):
    """与插件 evaluateDispatch 同口径；返回 None 表示 M=1 时会被重定向。"""
    if not isinstance(args, dict):
        return "invalid-args"
    if "sandbox_permissions" in args or "justification" in args:
        return "escalation-args"
    if any(k not in PWSH_KNOWN_KEYS for k in args.keys()):
        return "unknown-args"
    verdict = analyze_pwsh_command(args.get("command"))
    return None if verdict["posix"] else verdict["reason"]


def factors_of(arm):
    if not re.match(r"^amp-[01]{3}$", arm):
        raise SystemExit("unexpected arm id: " + arm)
    bits = arm[4:]
    return {"description": bits[0] == "1", "promptSection": bits[1] == "1", "dispatch": bits[2] == "1"}


def arm_id_from_config(config):
    if not isinstance(config, dict):
        return None
    return "amp-" + ("1" if config.get("description") is True else "0") + ("1" if config.get("promptSection") is True else "0") + ("1" if config.get("dispatch") is True else "0")


def load_jsonl(path):
    rows = []
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except ValueError:
                    continue
    except OSError:
        pass
    return rows


def record_has_grader_error(r):
    detail = r.get("detail")
    return isinstance(detail, dict) and "grader_error" in detail


def record_is_structural(r):
    return r.get("grade_status") == "structural_only"


def record_is_answered(r):
    return str(r.get("status")) == "ok"


def record_is_graded(r):
    return (record_is_answered(r) and r.get("pass") is not None
            and r.get("graded", True) is not False
            and not record_has_grader_error(r) and not record_is_structural(r))


def prefer_record(prev, cur):
    if prev is None:
        return cur
    pg, cg = record_is_graded(prev), record_is_graded(cur)
    if pg and not cg:
        return prev
    if cg and not pg:
        return cur
    return cur if (cur.get("ts") or 0) >= (prev.get("ts") or 0) else prev


def load_arm_records(runs_dir, arms, experiment=None):
    raw = []
    for arm in arms:
        files = sorted(glob.glob(os.path.join(runs_dir, "attempts_%s_r*.jsonl" % arm))) + \
                sorted(glob.glob(os.path.join(runs_dir, "results_%s_r*.jsonl" % arm)))
        for fp in files:
            for r in load_jsonl(fp):
                if r.get("arm") != arm:
                    continue
                raw.append(r)
    exp_counts = collections.Counter((r.get("experiment") or {}).get("id") for r in raw)
    exp_counts.pop(None, None)
    if experiment is None and exp_counts:
        experiment = exp_counts.most_common(1)[0][0]
    selected, dropped = {}, 0
    for r in raw:
        if experiment is not None and (r.get("experiment") or {}).get("id") != experiment:
            dropped += 1
            continue
        key = (r.get("arm"), r.get("task_id"), r.get("rep"))
        selected[key] = prefer_record(selected.get(key), r)
    return selected, experiment, dropped


def flatten_text(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for block in content:
            if isinstance(block, dict) and isinstance(block.get("text"), str):
                parts.append(block["text"])
        return "\n".join(parts)
    return ""


def parse_args_dict(raw):
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            val = json.loads(raw)
            return val if isinstance(val, dict) else {}
        except ValueError:
            return {}
    return {}


def parse_session(session_dir):
    """只读解析单个 rid 的会话事件，返回工具调用/报错/路由/提示词可见性统计。"""
    out = {
        "session_files": 0, "system_blocks": 0, "d_seen": False, "c_seen": False, "note_in_system": False,
        "run_code_calls": 0, "fl_bash_calls": 0, "pwsh_calls": 0, "pwsh_posix_calls": 0, "pwsh_posix_tokens": [],
        "pwsh_other_calls": 0, "pwsh_dispatch_eligible_calls": 0, "pwsh_posix_blocked_by_args": 0,
        "pwsh_call_details": [], "fl_bash_errors": 0, "pwsh_errors": 0, "run_code_errors": 0,
        "top_level_errors": 0, "nested_tool_errors": 0, "other_tool_errors": 0, "tool_errors_total": 0,
        "other_tool_calls": {}, "invalid_output_markers": 0, "dispatch_results": 0, "call_results": {},
    }
    files = bench_events._session_files(session_dir) if session_dir else []
    out["session_files"] = len(files)
    top_starts, nested_starts = [], []
    top_results, nested_results = {}, {}
    for fp in files:
        for ev in bench_events.iter_jsonl(fp):
            etype = ev.get("type")
            data = ev.get("data") or {}
            if etype == "system/message":
                msg = data.get("message") or ev.get("message") or {}
                content = msg.get("content")
                if isinstance(content, str):
                    content = [{"type": "text", "text": content}]
                if isinstance(content, list):
                    for block in content:
                        if not isinstance(block, dict) or not isinstance(block.get("text"), str):
                            continue
                        text = block["text"]
                        out["system_blocks"] += 1
                        if PWSH_ROUTING_NOTE in text:
                            out["note_in_system"] = True
                            if text.strip() == PWSH_ROUTING_NOTE:
                                out["c_seen"] = True
                            elif "pwsh: {" in text:
                                out["d_seen"] = True
            elif etype == "tool/call":
                top_starts.append({"name": data.get("name"), "arguments": parse_args_dict(data.get("arguments")), "callId": data.get("callId")})
            elif etype == "tool/result":
                msg = data.get("message") or {}
                cid = msg.get("toolCallId") or msg.get("callId") or msg.get("id")
                is_err = bool(msg.get("isError"))
                content = msg.get("content")
                if cid is not None:
                    top_results[str(cid)] = {"isError": is_err, "content": content}
                    out["call_results"][str(cid)] = is_err
            elif etype == "tool/ptc-dispatch-start":
                nested_starts.append({"name": data.get("name"), "arguments": parse_args_dict(data.get("arguments")), "subCallId": data.get("subCallId")})
            elif etype == "tool/ptc-dispatch":
                cid = data.get("subCallId")
                if cid is not None:
                    nested_results[str(cid)] = {"isError": bool(data.get("isError")), "content": data.get("content")}
                    out["call_results"][str(cid)] = bool(data.get("isError"))
    out["dispatch_results"] = len(nested_results)
    for res in list(top_results.values()) + list(nested_results.values()):
        text = flatten_text(res.get("content"))
        if any(marker in text for marker in INVALID_OUTPUT_MARKERS):
            out["invalid_output_markers"] += 1

    def count_pwsh(args, is_err):
        out["pwsh_calls"] += 1
        if is_err:
            out["pwsh_errors"] += 1
        verdict = analyze_pwsh_command(args.get("command") if isinstance(args, dict) else None)
        block = dispatch_block_reason(args)
        out["pwsh_call_details"].append({
            "command": (args.get("command") or "")[:200] if isinstance(args.get("command"), str) else None,
            "first_token": verdict["first_token"], "posix": verdict["posix"], "reason": verdict["reason"],
            "dispatch_eligible": verdict["posix"] and block is None,
            "dispatch_block_reason": block if verdict["posix"] else None,
            "argument_keys": sorted(args.keys()) if isinstance(args, dict) else [],
            "isError": is_err,
        })
        if verdict["posix"]:
            out["pwsh_posix_calls"] += 1
            out["pwsh_posix_tokens"].append(verdict["first_token"])
            if block is None:
                out["pwsh_dispatch_eligible_calls"] += 1
            else:
                out["pwsh_posix_blocked_by_args"] += 1
        else:
            out["pwsh_other_calls"] += 1

    other_calls = collections.Counter()

    def count_named(name, args, is_err, errors_key):
        if name == "pwsh":
            count_pwsh(args, is_err)
        elif name == "fl_bash":
            out["fl_bash_calls"] += 1
            if is_err:
                out["fl_bash_errors"] += 1
        elif name == "run_code":
            out["run_code_calls"] += 1
            if is_err:
                out["run_code_errors"] += 1
        else:
            other_calls[str(name)] += 1
            if is_err:
                out[errors_key] += 1

    for start in top_starts:
        name = start.get("name")
        res = top_results.get(str(start.get("callId"))) or {}
        is_err = bool(res.get("isError"))
        if is_err:
            out["top_level_errors"] += 1
        count_named(name, start["arguments"], is_err, "other_tool_errors")
    for start in nested_starts:
        name = start.get("name")
        res = nested_results.get(str(start.get("subCallId"))) or {}
        is_err = bool(res.get("isError"))
        if is_err:
            out["nested_tool_errors"] += 1
        count_named(name, start["arguments"], is_err, "other_tool_errors")
    out["other_tool_calls"] = dict(other_calls)
    out["tool_errors_total"] = out["top_level_errors"] + out["nested_tool_errors"]
    return out


def t_critical_95(df):
    table = {1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228,
             11: 2.201, 12: 2.179, 13: 2.160, 14: 2.145, 15: 2.131, 16: 2.120, 17: 2.110, 18: 2.101, 19: 2.093, 20: 2.086,
             21: 2.080, 22: 2.074, 23: 2.069, 24: 2.064, 25: 2.060, 26: 2.056, 27: 2.052, 28: 2.048, 29: 2.045, 30: 2.042}
    return table.get(df, 1.96)


def bootstrap_mean_ci(values, rng, n_boot=N_BOOT):
    if not values:
        return None
    n = len(values)
    means = []
    for _ in range(n_boot):
        total = 0.0
        for _ in range(n):
            total += values[rng.randrange(n)]
        means.append(total / n)
    means.sort()
    lo = means[int(0.025 * (len(means) - 1))]
    hi = means[int(0.975 * (len(means) - 1))]
    return [round(lo, 6), round(hi, 6)]


def bootstrap_task_cluster_ci(by_task, rng, n_boot=N_BOOT):
    """灵敏度分析：按 task 整簇重采样（保留同题 3 遍），任务内相关性下更保守。"""
    tasks = sorted(by_task)
    if not tasks:
        return None
    vals = []
    for _ in range(n_boot):
        total = 0.0
        cells = 0
        for _ in tasks:
            d = by_task[tasks[rng.randrange(len(tasks))]]
            total += sum(d)
            cells += len(d)
        vals.append(total / cells if cells else 0.0)
    vals.sort()
    return [round(vals[int(0.025 * (len(vals) - 1))], 6), round(vals[int(0.975 * (len(vals) - 1))], 6)]


def binomial_two_sided(k, n):
    if n == 0:
        return 1.0
    k = min(k, n - k)
    tail = sum(math.comb(n, i) for i in range(0, k + 1)) / (2 ** n)
    return min(1.0, 2.0 * tail)


def summarize_arm(records, session_stats, plugin_rows, planned=EXPECTED_PER_ARM, bench_events_tool_errors=0):
    recs = list(records)
    answered = [r for r in recs if record_is_answered(r)]
    graded = [r for r in recs if record_is_graded(r)]
    structural = [r for r in recs if record_is_structural(r)]
    grader_errors = [r for r in recs if record_has_grader_error(r)]
    n = len(graded)
    n_stats = len(answered) or n
    passed = sum(1 for r in graded if bool(r.get("pass")))
    frac_present = [r for r in graded if r.get("frac") is not None]
    passed_frac = sum(1 for r in frac_present if float(r.get("frac")) >= 1.0)
    status_counts = collections.Counter(str(r.get("status")) for r in recs)
    graded_status = collections.Counter(str(r.get("status")) for r in graded)
    ev_in = sum(int((r.get("events") or {}).get("ev_input") or 0) for r in answered)
    ev_cr = sum(int((r.get("events") or {}).get("ev_cache_read") or 0) for r in answered)
    ev_out = sum(int((r.get("events") or {}).get("ev_output") or 0) for r in answered)
    ev_tot = sum(int((r.get("events") or {}).get("ev_total") or 0) for r in answered)
    comp_sum = ev_in + ev_cr + ev_out
    wall = [float(r.get("wall_s") or 0.0) for r in answered]
    sess = session_stats
    pwsh_calls = sess.get("pwsh_calls", 0)
    pwsh_posix = sess.get("pwsh_posix_calls", 0)
    pwsh_eligible = sess.get("pwsh_dispatch_eligible_calls", 0)
    redirect_rows = [r for r in plugin_rows if isinstance(r, dict) and r.get("event") == "redirect"]
    plugin_events = collections.Counter(str(r.get("event")) for r in plugin_rows if isinstance(r, dict))
    apply_rows = [r for r in plugin_rows if isinstance(r, dict) and r.get("event") == "apply"]
    apply_mismatch = sum(1 for r in apply_rows if r.get("config") is not None and arm_id_from_config(r.get("config")) != r.get("arm"))
    check_map = sess.get("call_results") or {}
    redirect_fail_logged = sum(1 for r in plugin_rows if isinstance(r, dict) and r.get("event") == "redirect-result-error")
    redirect_skip = sum(1 for r in plugin_rows if isinstance(r, dict) and r.get("event") == "redirect-skip")
    resolved = failed = 0
    unresolved = []
    for r in redirect_rows:
        cid = r.get("callId")
        if cid is not None and str(cid) in check_map:
            resolved += 1
            if check_map[str(cid)]:
                failed += 1
        else:
            unresolved.append(cid)
    redirect_hits = len(redirect_rows)
    per_run = sess.get("per_run", [])
    return {
        "n_planned": planned,
        "n_attempt_records": len(recs),
        "n_graded": n,
        "n_answered": len(answered),
        "n_structural_only": len(structural),
        "n_structural_pass": sum(1 for r in structural if r.get("structural_pass") is True),
        "n_grader_error": len(grader_errors),
        "n_missing_graded": max(0, planned - n - len(structural) - len(grader_errors)),
        "grader_error_records": [
            {
                "arm": r.get("arm"), "task_id": r.get("task_id"), "rep": r.get("rep"), "rid": r.get("rid"),
                "error_type": (str(((r.get("detail") or {}).get("grader_error") or "")).split("(", 1)[0] or "unknown")[:80],
            }
            for r in sorted(grader_errors, key=lambda x: (str(x.get("task_id")), x.get("rep") or 0))
        ],
        "structural_tasks": sorted({str(r.get("task_id")) for r in structural}),
        "pass": passed,
        "pass_by_frac_ge_1": passed_frac,
        "n_frac_present": len(frac_present),
        "pass_metric_mismatch": passed != passed_frac,
        "pass_rate": round(passed / n, 6) if n else None,
        "status_counts": dict(status_counts),
        "graded_status_counts": dict(graded_status),
        "tokens": {
            "miss": ev_in, "hit": ev_cr, "out": ev_out, "total": ev_tot,
            "input": ev_in, "cache_read": ev_cr, "output": ev_out,
            "components_sum": comp_sum, "total_equals_components": ev_tot == comp_sum,
            "cache_hit_rate": round(ev_cr / (ev_in + ev_cr), 6) if (ev_in + ev_cr) else None,
            "mean_miss": round(ev_in / n_stats, 1) if n_stats else None,
            "mean_hit": round(ev_cr / n_stats, 1) if n_stats else None,
            "mean_out": round(ev_out / n_stats, 1) if n_stats else None,
            "mean_total": round(ev_tot / n_stats, 1) if n_stats else None,
            "mean_input": round(ev_in / n_stats, 1) if n_stats else None,
            "mean_output": round(ev_out / n_stats, 1) if n_stats else None,
            "mean_cache_read": round(ev_cr / n_stats, 1) if n_stats else None,
        },
        "wall": {"total_s": round(sum(wall), 1), "mean_s": round(statistics.mean(wall), 2) if wall else None,
                 "median_s": round(statistics.median(wall), 2) if wall else None},
        "tools": {
            "run_code_calls": sess.get("run_code_calls", 0),
            "fl_bash_calls": sess.get("fl_bash_calls", 0),
            "pwsh_calls": pwsh_calls,
            "pwsh_posix_calls": pwsh_posix,
            "pwsh_other_calls": sess.get("pwsh_other_calls", 0),
            "pwsh_dispatch_eligible_calls": pwsh_eligible,
            "pwsh_posix_blocked_by_args": sess.get("pwsh_posix_blocked_by_args", 0),
            "misroute_rate": round(pwsh_posix / pwsh_calls, 6) if pwsh_calls else None,
            "redirect_hits": redirect_hits,
            "redirect_failures": redirect_fail_logged,
            "redirect_failures_session_check": failed,
            "redirect_successes_session_check": resolved - failed,
            "redirect_callids_unresolved": len(unresolved),
            "redirect_skips": redirect_skip,
            "redirect_hit_rate_over_posix_pwsh": round(redirect_hits / pwsh_posix, 6) if pwsh_posix else None,
            "redirect_coverage_over_dispatch_eligible": round(redirect_hits / pwsh_eligible, 6) if pwsh_eligible else None,
            "redirect_calls_minus_dispatch_eligible": redirect_hits - pwsh_eligible,
            "fl_bash_errors": sess.get("fl_bash_errors", 0),
            "pwsh_errors": sess.get("pwsh_errors", 0),
            "run_code_errors": sess.get("run_code_errors", 0),
            "top_level_errors": sess.get("top_level_errors", 0),
            "nested_tool_errors": sess.get("nested_tool_errors", 0),
            "other_tool_errors": sess.get("other_tool_errors", 0),
            "tool_errors_total": sess.get("tool_errors_total", 0),
            "bench_events_tool_errors": bench_events_tool_errors,
            "invalid_output_markers": sess.get("invalid_output_markers", 0),
            "other_tool_calls": sess.get("other_tool_calls", {}),
            "pwsh_posix_first_tokens": dict(sorted(collections.Counter(sess.get("pwsh_posix_tokens") or []).items())),
        },
        "prompt_checks": {
            "runs_with_session": sum(1 for v in per_run if v.get("session_files", 0) > 0),
            "runs_with_D_seen": sum(1 for v in per_run if v.get("d_seen")),
            "runs_with_C_seen": sum(1 for v in per_run if v.get("c_seen")),
            "runs_with_note_in_system": sum(1 for v in per_run if v.get("note_in_system")),
            "runs_with_any_pwsh": sum(1 for v in per_run if v.get("pwsh_calls", 0) > 0),
            "runs_with_any_fl_bash": sum(1 for v in per_run if v.get("fl_bash_calls", 0) > 0),
        },
        "plugin_apply_count": len(apply_rows),
        "plugin_apply_config_mismatches": apply_mismatch,
        "plugin_events": dict(sorted(plugin_events.items())),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=os.path.join(BENCH_DIR, "config.ab-exp1.json"))
    ap.add_argument("--runs", default=os.path.join(BENCH_DIR, "runs"))
    ap.add_argument("--plugin-log", default="D:/E1/ab1_logs/pwsh-ab-eval.ndjson")
    ap.add_argument("--gateway-models", default=None, help="可选：/v1/models 保存的 JSON（含网关定价）")
    ap.add_argument("--out", required=True)
    ap.add_argument("--out-md", default=None)
    ap.add_argument("--experiment", default=None)
    ap.add_argument("--session-workers", type=int, default=6)
    ap.add_argument("--skip-sessions", action="store_true")
    ap.add_argument("--n-boot", type=int, default=N_BOOT)
    ap.add_argument("--seed", type=int, default=BOOT_SEED)
    args = ap.parse_args()

    cfg = json.load(open(args.config, encoding="utf-8"))
    arms = [a for a in ARM_ORDER if a in cfg.get("arms", {})]
    for a in cfg.get("arms", {}):
        if a not in arms:
            arms.append(a)
    selected, experiment, dropped = load_arm_records(args.runs, arms, args.experiment)
    by_arm = {a: [] for a in arms}
    for (arm, tid, rep), rec in selected.items():
        by_arm[arm].append(rec)
    for arm in arms:
        by_arm[arm].sort(key=lambda r: (str(r.get("task_id")), r.get("rep")))

    # 会话日志解析（每个 rid 一次；只读）
    rid_to_arm = {}
    for arm in arms:
        for rec in by_arm[arm]:
            rid = rec.get("rid")
            if rid:
                rid_to_arm[rid] = arm
    parsed_sessions = {}
    if not args.skip_sessions:
        def work(rid):
            sdir = os.path.join(args.runs, "_logs", rid, "session")
            try:
                return rid, parse_session(sdir)
            except Exception as ex:
                return rid, {"error": repr(ex)[:200], "session_files": 0}
        items = list(rid_to_arm.keys())
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.session_workers)) as pool:
            for i, (rid, stats) in enumerate(pool.map(work, items), 1):
                parsed_sessions[rid] = stats
                if i % 100 == 0:
                    print("  session parsed %d/%d" % (i, len(items)), flush=True)

    arm_sessions = {}
    for arm in arms:
        per = [parsed_sessions.get(r.get("rid"), {}) for r in by_arm[arm]]
        other_calls = collections.Counter()
        call_results = {}
        for v in per:
            for k, n in (v.get("other_tool_calls") or {}).items():
                other_calls[k] += n
            call_results.update(v.get("call_results") or {})
        merged = {
            "per_run": per,
            "run_code_calls": sum(v.get("run_code_calls", 0) for v in per),
            "fl_bash_calls": sum(v.get("fl_bash_calls", 0) for v in per),
            "pwsh_calls": sum(v.get("pwsh_calls", 0) for v in per),
            "pwsh_posix_calls": sum(v.get("pwsh_posix_calls", 0) for v in per),
            "pwsh_other_calls": sum(v.get("pwsh_other_calls", 0) for v in per),
            "pwsh_dispatch_eligible_calls": sum(v.get("pwsh_dispatch_eligible_calls", 0) for v in per),
            "pwsh_posix_blocked_by_args": sum(v.get("pwsh_posix_blocked_by_args", 0) for v in per),
            "fl_bash_errors": sum(v.get("fl_bash_errors", 0) for v in per),
            "pwsh_errors": sum(v.get("pwsh_errors", 0) for v in per),
            "run_code_errors": sum(v.get("run_code_errors", 0) for v in per),
            "top_level_errors": sum(v.get("top_level_errors", 0) for v in per),
            "nested_tool_errors": sum(v.get("nested_tool_errors", 0) for v in per),
            "other_tool_errors": sum(v.get("other_tool_errors", 0) for v in per),
            "tool_errors_total": sum(v.get("tool_errors_total", 0) for v in per),
            "invalid_output_markers": sum(v.get("invalid_output_markers", 0) for v in per),
            "other_tool_calls": dict(sorted(other_calls.items())),
            "pwsh_posix_tokens": [t for v in per for t in (v.get("pwsh_posix_tokens") or [])],
            "call_results": call_results,
            "parse_errors": [v.get("error") for v in per if v.get("error")],
        }
        arm_sessions[arm] = merged

    plugin_rows = load_jsonl(args.plugin_log) if args.plugin_log else []
    plugin_by_arm = {a: [r for r in plugin_rows if isinstance(r, dict) and r.get("arm") == a] for a in arms}

    pricing_cfg = cfg.get("pricing_cny_per_mtok") or {}
    miss = float(pricing_cfg.get("cache_miss", 2.0))
    hit = float(pricing_cfg.get("cache_hit", 0.04))
    outp = float(pricing_cfg.get("output", 8.0))
    gw_pricing = None
    if args.gateway_models and os.path.isfile(args.gateway_models):
        try:
            gm = json.load(open(args.gateway_models, encoding="utf-8"))
            model_id = cfg.get("model")
            for item in gm.get("data") or []:
                if item.get("id") == model_id:
                    p = item.get("pricing") or {}
                    gw_pricing = {}
                    for k, v in p.items():
                        try:
                            gw_pricing[k] = float(v)
                        except (TypeError, ValueError):
                            pass
                    break
        except Exception:
            gw_pricing = None

    summary_arms = {}
    for arm in arms:
        bench_err = sum(int((r.get("events") or {}).get("tool_errors") or 0) for r in by_arm[arm] if record_is_answered(r))
        s = summarize_arm(by_arm[arm], arm_sessions[arm], plugin_by_arm[arm], bench_events_tool_errors=bench_err)
        s["factors"] = factors_of(arm)
        tok = s["tokens"]
        official_cny = (tok["miss"] * miss + tok["hit"] * hit + tok["out"] * outp) / 1e6
        s["cost"] = {
            "official_cny_peak": round(official_cny, 4),
            "official_cny_per_run": round(official_cny / s["n_answered"], 4) if s["n_answered"] else None,
            "official_cny_per_graded": round(official_cny / s["n_graded"], 4) if s["n_graded"] else None,
            "pricing_cny_per_mtok": {"cache_miss": miss, "cache_hit": hit, "output": outp},
        }
        if gw_pricing:
            inp = gw_pricing.get("prompt", gw_pricing.get("input", 0.0)) or 0.0
            cr = gw_pricing.get("input_cache_read", gw_pricing.get("cache_read", 0.0)) or 0.0
            out = gw_pricing.get("completion", gw_pricing.get("output", 0.0)) or 0.0
            gateway_usd = tok["miss"] * inp + tok["hit"] * cr + tok["out"] * out
            s["cost"]["gateway_usd"] = round(gateway_usd, 6)
            s["cost"]["gateway_usd_per_run"] = round(gateway_usd / s["n_answered"], 6) if s["n_answered"] else None
            s["cost"]["gateway_pricing_per_token_usd"] = gw_pricing
        summary_arms[arm] = s

    # 配对：A=amp-000 对每臂，按 (task_id, rep) 逐格配对；主 CI 为对配对格差值重采样 bootstrap。
    def graded_map(arm):
        out = {}
        for r in by_arm[arm]:
            if record_is_graded(r):
                out[(str(r.get("task_id")), r.get("rep"))] = bool(r.get("pass"))
        return out

    base = "amp-000" if "amp-000" in arms else arms[0]
    base_map = graded_map(base)
    paired = {}
    for idx, arm in enumerate(arms):
        if arm == base:
            continue
        arm_map = graded_map(arm)
        common = sorted(set(base_map) & set(arm_map), key=lambda k: (k[0], -1 if k[1] is None else k[1]))
        deltas = []
        by_task = collections.defaultdict(list)
        arm_only = base_only = 0
        for key in common:
            a_pass, b_pass = arm_map[key], base_map[key]
            d = int(a_pass) - int(b_pass)
            deltas.append(d)
            by_task[key[0]].append(d)
            if a_pass and not b_pass:
                arm_only += 1
            elif b_pass and not a_pass:
                base_only += 1
        if deltas:
            mean_d = sum(deltas) / len(deltas)
            rng_paired = random.Random(args.seed)
            ci_paired = bootstrap_mean_ci(deltas, rng_paired, args.n_boot)
            rng_cluster = random.Random(args.seed + 1)
            ci_cluster = bootstrap_task_cluster_ci(by_task, rng_cluster, args.n_boot)
            # 旧口径的题级 t 区间仅作灵敏度参考
            task_means = [sum(v) / len(v) for v in by_task.values()]
            sd = statistics.stdev(task_means) if len(task_means) > 1 else 0.0
            half = t_critical_95(len(task_means) - 1) * sd / math.sqrt(len(task_means)) if len(task_means) > 1 else 0.0
            mean_task = statistics.mean(task_means)
            t_ci = [round(mean_task - half, 6), round(mean_task + half, 6)]
        else:
            mean_d = None; ci_paired = None; ci_cluster = None; mean_task = None; t_ci = None
        paired[arm] = {
            "n_pairs": len(common),
            "n_pairs_expected": EXPECTED_SCORED_PER_ARM,
            "missing_pairs_in_arm": sorted(set(base_map) - set(arm_map)),
            "missing_pairs_in_base": sorted(set(arm_map) - set(base_map)),
            "n_tasks": len(by_task),
            "base_pass_rate": summary_arms[base]["pass_rate"],
            "arm_pass_rate": summary_arms[arm]["pass_rate"],
            "overall_diff": (round((summary_arms[arm]["pass_rate"] or 0) - (summary_arms[base]["pass_rate"] or 0), 6)
                             if summary_arms[arm]["pass_rate"] is not None and summary_arms[base]["pass_rate"] is not None else None),
            "mean_paired_diff": round(mean_d, 6) if mean_d is not None else None,
            "paired_diff_counts": {"-1": sum(1 for d in deltas if d < 0), "0": sum(1 for d in deltas if d == 0), "1": sum(1 for d in deltas if d > 0)},
            "ci95_bootstrap_paired": ci_paired,
            "bootstrap_paired_cells": {"unit": "(task_id,rep)", "n_boot": args.n_boot, "seed": args.seed, "method": "percentile"},
            "ci95_bootstrap_task_cluster": ci_cluster,
            "ci95_excludes_zero_paired": (ci_paired is not None and (ci_paired[0] > 0 or ci_paired[1] < 0)),
            "mean_task_diff": round(mean_task, 6) if mean_task is not None else None,
            "ci95_task_t": t_ci,
            "mcnemar": {"arm_only": arm_only, "base_only": base_only, "discordant": arm_only + base_only,
                        "p_two_sided_exact": round(binomial_two_sided(min(arm_only, base_only), arm_only + base_only), 6)},
        }

    # 因子主效应 / 交互作用（等权 8 臂）
    def arm_metric(arm, getter):
        try:
            v = getter(summary_arms[arm])
            return float(v) if v is not None else None
        except Exception:
            return None

    metrics = {
        "pass_rate": lambda s: s["pass_rate"],
        "official_cny_peak": lambda s: s["cost"]["official_cny_peak"],
        "tokens_total": lambda s: s["tokens"]["total"],
        "misroute_rate": lambda s: s["tools"]["misroute_rate"],
        "redirect_hits": lambda s: s["tools"]["redirect_hits"],
        "mean_wall_s": lambda s: s["wall"]["mean_s"],
    }
    factorial = {}
    for mname, getter in metrics.items():
        vals = {a: arm_metric(a, getter) for a in arms}
        if any(v is None for v in vals.values()):
            factorial[mname] = {"skipped": "missing values", "values": vals}
            continue
        def mean_where(pred):
            xs = [v for a, v in vals.items() if pred(factors_of(a))]
            return sum(xs) / len(xs) if xs else None
        eff = {
            "D": mean_where(lambda f: f["description"]) - mean_where(lambda f: not f["description"]),
            "C": mean_where(lambda f: f["promptSection"]) - mean_where(lambda f: not f["promptSection"]),
            "M": mean_where(lambda f: f["dispatch"]) - mean_where(lambda f: not f["dispatch"]),
            "D*C": (vals["amp-110"] - vals["amp-100"] - vals["amp-010"] + vals["amp-000"]
                    + vals["amp-111"] - vals["amp-101"] - vals["amp-011"] + vals["amp-001"]) / 4,
            "D*M": (vals["amp-101"] - vals["amp-100"] - vals["amp-001"] + vals["amp-000"]
                    + vals["amp-111"] - vals["amp-110"] - vals["amp-011"] + vals["amp-010"]) / 4,
            "C*M": (vals["amp-011"] - vals["amp-010"] - vals["amp-001"] + vals["amp-000"]
                    + vals["amp-111"] - vals["amp-110"] - vals["amp-101"] + vals["amp-100"]) / 4,
            "D*C*M": (vals["amp-111"] - vals["amp-110"] - vals["amp-101"] - vals["amp-011"]
                      + vals["amp-100"] + vals["amp-010"] + vals["amp-001"] - vals["amp-000"]) / 4,
        }
        factorial[mname] = {k: round(v, 6) for k, v in eff.items()}
        factorial[mname]["arm_values"] = {a: round(v, 6) for a, v in vals.items()}

    exp_meta = None
    for arm in arms:
        for r in by_arm[arm]:
            if r.get("experiment"):
                exp_meta = r["experiment"]
                break
        if exp_meta:
            break

    verified_path = os.path.join(args.runs, "_setup", "verified_%s.json" % experiment)
    verified = {}
    if os.path.isfile(verified_path):
        try:
            vf = json.load(open(verified_path, encoding="utf-8"))
            verified = {
                "file": "runs/_setup/verified_%s.json" % experiment,
                "experiment_id": vf.get("experiment_id"),
                "dsh_version": vf.get("dsh_version"),
                "fidelity_rc": {a: (vf.get("fidelity") or {}).get(a, {}).get("rc") for a in arms},
                "dump_sha256": vf.get("dump_sha256") or {},
            }
        except Exception as ex:
            verified = {"error": repr(ex)[:160]}
    static_expected = {}
    for arm in arms:
        must = (((cfg.get("arms") or {}).get(arm) or {}).get("expect") or {}).get("mustHave") or {}
        static_expected[arm] = {"factors": factors_of(arm), "pwsh_ab_eval_expected": must.get("pwsh-ab-eval"), "overlay": ((cfg.get("arms") or {}).get(arm) or {}).get("patches")}
    manipulation_checks = {
        "static": {
            "note": "配置/setup 通行证只证明实验条件被正确装配（静态证据），不等于运行期模型可见或生效。",
            "verified_pass": verified,
            "expected_by_arm": static_expected,
        },
        "runtime_session_prompt": {arm: summary_arms[arm]["prompt_checks"] for arm in arms},
        "runtime_plugin": {
            arm: {"events": summary_arms[arm]["plugin_events"], "apply_config_mismatches": summary_arms[arm]["plugin_apply_config_mismatches"]}
            for arm in arms
        },
        "redirect_audit": {
            arm: {k: summary_arms[arm]["tools"][k] for k in ("pwsh_calls", "pwsh_posix_calls", "pwsh_dispatch_eligible_calls",
                   "pwsh_posix_blocked_by_args", "redirect_hits", "redirect_failures", "redirect_failures_session_check",
                   "redirect_callids_unresolved", "redirect_skips", "redirect_calls_minus_dispatch_eligible")}
            for arm in arms
        },
    }

    completeness = {}
    for arm in arms:
        s = summary_arms[arm]
        completeness[arm] = {
            "n_planned": EXPECTED_PER_ARM,
            "n_answered_ok": s["n_answered"],
            "n_graded": s["n_graded"],
            "n_structural_only": s["n_structural_only"],
            "n_structural_pass": s["n_structural_pass"],
            "n_grader_error": s["n_grader_error"],
            "n_accounted": s["n_graded"] + s["n_structural_only"] + s["n_grader_error"],
            "n_missing": s["n_missing_graded"],
            "scored_planned": EXPECTED_SCORED_PER_ARM,
            "scored_attempted": s["n_graded"] + s["n_grader_error"],
            "generation_complete": s["n_answered"] == EXPECTED_PER_ARM,
            "scored_complete": s["n_graded"] + s["n_grader_error"] == EXPECTED_SCORED_PER_ARM,
            "graded_complete": s["n_graded"] == EXPECTED_SCORED_PER_ARM,
            "structural_complete": (s["n_structural_only"] == EXPECTED_STRUCTURAL_PER_ARM
                                    and s["n_structural_pass"] == EXPECTED_STRUCTURAL_PER_ARM),
            "status_counts": s["status_counts"],
            "pass_metric_mismatch": s["pass_metric_mismatch"],
        }
    quality_flags = {
        "all_arms_answered": all(v["generation_complete"] for v in completeness.values()),
        "all_arms_complete": all(v["generation_complete"] and v["n_accounted"] == EXPECTED_PER_ARM for v in completeness.values()),
        "all_arms_scored_complete": all(v["scored_complete"] for v in completeness.values()),
        "all_grades_clean": all(v["graded_complete"] for v in completeness.values()),
        "total_answered": sum(v["n_answered_ok"] for v in completeness.values()),
        "total_graded": sum(v["n_graded"] for v in completeness.values()),
        "total_scored_planned": EXPECTED_SCORED_PER_ARM * len(arms),
        "total_structural_only": sum(v["n_structural_only"] for v in completeness.values()),
        "total_structural_pass": sum(v["n_structural_pass"] for v in completeness.values()),
        "all_arms_structural_clean": all(v["structural_complete"] for v in completeness.values()),
        "total_grader_error": sum(v["n_grader_error"] for v in completeness.values()),
        "any_grader_error": any(v["n_grader_error"] for v in completeness.values()),
        "total_planned": EXPECTED_PER_ARM * len(arms),
        "any_pass_metric_mismatch": any(v["pass_metric_mismatch"] for v in completeness.values()),
        "all_tokens_sum_consistent": all(summary_arms[a]["tokens"]["total_equals_components"] for a in arms),
        "session_parse_errors": {a: arm_sessions[a].get("parse_errors") for a in arms if arm_sessions[a].get("parse_errors")},
    }

    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "experiment": {
            "id": experiment,
            "config": os.path.basename(args.config),
            "base_arm": base,
            "arms_order": arms,
            "model": (exp_meta or {}).get("model") or cfg.get("model"),
            "dsh_version": (exp_meta or {}).get("dsh_version"),
            "reasoning_effort": (exp_meta or {}).get("reasoning_effort"),
            "provider": (exp_meta or {}).get("provider"),
            "upstream": (exp_meta or {}).get("upstream"),
            "planned_generations_per_arm": EXPECTED_PER_ARM,
            "total_planned_generations": EXPECTED_PER_ARM * len(arms),
            "records_seen": len(selected),
            "records_dropped_other_experiment": dropped,
        },
        "quality_flags": quality_flags,
        "completeness": completeness,
        "pricing": {
            "official_cny_per_mtok": {"cache_miss": miss, "cache_hit": hit, "output": outp},
            "gateway_model_pricing_per_token_usd": gw_pricing,
            "note": "official_cny_peak 按 config.pricing_cny_per_mtok 的高峰价从 token 重算（元/百万 token）；gateway_usd 为网关 /v1/models 返回的每 token 美元价参考，不是官方价主口径。",
        },
        "arms": summary_arms,
        "paired_vs_baseline": paired,
        "factorial_effects": factorial,
        "manipulation_checks": manipulation_checks,
        "definitions": {
            "primary_metric": "pass/可计分且成功判分的记录（clean27 27 题 x3 = 81/臂；office O06/O08 各3遍只做结构校验，不计正确率）。pass_by_frac_ge_1 为 frac>=1.0 的交叉核对。",
            "tokens": "miss=ev_input（未命中缓存输入）；hit=ev_cache_read（缓存命中读取）；out=ev_output；total=ev_total；cache_hit_rate=hit/(miss+hit)；来自所有 status==ok 的作答记录 events 字段（含结构校验与判分器报错记录的真实消耗，费用口径覆盖全部作答）。",
            "pass": "results 记录 pass==true 且 graded!=false、无 grader_error、非 structural_only；n_graded 为可计分且成功判分记录数（计划 81/臂）；n_answered 为 status==ok 作答数（计划 87/臂，含 6 份结构校验）。",
            "grader_error": "2 份 office-ssb-37462 的 output.xlsx 在 styles.xml 中带 10 位十六进制 ARGB 颜色值，openpyxl 3.1.5 拒绝读取，导致评分异常；不计正确率，但 token/费用仍计入。记录为 amp-100 r2 (rid 28e10da01618) 与 amp-110 r1 (rid 1378582c4c1d)。",
            "fl_bash_calls": "会话 tool/ptc-dispatch-start 中模型请求的 name==fl_bash 次数（被重定向的 pwsh 调用在会话里仍记 name==pwsh，不计入 fl_bash_calls）。",
            "pwsh_calls": "会话中模型请求的 name==pwsh 次数（含被 M 重定向的调用）。",
            "misroute_rate": "pwsh 请求中 command 符合插件 analyzePwshCommand 的 POSIX 白名单且不含 PowerShell 语法/cmdlet 的比例 = pwsh_posix_calls / pwsh_calls。",
            "redirect_hits": "插件日志 event==redirect 的次数（pwsh 到 fl_bash 实际重定向）。",
            "redirect_failures": "插件日志 event==redirect-result-error 次数；另用会话事件按 callId 交叉核对重定向结果 isError 的次数。",
            "paired_ci": "主口径：A=amp-000 对每臂按 (task_id,rep) 逐格配对（最多 81 对计分题；有判分器报错的臂少 1 对），对配对差值重采样 10000 次的 percentile bootstrap 95% CI（seed=20261215）。ci95_bootstrap_task_cluster 为按 task 整簇重采样的灵敏度分析；McNemar 为配对格精确检验。",
            "factorial": "8 臂等权的主效应与交互项（效应值 = D=1 均值 - D=0 均值 等）；仅作探索性分解，无多重校正。",
        },
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=1)
    print("wrote", args.out)

    if args.out_md:
        lines = []
        lines.append("# 实验 1 结果汇总（pwsh-slim 三因子消融，2x2x2=8 臂）")
        lines.append("")
        lines.append("- 实验 id：%s；DSH：%s；模型：%s；reasoning_effort：%s；基线臂：%s" % (experiment, summary["experiment"].get("dsh_version"), summary["experiment"].get("model"), summary["experiment"].get("reasoning_effort"), base))
        lines.append("- 计划 %d 份（每臂 87 = clean27 81 + office O06/O08 6）；作答 ok %d；计分成功 %d/%d（clean27）；结构校验 %d/%d 通过；判分器报错 %d。" % (
            summary["experiment"]["total_planned_generations"], quality_flags["total_answered"], quality_flags["total_graded"],
            quality_flags["total_scored_planned"], quality_flags["total_structural_pass"], quality_flags["total_structural_only"],
            quality_flags["total_grader_error"]))
        lines.append("- 完整性：all_arms_complete=%s；all_arms_scored_complete=%s；all_grades_clean=%s；any_grader_error=%s；any_pass_metric_mismatch=%s" % (
            quality_flags["all_arms_complete"], quality_flags["all_arms_scored_complete"], quality_flags["all_grades_clean"],
            quality_flags["any_grader_error"], quality_flags["any_pass_metric_mismatch"]))
        lines.append("")
        lines.append("## 主指标与 token / 费用（每臂 87 份作答；pass 分母为 81 份计分题）")
        lines.append("")
        lines.append("| 臂 (D,C,M) | pass/计分 | pass% | 结构/报错 | miss | hit | out | total | cache hit% | 官方高峰价 CNY | CNY/次 | 平均耗时 s |")
        lines.append("|---|---|---|---|---|---|---|---|---|---|---|---|")
        for arm in arms:
            s = summary_arms[arm]
            f = s["factors"]
            bits = ("1" if f["description"] else "0") + ("1" if f["promptSection"] else "0") + ("1" if f["dispatch"] else "0")
            t = s["tokens"]
            lines.append("| {arm} ({bits}) | {p}/{n} | {pct} | {st}/{ge} | {mi:,} | {hi:,} | {ou:,} | {tot:,} | {chr} | {cost:.4f} | {cpr} | {wall} |".format(
                arm=arm, bits=bits, p=s["pass"], n=s["n_graded"],
                st=s["n_structural_only"], ge=s["n_grader_error"],
                pct=("%.1f" % (100 * s["pass_rate"])) if s["pass_rate"] is not None else "n/a",
                mi=t["miss"], hi=t["hit"], ou=t["out"], tot=t["total"],
                chr=("%.2f%%" % (100 * t["cache_hit_rate"])) if t["cache_hit_rate"] is not None else "n/a",
                cost=s["cost"]["official_cny_peak"], cpr=s["cost"]["official_cny_per_run"], wall=s["wall"]["mean_s"]))
        lines.append("")
        lines.append("- 计分分母 81 = clean27 27 题 x3；office O06/O08 每臂 6 次只做结构校验，不参与正确率。判分器报错记录不计正确率，但作答 token 计入费用。")
        errs = [(a, x) for a in arms for x in summary_arms[a]["grader_error_records"]]
        if errs:
            lines.append("")
            lines.append("## 判分器报错（不计正确率）")
            lines.append("")
            lines.append("| 臂 | 题 | 遍 | rid | 异常类型 |")
            lines.append("|---|---|---|---|---|")
            for a, x in errs:
                lines.append("| %s | %s | %s | %s | %s |" % (a, x.get("task_id"), x.get("rep"), x.get("rid"), x.get("error_type")))
            lines.append("")
            lines.append("两份 output.xlsx 的 styles.xml 含 10 位十六进制 ARGB 颜色值（Excel 可容忍，openpyxl 3.1.5 拒绝），因此判分器无法读取工作簿；不是模型未作答，也不能可靠判为答错。")
        lines.append("")
        lines.append("## 工具行为 / 路由 / 重定向（运行期证据，非主指标）")
        lines.append("")
        lines.append("| 臂 | run_code | fl_bash | pwsh | POSIX落pwsh | 误路由率 | 可重定向机会 | redirect命中 | redirect失败(日志/会话) | redirect跳过 | 工具报错合计 | 其中fl_bash/pwsh/run_code | invalid_output |")
        lines.append("|---|---|---|---|---|---|---|---|---|---|---|---|---|")
        for arm in arms:
            s = summary_arms[arm]; tool = s["tools"]
            lines.append("| {arm} | {rc} | {fb} | {pw} | {pos} | {mr} | {elig} | {rh} | {rf}/{rfs} | {rs} | {te} | {fe}/{pe}/{re} | {inv} |".format(
                arm=arm, rc=tool["run_code_calls"], fb=tool["fl_bash_calls"], pw=tool["pwsh_calls"], pos=tool["pwsh_posix_calls"],
                mr=("%.1f%%" % (100 * tool["misroute_rate"])) if tool["misroute_rate"] is not None else "n/a",
                elig=tool["pwsh_dispatch_eligible_calls"], rh=tool["redirect_hits"], rf=tool["redirect_failures"], rfs=tool["redirect_failures_session_check"],
                rs=tool["redirect_skips"], te=tool["tool_errors_total"], fe=tool["fl_bash_errors"], pe=tool["pwsh_errors"], re=tool["run_code_errors"],
                inv=tool["invalid_output_markers"]))
        lines.append("")
        lines.append("## 配对差异（vs amp-000；按 task_id+rep 配对，最多 81 对计分题）")
        lines.append("")
        lines.append("| 臂 | 配对数 | 整体Δ（臂-A） | 配对格均值差 | 配对 bootstrap 95% CI | task-cluster bootstrap 95% CI | 不跨0? | arm_only/base_only | McNemar 精确 p |")
        lines.append("|---|---|---|---|---|---|---|---|---|")
        for arm in arms:
            if arm == base:
                continue
            p = paired[arm]
            lines.append("| %s | %d | %s | %s | %s | %s | %s | %d/%d | %s |" % (
                arm, p["n_pairs"], p["overall_diff"], p["mean_paired_diff"], p["ci95_bootstrap_paired"], p["ci95_bootstrap_task_cluster"],
                p["ci95_excludes_zero_paired"], p["mcnemar"]["arm_only"], p["mcnemar"]["base_only"], p["mcnemar"]["p_two_sided_exact"]))
        lines.append("")
        lines.append("## 因子效应（等权 8 臂；探索性）")
        lines.append("")
        lines.append("| 指标 | D | C | M | D*C | D*M | C*M | D*C*M |")
        lines.append("|---|---|---|---|---|---|---|---|")
        for mname in ("pass_rate", "official_cny_peak", "tokens_total", "misroute_rate", "redirect_hits", "mean_wall_s"):
            fe = factorial.get(mname, {})
            if "skipped" in fe:
                continue
            lines.append("| {} | {} |".format(mname, " | ".join(str(fe.get(k)) for k in ("D", "C", "M", "D*C", "D*M", "C*M", "D*C*M"))))
        lines.append("")
        lines.append("## 运行期操纵检查（每臂）")
        lines.append("")
        lines.append("| 臂 | 有会话的run | system可见D | system可见C | 有pwsh调用run | 有fl_bash调用run | 插件apply(含setup) | 配置不匹配 | 插件事件 |")
        lines.append("|---|---|---|---|---|---|---|---|---|")
        for arm in arms:
            s = summary_arms[arm]; pc = s["prompt_checks"]
            ev = ", ".join("%s=%d" % (k, v) for k, v in s["plugin_events"].items())
            lines.append("| %s | %d | %d | %d | %d | %d | %d | %d | %s |" % (
                arm, pc["runs_with_session"], pc["runs_with_D_seen"], pc["runs_with_C_seen"], pc["runs_with_any_pwsh"], pc["runs_with_any_fl_bash"],
                s["plugin_apply_count"], s["plugin_apply_config_mismatches"], ev))
        lines.append("")
        lines.append("口径说明见同目录 summary.json 的 definitions 字段；自动生成于 " + summary["generated_at"] + "。")
        lines.append("")
        with open(args.out_md, "w", encoding="utf-8") as f:
            f.write("\n".join(lines))
        print("wrote", args.out_md)
    return 0


if __name__ == "__main__":
    sys.exit(main())
