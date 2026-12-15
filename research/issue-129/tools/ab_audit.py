# -*- coding: utf-8 -*-
"""issue #129 基准数据的唯一统计口径（single source of truth）。

所有对外数字都必须由本脚本产出，不再临时现算。
设计原则：
  1. 按记录内 `experiment.id` 分桶，**不按文件名分桶**——文件名不承担语义；
  2. 每个 experiment 的 arm / 批次 / 通行证 / 期望记录数写死在 EXPERIMENTS 里，
     数量对不上直接报错，不静默放行；
  3. `pass` 字段为主口径，`frac >= 1.0` 仅作对照输出，两者差异逐批次写明；
  4. 题集（clean29 / full115）从数据里推导并校验，不硬抄数字。

两种数据源：
  --src bench      D:/lib/dsh-bench-v1.3.1/runs（本机完整原始数据）
  --src published  research/issue-129/data（仓库内公开数据，脱敏后）

用法：
  python research/issue-129/tools/ab_audit.py --src published
  python research/issue-129/tools/ab_audit.py --src bench --write

产出（--write 时）：
  research/issue-129/data/docs/ab_audit.json
  research/issue-129/data/supplement/f-rerun-per-task.csv
  research/issue-129/data/supplement/clean29-per-task.csv
"""
import argparse
import csv
import datetime as dt
import glob
import json
import os
import sys
from pathlib import Path

# ---------------------------------------------------------------- 口径常量
# experiment.id -> 元数据。四批数据全部在此登记，新增批次必须登记，否则报错。
EXPERIMENTS = {
    "6d8f40fcfe6fdacd405da932": dict(
        arm="A-original", batch="A/base", gate=True, n=87,
        note="原版 0.4.1 preset，12-13 18:00-18:27"),
    "e1884aec332d6d460e09512e": dict(
        arm="B-modified", batch="B/modified", gate=True, n=87,
        note="改版 preset + AGENTS.md，12-13 18:43-19:11"),
    "790ddb0679f304f1f27a5c71": dict(
        arm="F-bg-slim", batch="F/orig", gate=False, n=87,
        note="机制层首跑，12-14 14:04-14:35，无 setup 通行证（unverified）"),
    "2a27204d3e07aff1cd408b2f": dict(
        arm="F-bg-slim", batch="F/rerun", gate=True, n=345,
        note="机制层补跑，12-15 07:14-10:01，115 题 x 3 rep，有 setup 通行证"),
}

ARM_ORDER = ["A-original", "B-modified", "F-bg-slim"]
BATCH_ORDER = ["A/base", "B/modified", "F/orig", "F/rerun"]

# 通过判定口径（唯一，复刻 dsh-bench 的 ab_stats.eff_pass）：
#   structural_only 的题（O06 / O08）不判数值真值，看 structural_pass；
#   其余题看 frac >= 1.0。
# 为什么不能直接读 pass 字段：structural_only 的 23 条记录 frac=1.0、structural_pass=true，
# 但 pass 恒为 False（因为 graded=False）。直接用 pass 会把 A 臂从 83 压到 77。
# 为什么不能一律用 frac>=1.0：structural_pass=false 的 1 条要判失败，而它的 frac 也是 0.0，
# 两者在这条上恰好一致；真正需要 structural_pass 的是"结构全过但不判真值"的那 23 条。
PASS_RULE = "structural_only ? structural_pass : frac >= 1.0"


def eid(r):
    e = r.get("experiment")
    return e.get("id") if isinstance(e, dict) else e


def eff_pass(r):
    if r.get("grade_status") == "structural_only" and r.get("structural_pass") is not None:
        return bool(r["structural_pass"])
    return float(r.get("frac") or 0.0) >= 1.0


def raw_pass(r):
    """评分器布尔位，仅作对照。structural_only 题它恒为 False。"""
    return bool(r.get("pass"))


def load(src: str) -> list[dict]:
    if src == "bench":
        files = sorted(glob.glob("D:/lib/dsh-bench-v1.3.1/runs/results_*.jsonl"))
        root = "D:/lib/dsh-bench-v1.3.1/runs"
    else:
        root = Path(__file__).resolve().parents[1] / "data"
        files = sorted(glob.glob(str(root / "**" / "results_*.jsonl"), recursive=True))
    if not files:
        sys.exit(f"未找到任何 results 文件（src={src}, root={root}）")

    recs = []
    for fp in files:
        with open(fp, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                r = json.loads(line)
                x = eid(r)
                if x not in EXPERIMENTS:
                    sys.exit(f"未登记的 experiment.id = {x}（文件 {fp}）；请先在 EXPERIMENTS 里登记")
                r["_exp"] = x
                r["_batch"] = EXPERIMENTS[x]["batch"]
                r["_arm"] = EXPERIMENTS[x]["arm"]
                recs.append(r)
    return recs


def check_counts(recs):
    """每个 experiment 的记录数必须与登记值一致，否则报错——防止漏文件/重复文件。"""
    bad = []
    for x, meta in EXPERIMENTS.items():
        n = sum(1 for r in recs if r["_exp"] == x)
        if n != meta["n"]:
            bad.append(f"{meta['batch']}: 期望 {meta['n']} 条，实得 {n} 条")
    if bad:
        sys.exit("记录数不符，统计中止：\n  " + "\n  ".join(bad))


def fmt_ts(ts):
    return dt.datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")


def stats_of(recs, batch):
    sel = [r for r in recs if r["_batch"] == batch]
    ts = [float(r["ts"]) for r in sel]
    ev = lambda k: sum(int((r.get("events") or {}).get(k) or 0) for r in sel)
    reps = {}
    for k in range(3):
        rr = [r for r in sel if int(r.get("rep", 0)) == k]
        reps[f"rep{k}"] = {"n": len(rr), "pass": sum(1 for r in rr if eff_pass(r))}
    return {
        "batch": batch,
        "arm": sel[0]["_arm"],
        "experiment_id": sel[0]["_exp"],
        "gate": EXPERIMENTS[sel[0]["_exp"]]["gate"],
        "n": len(sel),
        "tasks": len({r["task_id"] for r in sel}),
        "pass": sum(1 for r in sel if eff_pass(r)),
        "pass_pct": round(sum(1 for r in sel if eff_pass(r)) / len(sel) * 100, 2),
        "pass_raw_field": sum(1 for r in sel if raw_pass(r)),
        "pass_raw_vs_eff_diff": sum(1 for r in sel if raw_pass(r) != eff_pass(r)),
        "structural_only": sum(1 for r in sel if r.get("grade_status") == "structural_only"),
        "unverified_true": sum(1 for r in sel if r.get("unverified") is True),
        "status": _count(sel, "status"),
        "ts_start": fmt_ts(min(ts)),
        "ts_end": fmt_ts(max(ts)),
        "wall_h": round(sum(float(r.get("wall_s") or 0) for r in sel) / 3600, 2),
        "ev_input": ev("ev_input"),
        "ev_cache_read": ev("ev_cache_read"),
        "ev_output": ev("ev_output"),
        "ev_total": ev("ev_total"),
        "tool_errors": ev("tool_errors"),
        "reps": reps,
    }


def _count(sel, key):
    out = {}
    for r in sel:
        out[str(r.get(key))] = out.get(str(r.get(key)), 0) + 1
    return out


def per_task(recs, batch, task_ids):
    """每题的逐 rep 通过情况；返回 (表头, 行)。"""
    sel = [r for r in recs if r["_batch"] == batch]
    index = {(r["task_id"], int(r.get("rep", 0))): r for r in sel}
    header = [f"{batch}_pass(3rep)", f"{batch}_fracs", f"{batch}_grade"]
    rows = []
    for t in task_ids:
        fr, ps, gs = [], [], []
        for k in range(3):
            r = index.get((t, k))
            if r is None:
                fr.append("NA")
                ps.append("?")
                gs.append("-")
            else:
                fr.append(f"{float(r.get('frac') or 0.0):.1f}")
                ps.append("1" if eff_pass(r) else "0")
                g = r.get("grade_status")
                gs.append("S" if g == "structural_only" else "F")
        rows.append([t, f"{sum(1 for x in ps if x == '1')}/3", ",".join(fr), "".join(gs)])
    return header, rows


def build(src: str) -> dict:
    recs = load(src)
    check_counts(recs)

    clean29 = sorted({r["task_id"] for r in recs if r["_batch"] == "A/base"})
    full115 = sorted({r["task_id"] for r in recs if r["_batch"] == "F/rerun"})
    if not set(clean29) <= set(full115):
        sys.exit("clean29 不是 full115 的子集，题集口径异常")

    out = {
        "generated_at": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "source": src,
        "pass_rule": PASS_RULE,
        "task_sets": {"clean29": len(clean29), "full115": len(full115),
                      "clean29_subset_of_full115": True},
        "batches": {b: stats_of(recs, b) for b in BATCH_ORDER},
    }

    # 补跑批次在 clean29 子集上的表现（与旧批同题同 rep，可直接对比）
    for batch in ("F/orig", "F/rerun"):
        sel = [r for r in recs if r["_batch"] == batch and r["task_id"] in set(clean29)]
        out["batches"][batch]["on_clean29"] = {
            "n": len(sel), "pass": sum(1 for r in sel if eff_pass(r)),
            "pass_pct": round(sum(1 for r in sel if eff_pass(r)) / len(sel) * 100, 2),
        }
    return out, recs, clean29, full115


def write_outputs(out, recs, clean29, full115, base: Path):
    docs = base / "docs"
    sup = base / "supplement"
    docs.mkdir(parents=True, exist_ok=True)
    sup.mkdir(parents=True, exist_ok=True)

    (docs / "ab_audit.json").write_text(
        json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")

    # 115 题补跑逐题表
    h, rows = per_task(recs, "F/rerun", full115)
    with open(sup / "f-rerun-per-task.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["task_id"] + h)
        w.writerows(rows)

    # 29 题三臂 + F 新旧两批逐题表
    cols, blocks = [], []
    for b in BATCH_ORDER:
        hh, rr = per_task(recs, b, clean29)
        cols += hh
        blocks.append(rr)
    with open(sup / "clean29-per-task.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["task_id"] + cols)
        for i, t in enumerate(clean29):
            row = [t]
            for blk in blocks:
                row += blk[i][1:]      # 跳过重复的 task_id
            w.writerow(row)
    return docs / "ab_audit.json", sup / "f-rerun-per-task.csv", sup / "clean29-per-task.csv"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", choices=["bench", "published"], default="bench")
    ap.add_argument("--write", action="store_true", help="写出 json/csv 产物")
    a = ap.parse_args()

    out, recs, clean29, full115 = build(a.src)

    print("=" * 78)
    print(f"issue #129 基准统计（源：{a.src}）  生成于 {out['generated_at']}")
    print("=" * 78)
    print(f"题集：clean29 = {len(clean29)} 题，full115 = {len(full115)} 题，"
          f"clean29 ⊂ full115 = {out['task_sets']['clean29_subset_of_full115']}")
    print()
    print(f"{'批次':<14}{'臂':<12}{'通行证':<7}{'记录':>6}{'题':>5}{'pass':>7}{'通过率':>8}"
          f"{'unverif':>8}  {'起止时间':<40}")
    print("-" * 110)
    for b in BATCH_ORDER:
        s = out["batches"][b]
        print(f"{b:<14}{s['arm']:<12}{'有' if s['gate'] else '无':<7}{s['n']:>6}{s['tasks']:>5}"
              f"{s['pass']:>7}{s['pass'] / s['n'] * 100:>7.1f}%{s['unverified_true']:>8}  "
              f"{s['ts_start'][5:]} → {s['ts_end'][5:]}")

    print()
    print("同题同 rep 对比（clean29 子集）：")
    for b in ("A/base", "B/modified", "F/orig", "F/rerun"):
        c = out["batches"][b].get("on_clean29")
        if c:
            print(f"  {b:<14} {c['pass']:>3}/{c['n']:<4} = {c['pass'] / c['n'] * 100:.1f}%")

    # 一致性自检：结构化判分题与原始 pass 位的差异必须逐批可解释
    print()
    print("通过口径自检（eff_pass vs 原始 pass 字段）：")
    for b in BATCH_ORDER:
        s = out["batches"][b]
        print(f"  {b:<14} eff_pass={s['pass']:>3}  原始pass={s['pass_raw_field']:>3}  "
              f"差异 {s['pass_raw_vs_eff_diff']:>2} 条  "
              f"(structural_only 题 {s['structural_only']:>2} 条)")

    if a.write:
        base = Path(__file__).resolve().parents[1] / "data"
        paths = write_outputs(out, recs, clean29, full115, base)
        print()
        for p in paths:
            print(f"已写出 {p}")


if __name__ == "__main__":
    main()
