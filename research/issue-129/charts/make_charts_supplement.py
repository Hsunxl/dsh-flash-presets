# -*- coding: utf-8 -*-
"""F 臂补跑批次（115 题 × 3 遍 = 345 条）的成绩图表。

数据全部现读，不硬编码：
  - 批次统计来自 research/issue-129/data/docs/ab_audit.json（由 tools/ab_audit.py 产出）
  - 逐题明细来自 research/issue-129/data/supplement/results_F-bg-slim_rerun_r*.jsonl

制图原则沿用 make_charts.py：
  1. 不截断坐标轴放大微小差异；
  2. 需要比较小差异时画**相对基线的百分点差**，零线居中；
  3. 绝对值一律 0 起点并直接标注数字；
  4. 不使用双 Y 轴。
"""
import glob
import json
import os
from collections import Counter, defaultdict

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False
plt.rcParams["figure.dpi"] = 140

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # research/issue-129
OUT = os.path.join(ROOT, "charts")
AUDIT = os.path.join(ROOT, "data", "docs", "ab_audit.json")


def eff_pass(r):
    if r.get("grade_status") == "structural_only" and r.get("structural_pass") is not None:
        return bool(r["structural_pass"])
    return float(r.get("frac") or 0.0) >= 1.0


def load_rerun():
    recs = []
    for fp in sorted(glob.glob(os.path.join(ROOT, "data", "supplement", "results_F-bg-slim_rerun_r*.jsonl"))):
        with open(fp, encoding="utf-8") as f:
            recs += [json.loads(l) for l in f if l.strip()]
    return recs


def fig1_reps_by_rep(audit):
    """图1：补跑三个 rep 的通过率（0 起点）。"""
    reps = audit["batches"]["F/rerun"]["reps"]
    keys = ["rep0", "rep1", "rep2"]
    vals = [reps[k]["pass"] / reps[k]["n"] * 100 for k in keys]
    ns = [reps[k]["n"] for k in keys]
    total_pass = audit["batches"]["F/rerun"]["pass"]
    total_n = audit["batches"]["F/rerun"]["n"]

    labels = [f"第 {i + 1} 遍\n({ns[i]} 题)" for i in range(3)] + [f"三遍合计\n({total_n} 条)"]
    vals_all = vals + [total_pass / total_n * 100]
    colors = ["#5B8FF9"] * 3 + ["#61DDAA"]

    fig, ax = plt.subplots(figsize=(7.6, 4.2), dpi=160)
    bars = ax.bar(range(4), vals_all, 0.55, color=colors)
    ax.set_ylim(0, 100)                      # 0 起点，不截断
    ax.set_xticks(range(4))
    ax.set_xticklabels(labels)
    ax.set_ylabel("通过率 (%)")
    ax.set_title("F 臂补跑：115 题 × 3 遍逐遍通过率\n"
                 "（口径 structural_only→structural_pass，其余 frac≥1.0）", fontsize=11)
    ax.grid(axis="y", linestyle="--", alpha=0.35)
    ax.set_axisbelow(True)
    for i, (b, v) in enumerate(zip(bars, vals_all)):
        num = (f"{total_pass}/{total_n}" if i == 3
               else f"{reps[keys[i]]['pass']}/{reps[keys[i]]['n']}")
        ax.text(b.get_x() + b.get_width() / 2, v + 1.8, f"{v:.1f}%\n{num}",
                ha="center", va="bottom", fontsize=9)
    fig.tight_layout()
    p = os.path.join(OUT, "f-rerun-reps.png")
    fig.savefig(p)
    plt.close(fig)
    return p


def fig2_four_batches(audit):
    """图2：clean29 上四个批次相对 A 臂的百分点差（零线居中）。"""
    base = audit["batches"]["A/base"]
    base_pct = base["pass"] / base["n"] * 100
    order = ["A/base", "B/modified", "F/orig", "F/rerun"]
    names = {"A/base": "A 原版\n(n=87, 有证)", "B/modified": "B 改版 preset\n(n=87, 有证)",
             "F/orig": "F 机制层 首跑\n(n=87, 无证)", "F/rerun": "F 机制层 补跑\n(clean29 子集 n=87, 有证)"}
    deltas, texts = [], []
    for b in order:
        s = audit["batches"][b]
        pct = (s["on_clean29"]["pass"] / s["on_clean29"]["n"] * 100
               if b in ("F/orig", "F/rerun") else s["pass"] / s["n"] * 100)
        deltas.append(pct - base_pct)
        n = s["on_clean29"]["n"] if b in ("F/orig", "F/rerun") else s["n"]
        p = s["on_clean29"]["pass"] if b in ("F/orig", "F/rerun") else s["pass"]
        texts.append(f"{p}/{n} = {pct:.1f}%")

    fig, ax = plt.subplots(figsize=(7.8, 3.9), dpi=160)
    y = list(range(len(order)))[::-1]
    colors = ["#8C8C8C" if d == 0 else ("#F6903D" if d < 0 else "#61DDAA") for d in deltas]
    bars = ax.barh(y, deltas, 0.5, color=colors)
    ax.axvline(0, color="#333333", linewidth=1.1)
    ax.set_yticks(y)
    ax.set_yticklabels([names[b] for b in order], fontsize=9)
    ax.set_xlabel(f"相对 A 原版（{base_pct:.1f}%）的百分点差")
    ax.set_title("Clean29×3 同题同遍：四批次通过率差\n"
                 "（通过率按百分点计，不是相对百分比；零线=与 A 相同）", fontsize=11)
    lim = max(abs(min(deltas)), abs(max(deltas))) * 1.7 + 0.4
    ax.set_xlim(-lim, lim)
    ax.grid(axis="x", linestyle="--", alpha=0.35)
    ax.set_axisbelow(True)
    for i, (b, d, t) in enumerate(zip(bars, deltas, texts)):
        off = 0.06 * lim if d >= 0 else -0.06 * lim
        ax.text(d + off, b.get_y() + b.get_height() / 2,
                (f"{d:+.1f} pp" if d != 0 else "基线 0.0 pp"),
                ha="left" if d >= 0 else "right", va="center", fontsize=9, fontweight="bold")
        ax.text(lim * 0.98, b.get_y() + b.get_height() / 2, t,
                ha="right", va="center", fontsize=8.5, color="#555555")
    fig.tight_layout()
    p = os.path.join(OUT, "clean29-four-batches.png")
    fig.savefig(p)
    plt.close(fig)
    return p


def fig3_stability(recs):
    """图3：115 题按「三遍中通过几遍」分组——稳过 / 波动 / 稳挂。"""
    by = defaultdict(list)
    for r in recs:
        by[r["task_id"]].append(eff_pass(r))
    dist = Counter(sum(v) for v in by.values())
    order = [3, 2, 1, 0]
    labels = ["3/3 稳过", "2/3 波动", "1/3 波动", "0/3 稳挂"]
    vals = [dist.get(k, 0) for k in order]
    total = sum(vals)
    colors = ["#61DDAA", "#F6BD16", "#F6903D", "#EE6666"]

    fig, ax = plt.subplots(figsize=(7.4, 3.6), dpi=160)
    bars = ax.barh(list(range(len(order)))[::-1], vals, 0.55, color=colors)
    ax.set_yticks(list(range(len(order)))[::-1])
    ax.set_yticklabels(labels)
    ax.set_xlim(0, max(vals) * 1.28)          # 0 起点
    ax.set_xlabel("题数")
    ax.set_title(f"F 臂补跑：{total} 题的三遍稳定性分布\n"
                 "（同一题三遍全过/全挂才算稳定，中间两档是纯波动）", fontsize=11)
    ax.grid(axis="x", linestyle="--", alpha=0.35)
    ax.set_axisbelow(True)
    for b, v in zip(bars, vals):
        ax.text(v + max(vals) * 0.02, b.get_y() + b.get_height() / 2,
                f"{v} 题 ({v / total * 100:.0f}%)", va="center", fontsize=9)
    fig.tight_layout()
    p = os.path.join(OUT, "f-rerun-stability.png")
    fig.savefig(p)
    plt.close(fig)
    return p, dist


def main():
    audit = json.load(open(AUDIT, encoding="utf-8"))
    recs = load_rerun()
    assert len(recs) == 345, f"补跑记录数异常：{len(recs)}"
    for p in (fig1_reps_by_rep(audit), fig2_four_batches(audit), fig3_stability(recs)[0]):
        print("已生成", p)


if __name__ == "__main__":
    main()
