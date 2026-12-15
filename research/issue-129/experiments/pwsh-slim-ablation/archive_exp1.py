#!/usr/bin/env python3
"""实验 1 归档与脱敏：插件源码 / config / overlays / 脚本 / setup+验证摘要 / 结果文件 / 日志。

只读取实验资产并写入本目录（research/issue-129/experiments/pwsh-slim-ablation/），
不修改 bench、插件或原始数据。原始会话（runs/_logs、raw sessions）与任何凭据均不复制。
"""
import getpass, glob, hashlib, json, os, re, shutil, socket, sys

BENCH = os.environ.get("EXP1_BENCH", "D:/lib/dsh-bench-v1.3.1")
PKG = os.environ.get("EXP1_PKG", "D:/E1/pkgs/pwsh-ab-eval")
LOGS = os.environ.get("EXP1_LOGS", "D:/E1/ab1_logs")
ARCHIVE = os.path.dirname(os.path.abspath(__file__))
HOSTNAME = socket.gethostname()

def archive_path(rel):
    """Resolve a path under the archive root and refuse any path traversal."""
    dst = os.path.abspath(os.path.join(ARCHIVE, rel))
    if dst != ARCHIVE and not dst.startswith(ARCHIVE + os.sep):
        raise ValueError("archive path escapes root: %s" % rel)
    return dst
USERNAMES = sorted({u for u in (getpass.getuser(), os.environ.get("USERNAME"), os.environ.get("USER")) if u and len(u) >= 3})

TEXT_RULES = [
    (re.compile(re.escape(HOSTNAME), re.I), "<host>"),
    (re.compile(r"DESKTOP-[A-Za-z0-9]{5,}"), "<host>"),
    (re.compile(r"C:[\\/]+Users[\\/]+[A-Za-z0-9._-]+", re.I), "C:\\Users\\<user>"),
    (re.compile(r"C:/Users/[A-Za-z0-9._-]+", re.I), "C:/Users/<user>"),
    (re.compile(r"/c/Users/[A-Za-z0-9._-]+", re.I), "/c/Users/<user>"),
    (re.compile(re.escape("D:/A_Whats_DSH/dsh-flash-presets"), re.I), "<presets-repo>"),
    (re.compile(r"D:[\\/]+A_Whats_DSH[\\/]+dsh-flash-presets", re.I), "<presets-repo>"),
    (re.compile(r"/d/A_Whats_DSH/dsh-flash-presets", re.I), "<presets-repo>"),
    (re.compile(re.escape("D:/lib/dsh-bench-v1.3.1"), re.I), "<bench-root>"),
    (re.compile(r"D:[\\/]+lib[\\/]+dsh-bench-v1\.3\.1", re.I), "<bench-root>"),
    (re.compile(r"/d/lib/dsh-bench-v1\.3\.1", re.I), "<bench-root>"),
    (re.compile(re.escape("D:/lib/dsh-flash-presets-src"), re.I), "<presets-src>"),
    (re.compile(r"D:[\\/]+lib[\\/]+dsh-flash-presets-src", re.I), "<presets-src>"),
    (re.compile(r"/d/lib/dsh-flash-presets-src", re.I), "<presets-src>"),
    (re.compile(re.escape("D:/lib/nodejs"), re.I), "<node-root>"),
    (re.compile(r"D:[\\/]+lib[\\/]+nodejs", re.I), "<node-root>"),
    (re.compile(r"/d/lib/nodejs", re.I), "<node-root>"),
    (re.compile(re.escape("D:/E1"), re.I), "<exp1-root>"),
    (re.compile(r"D:[\\/]+E1", re.I), "<exp1-root>"),
    (re.compile(r"/d/E1", re.I), "<exp1-root>"),
]
USER_RES = [(re.compile(r"(?<![A-Za-z0-9_])" + re.escape(u) + r"(?![A-Za-z0-9_])", re.I), "<user>") for u in USERNAMES]

def redact_text(text):
    for pat, repl in TEXT_RULES:
        text = pat.sub(lambda _m, r=repl: r, text)
    for pat, repl in USER_RES:
        text = pat.sub(lambda _m, r=repl: r, text)
    return text

def redact_obj(obj):
    if isinstance(obj, str):
        return redact_text(obj)
    if isinstance(obj, list):
        return [redact_obj(v) for v in obj]
    if isinstance(obj, dict):
        return {redact_obj(k) if isinstance(k, str) else k: redact_obj(v) for k, v in obj.items()}
    return obj

def write_text(rel, text, report):
    dst = archive_path(rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    out = redact_text(text)
    with open(dst, "w", encoding="utf-8", newline="") as f:
        f.write(out)
    report.append({"file": rel, "bytes": len(out.encode("utf-8")), "sha256": hashlib.sha256(out.encode("utf-8")).hexdigest()[:16], "redacted": out != text})

def copy_text_file(src, rel, report, encoding="utf-8"):
    if not os.path.isfile(src):
        report.append({"file": rel, "missing": True})
        return
    raw = open(src, "rb").read()
    text = None
    for enc in (encoding, "utf-8", "gb18030"):
        try:
            text = raw.decode(enc)
            break
        except (UnicodeDecodeError, LookupError):
            continue
    if text is None:
        text = raw.decode("utf-8", errors="replace")
    write_text(rel, text, report)

def write_obj_json(obj, rel, report):
    out = redact_obj(obj)
    dst = archive_path(rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, "w", encoding="utf-8", newline="") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write("\n")
    report.append({"file": rel, "bytes": os.path.getsize(dst), "redacted": True})

def write_jsonl_redacted(src, rel, report, plugin_log=False):
    if not os.path.isfile(src):
        report.append({"file": rel, "missing": True})
        return
    out_lines = []
    for line in open(src, encoding="utf-8", errors="replace"):
        line = line.strip()
        if not line:
            continue
        try:
            rec = json.loads(line)
        except ValueError:
            out_lines.append(redact_text(line))
            continue
        if plugin_log and rec.get("event") == "redirect":
            rec["commandPreview"] = str(rec.get("firstToken") or "") + " …"
        rec = redact_obj(rec)
        out_lines.append(json.dumps(rec, ensure_ascii=False, separators=(",", ":")))
    dst = archive_path(rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, "w", encoding="utf-8", newline="") as f:
        f.write("\n".join(out_lines) + ("\n" if out_lines else ""))
    report.append({"file": rel, "records": len(out_lines), "bytes": sum(len(x.encode()) + 1 for x in out_lines), "redacted": True})

def main():
    report = []
    # 1) 插件源码（全部源码/测试/包定义）
    pkg_files = [os.path.join(PKG, "package.json"), os.path.join(PKG, "index.js")] + \
                sorted(glob.glob(os.path.join(PKG, "lib", "*.js"))) + sorted(glob.glob(os.path.join(PKG, "test", "*.mjs")))
    for src in pkg_files:
        rel = "plugin/" + os.path.relpath(src, PKG).replace(os.sep, "/")
        copy_text_file(src, rel, report)
    # 2) config 与 8 overlays
    try:
        cfg = json.load(open(os.path.join(BENCH, "config.ab-exp1.json"), encoding="utf-8"))
        write_obj_json(cfg, "config/config.ab-exp1.json", report)
    except Exception as ex:
        report.append({"file": "config/config.ab-exp1.json", "error": repr(ex)})
    for src in sorted(glob.glob(os.path.join(BENCH, "overlays", "exp1-amp-*.patch.yml"))):
        copy_text_file(src, "overlays/" + os.path.basename(src), report)
    # 3) 脚本与单次真实验证摘要
    copy_text_file(os.path.join(BENCH, "run-clean29-exp1.sh"), "scripts/run-clean29-exp1.sh.redacted", report)
    copy_text_file(os.path.join(LOGS, "single_validate.py"), "scripts/single_validate.py.redacted", report)
    copy_text_file(os.path.join(LOGS, "single-validate-report.md"), "single-validation/single-validate-report.md", report)
    for src_rel in ("single-validate/summary.json", "single-validate/amp-111/summary.json", "single-validate/amp-000/summary.json"):
        src = os.path.join(LOGS, src_rel)
        if os.path.isfile(src):
            try:
                write_obj_json(json.load(open(src, encoding="utf-8")), "single-validation/" + src_rel.replace("single-validate/", ""), report)
            except Exception as ex:
                report.append({"file": "single-validation/" + src_rel, "error": repr(ex)})
    # 4) setup 摘要 / stage1 / 插件日志
    copy_text_file(os.path.join(LOGS, "setup.log"), "logs/setup.log", report)
    copy_text_file(os.path.join(LOGS, "setup-pass1-gbk.log"), "logs/setup-pass1-gbk.log", report, encoding="gb18030")
    write_jsonl_redacted(os.path.join(LOGS, "pwsh-ab-eval.ndjson"), "logs/pwsh-ab-eval.stage1.ndjson", report, plugin_log=True)
    write_jsonl_redacted(os.path.join(LOGS, "single-validate.ndjson"), "logs/pwsh-ab-eval.single-validate.ndjson", report, plugin_log=True)
    write_jsonl_redacted(os.path.join(LOGS, "pwsh-ab-eval.setup-final.ndjson"), "logs/pwsh-ab-eval.setup-final.ndjson", report, plugin_log=True)
    copy_text_file(os.path.join(LOGS, "stage1-driver.log"), "logs/stage1-driver.log", report)
    copy_text_file(os.path.join(BENCH, "runs-clean29-exp1.log"), "logs/runs-clean29-exp1.log", report)
    setup_dir = os.path.join(BENCH, "runs", "_setup")
    setup_json = os.path.join(setup_dir, "setup.json")
    if os.path.isfile(setup_json):
        try:
            write_obj_json(json.load(open(setup_json, encoding="utf-8")), "setup/setup.json", report)
        except Exception as ex:
            report.append({"file": "setup/setup.json", "error": repr(ex)})
    verified = sorted(glob.glob(os.path.join(setup_dir, "verified_*.json")), key=lambda p: os.path.getmtime(p))
    if verified:
        src = verified[-1]
        try:
            write_obj_json(json.load(open(src, encoding="utf-8")), "setup/" + os.path.basename(src), report)
        except Exception as ex:
            report.append({"file": "setup/" + os.path.basename(src), "error": repr(ex)})
    # 5) 每臂结果文件（results 为 after 判分后的最终记录；attempts 为作答阶段元数据，均不含原始会话/凭据）
    result_files = []
    for arm in ("amp-000", "amp-100", "amp-010", "amp-001", "amp-110", "amp-101", "amp-011", "amp-111"):
        result_files += sorted(glob.glob(os.path.join(BENCH, "runs", "results_%s_r*.jsonl" % arm)))
        result_files += sorted(glob.glob(os.path.join(BENCH, "runs", "attempts_%s_r*.jsonl" % arm)))
    for src in result_files:
        write_jsonl_redacted(src, "results/" + os.path.basename(src), report)
    # 6) 残留敏感扫描（全目录文本文件；工具脚本 .py 只查用户名/主机名/凭据，归档数据另查本机绝对路径）
    checks_all = [
        (re.compile(re.escape(HOSTNAME), re.I), "hostname"),
        (re.compile(r"DESKTOP-[A-Za-z0-9]{5,}", re.I), "hostname-pattern"),
        (re.compile(r"C:[\\/]+Users[\\/]+(?!<user>)[A-Za-z0-9._-]+", re.I), "user-dir"),
        (re.compile(r"/c/Users/(?!<user>)[A-Za-z0-9._-]+", re.I), "user-dir"),
        (re.compile(r"sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}"), "hard-credential"),
        (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"), "private-key"),
        (re.compile(r"MAGPIE_GATEWAY_KEY\s*[:=]"), "gateway-key-assignment"),
        (re.compile(r"(?i)(?:api[_-]?key|access[_-]?token|secret[_-]?key)[\"']?\s*[:=]\s*[\"'][^\"']{8,}"), "credential-assignment"),
    ]
    for u in USERNAMES:
        checks_all.append((re.compile(r"(?<![A-Za-z0-9_])" + re.escape(u) + r"(?![A-Za-z0-9_])", re.I), "local-username"))
    checks_data = checks_all + [
        (re.compile(r"D:[\\/]+(?:lib|E1|A_Whats_DSH)", re.I), "local-abs-path"),
        (re.compile(r"/d/(?:lib|E1|A_Whats_DSH)", re.I), "local-abs-path"),
    ]
    residual = []
    scanned = 0
    for root, dirs, files in os.walk(ARCHIVE):
        dirs[:] = [d for d in dirs if d != "__pycache__"]
        for name in files:
            p = os.path.join(root, name)
            rel = os.path.relpath(p, ARCHIVE).replace(os.sep, "/")
            try:
                text = open(p, encoding="utf-8", errors="replace").read()
            except OSError:
                continue
            scanned += 1
            checks = checks_all if name.endswith(".py") else checks_data
            for pat, label in checks:
                m = pat.findall(text)
                if m:
                    residual.append({"file": rel, "kind": label, "count": len(m)})
    out = {"hostname_redacted": True, "usernames_checked": len(USERNAMES), "files_scanned": scanned, "files": report, "residual_findings": residual}
    with open(os.path.join(ARCHIVE, "redaction-report.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print("archived files:", len(report), "files scanned:", scanned, "residual findings:", len(residual))
    for r in residual[:30]:
        print("  residual:", r)
    return 0 if not residual else 1

if __name__ == "__main__":
    sys.exit(main())
