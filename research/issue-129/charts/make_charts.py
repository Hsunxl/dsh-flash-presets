# -*- coding: utf-8 -*-
"""生成 research/issue-129 的成绩图表。

制图原则（针对上一版被指出的比例问题）：
1. 不用截断坐标轴放大微小差异——那会造成视觉误导；
2. 需要比较「差别很小」的量时，改画**相对基线的百分比变化**，零线居中，一眼看出方向与幅度；
3. 绝对值只配 0 起点的坐标轴，并直接标注数字，不做视觉夸张；
4. 不使用双 Y 轴（两条线交点无意义），拆成并排子图；
5. 子图保持统一物理尺度，不纵横拉伸。
"""
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import os

plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False
plt.rcParams["figure.dpi"] = 140

OUT = "research/issue-129/charts/"

# 原始数据（与 README 表格一致，可回溯到 bench results）
# cost/avg/med/hit 按官方高峰价（未缓存 ¥2/M、缓存读 ¥0.04/M、输出 ¥8/M）从真实 token 重算
A = dict(acc=83, tok=28054770, wall=9445, err=20, pwsh_wrong=36,
         cost=12.198, avg=108.6, med=72.0, hit=96.05)
B = dict(acc=83, tok=31423846, wall=9674, err=17, pwsh_wrong=None,
         cost=12.288, avg=111.2, med=69.6, hit=97.12)
F = dict(acc=82, tok=26998654, wall=8814, err=21, pwsh_wrong=0,
         cost=11.588, avg=101.3, med=69.9, hit=96.24)


def pct(new, base):
    return (new - base) / base * 100.0


# ============================================================
# 图1：Clean29×3 —— 相对 A 臂的变化（诚实呈现小差异的唯一方式）
# ============================================================
metrics = ["总 Token", "总费用", "净耗时", "单答中位耗时", "工具报错", "pwsh 常规误选"]
f_delta = [
    pct(F["tok"], A["tok"]),
    pct(F["cost"], A["cost"]),
    pct(F["wall"], A["wall"]),
    pct(F["med"], A["med"]),
    pct(F["err"], A["err"]),
    -100.0,                       # 36 → 0
]
b_delta = [
    pct(B["tok"], A["tok"]),
    pct(B["cost"], A["cost"]),
    pct(B["wall"], A["wall"]),
    pct(B["med"], A["med"]),
    pct(B["err"], A["err"]),
    None,
]

y = np.arange(len(metrics))
h = 0.34

fig, ax = plt.subplots(figsize=(9, 5.4))
bf = ax.barh(y - h / 2, f_delta, h, label="F 本次改动", color="#2E9E5B")
bb = ax.barh(y + h / 2, [v if v is not None else 0 for v in b_delta], h,
             label="B 提示词叠加", color="#D9822B")

ax.axvline(0, color="#333", linewidth=1)
ax.set_yticks(y)
ax.set_yticklabels(metrics)
ax.invert_yaxis()
ax.set_xlabel("相对 A 原版的变化（%）　负值 = 更省 / 更少")
ax.set_title("Clean29×3：F 与 B 相对 A 原版的成本变化", fontsize=13, fontweight="bold")
ax.set_xlim(-115, 20)
ax.grid(axis="x", linestyle="--", alpha=0.35)
ax.set_axisbelow(True)
ax.legend(loc="upper left", bbox_to_anchor=(0.0, -0.14), ncol=2, frameon=False)

for bars, vals in ((bf, f_delta), (bb, b_delta)):
    for bar, v in zip(bars, vals):
        if v is None:
            continue
        off = 1.5 if v >= 0 else -1.5
        ax.text(v + off, bar.get_y() + bar.get_height() / 2, f"{v:+.2f}%",
                va="center", ha="left" if v >= 0 else "right", fontsize=9.5)

ax.text(-97, y[-1] + h, "36 → 0", va="center", ha="left", fontsize=9, color="#1B6B3A")
plt.tight_layout()
plt.savefig(OUT + "clean29-relative.png", bbox_inches="tight")
plt.close()

# ============================================================
# 图2：Clean29×3 —— 绝对值（0 起点，不夸张）
# ============================================================
fig, axes = plt.subplots(1, 4, figsize=(15, 3.8))

panels = [
    ("总 Token（百万）", [A["tok"] / 1e6, F["tok"] / 1e6, B["tok"] / 1e6], "{:.2f}M"),
    ("总费用（元，官方价折算）", [A["cost"], F["cost"], B["cost"]], "¥{:.2f}"),
    ("单答中位耗时（秒）", [A["med"], F["med"], B["med"]], "{:.1f}s"),
    ("正确率（题 / 87）", [A["acc"], F["acc"], B["acc"]], "{}/87"),
]
names = ["A 原版", "F 本次", "B 叠加"]
colors = ["#5B8FF9", "#2E9E5B", "#D9822B"]

for ax, (title, vals, fmt) in zip(axes, panels):
    bars = ax.bar(names, vals, color=colors, width=0.55)
    ax.set_title(title, fontsize=11)
    top = max(vals)
    ax.set_ylim(0, top * 1.18)
    ax.grid(axis="y", linestyle="--", alpha=0.35)
    ax.set_axisbelow(True)
    for b, v in zip(bars, vals):
        ax.text(b.get_x() + b.get_width() / 2, v + top * 0.03, fmt.format(v),
                ha="center", va="bottom", fontsize=9.5)

fig.suptitle("Clean29×3 绝对值（全部 0 起点，未截断坐标轴）", fontsize=12.5, fontweight="bold")
plt.tight_layout(rect=[0, 0, 1, 0.93])
plt.savefig(OUT + "clean29-absolute.png", bbox_inches="tight")
plt.close()

# ============================================================
# 图3：六臂消融 4D 总分
# ============================================================
ab_arms = ["A 原版", "B 改版+AGENTS", "C 仅改preset", "D 仅AGENTS", "E 仅FRESHNESS"]
ab_score = [100.0, 100.0, 100.0, 100.0, 69.14]
ab_colors = ["#5B8FF9", "#D9822B", "#2E9E5B", "#6F5FF6", "#C0392B"]

fig, ax = plt.subplots(figsize=(8.5, 4.6))
bars = ax.bar(ab_arms, ab_score, color=ab_colors, width=0.55)
ax.set_ylabel("4D 总分")
ax.set_ylim(0, 112)
ax.axhline(100, color="#888", linestyle="--", linewidth=0.9)
ax.text(4.42, 101.5, "100 分线", fontsize=8.5, color="#666", ha="right")
ax.grid(axis="y", linestyle="--", alpha=0.35)
ax.set_axisbelow(True)
for b, v in zip(bars, ab_score):
    ax.text(b.get_x() + b.get_width() / 2, v + 1.5, f"{v:g}", ha="center", va="bottom",
            fontsize=10.5, fontweight="bold")
ax.set_title("MC Clone v4.2 Track S 六臂消融：4D 总分（73 项 + G0/G1/G2）",
             fontsize=12.5, fontweight="bold")
plt.tight_layout()
plt.savefig(OUT + "mc-clone-ablation.png", bbox_inches="tight")
plt.close()

# ============================================================
# 图4：六臂 Token 与工具报错（并排子图，不用双 Y 轴）
# ============================================================
ab_tok = [11273, 10779, 8819, 12181, 7753]
ab_err = [14, 32, 20, 18, 19]
xlab = ["A", "B", "C", "D", "E"]

fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(11, 4.3))

bars = ax1.bar(xlab, ab_tok, color=ab_colors, width=0.55)
ax1.set_title("总 Token（万）", fontsize=11.5)
ax1.set_xlabel("实验臂")
ax1.set_ylim(0, max(ab_tok) * 1.16)
ax1.grid(axis="y", linestyle="--", alpha=0.35)
ax1.set_axisbelow(True)
for b, v in zip(bars, ab_tok):
    ax1.text(b.get_x() + b.get_width() / 2, v + max(ab_tok) * 0.03, f"{v:,}",
             ha="center", va="bottom", fontsize=9)

bars = ax2.bar(xlab, ab_err, color=ab_colors, width=0.55)
ax2.set_title("工具报错次数", fontsize=11.5)
ax2.set_xlabel("实验臂")
ax2.set_ylim(0, max(ab_err) * 1.22)
ax2.grid(axis="y", linestyle="--", alpha=0.35)
ax2.set_axisbelow(True)
for b, v in zip(bars, ab_err):
    ax2.text(b.get_x() + b.get_width() / 2, v + max(ab_err) * 0.03, str(v),
             ha="center", va="bottom", fontsize=9)

fig.suptitle("六臂消融：Token 成本与工具报错（B 臂叠加后报错 14 → 32）",
             fontsize=12.5, fontweight="bold")
plt.tight_layout(rect=[0, 0, 1, 0.92])
plt.savefig(OUT + "mc-clone-cost.png", bbox_inches="tight")
plt.close()

print("generated:")
for f in sorted(os.listdir(OUT)):
    if f.endswith(".png"):
        print(f"  {f}  {os.path.getsize(OUT + f):,} bytes")
