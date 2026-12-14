# -*- coding: utf-8 -*-
"""从 research/issue-129/README.md 引用的成绩生成图表。
所有数字与 README 第三节的表一致，可回溯到 bench 原始 results。
"""
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False
plt.rcParams["figure.dpi"] = 130

OUT = "research/issue-129/charts/"

# ---------- 图1：Clean29×3 三臂核心指标 ----------
arms = ["A 原版", "F 本次改动", "B 提示词叠加"]
acc = [95.4, 94.3, 95.4]                    # frac>=1.0 口径
tok = [28054770, 26998654, 31423846]
wall = [9445, 8814, 9674]
pwsh_wrong = [36, 0, None]                  # B 臂未统计常规误选

fig, axes = plt.subplots(2, 2, figsize=(12, 8))
fig.suptitle("dsh-bench Clean29×3（29 题 × 3 遍 = 87 次/臂）", fontsize=15, fontweight="bold")

# 正确率
ax = axes[0, 0]
bars = ax.bar(arms, acc, color=["#5B8FF9", "#61DDAA", "#F6BD16"])
ax.set_title("正确率（frac≥1.0）")
ax.set_ylabel("%")
ax.set_ylim(90, 100)
for b, v in zip(bars, acc):
    ax.text(b.get_x() + b.get_width() / 2, v + 0.15, f"{v}%", ha="center", va="bottom", fontsize=10)

# 总 Token
ax = axes[0, 1]
bars = ax.bar(arms, [t / 1e6 for t in tok], color=["#5B8FF9", "#61DDAA", "#F6BD16"])
ax.set_title("总 Token（百万）")
ax.set_ylabel("M tokens")
for b, v in zip(bars, tok):
    ax.text(b.get_x() + b.get_width() / 2, v / 1e6 + 0.5, f"{v/1e6:.2f}M", ha="center", va="bottom", fontsize=10)

# 净耗时
ax = axes[1, 0]
bars = ax.bar(arms, [w / 3600 for w in wall], color=["#5B8FF9", "#61DDAA", "#F6BD16"])
ax.set_title("净耗时（小时）")
ax.set_ylabel("h")
for b, v in zip(bars, wall):
    ax.text(b.get_x() + b.get_width() / 2, v / 3600 + 0.05, f"{v/3600:.2f}h", ha="center", va="bottom", fontsize=10)

# pwsh 常规误选
ax = axes[1, 1]
vals = [36, 0, 0]
bars = ax.bar(arms[:2], vals[:2], color=["#5B8FF9", "#61DDAA"])
ax.set_title("pwsh 常规命令误选（A vs F）")
ax.set_ylabel("次数")
ax.text(0, 36 + 0.6, "36", ha="center", va="bottom", fontsize=11, fontweight="bold")
ax.text(1, 0 + 0.6, "0", ha="center", va="bottom", fontsize=11, fontweight="bold", color="#00A870")

for ax in axes.flat:
    ax.grid(axis="y", linestyle="--", alpha=0.4)
    ax.set_axisbelow(True)

plt.tight_layout(rect=[0, 0, 1, 0.95])
plt.savefig(OUT + "clean29-3arms.png", bbox_inches="tight")
plt.close()

# ---------- 图2：六臂消融 4D 总分 ----------
ab_arms = ["A\n原版", "B\n改版+AGENTS", "C\n仅改版preset", "D\n仅AGENTS", "E\n仅FRESHNESS"]
ab_score = [100, 100, 100, 100, 69.14]
colors = ["#5B8FF9", "#F6BD16", "#61DDAA", "#6F5FF6", "#E8684A"]

fig, ax = plt.subplots(figsize=(9, 5.5))
bars = ax.bar(ab_arms, ab_score, color=colors)
ax.set_title("MC Clone v4.2 Track S 六臂消融：4D 总分（73 项任务 + G0/G1/G2 门禁）", fontsize=13, fontweight="bold")
ax.set_ylabel("4D 总分")
ax.set_ylim(0, 112)
ax.axhline(100, color="gray", linestyle="--", alpha=0.6)
for b, v in zip(bars, ab_score):
    ax.text(b.get_x() + b.get_width() / 2, v + 1, f"{v}", ha="center", va="bottom", fontsize=11, fontweight="bold")
ax.text(2.2, 105, "A/B/C/D 四臂均 100 分", ha="center", fontsize=10, color="#333")
ax.grid(axis="y", linestyle="--", alpha=0.4)
ax.set_axisbelow(True)
plt.tight_layout()
plt.savefig(OUT + "mc-clone-ablation.png", bbox_inches="tight")
plt.close()

# ---------- 图3：六臂 Token 与工具报错 ----------
ab_tok = [11273, 10779, 8819, 12181, 7753]     # 万
err = [14, 32, 20, 18, 19]

fig, ax1 = plt.subplots(figsize=(10, 5.5))
x = range(len(ab_arms))
bars = ax1.bar(x, ab_tok, color=colors, alpha=0.85)
ax1.set_ylabel("总 Token（万）", fontsize=11)
ax1.set_xticks(list(x))
ax1.set_xticklabels(ab_arms)
for i, (b, v) in enumerate(zip(bars, ab_tok)):
    ax1.text(b.get_x() + b.get_width() / 2, v + 150, f"{v:,}", ha="center", va="bottom", fontsize=9)

ax2 = ax1.twinx()
ax2.plot(list(x), err, color="#D0021B", marker="o", linewidth=2, markersize=7, label="工具报错")
ax2.set_ylabel("工具报错次数", color="#D0021B", fontsize=11)
ax2.tick_params(axis="y", labelcolor="#D0021B")
ax2.set_ylim(0, 40)
for i, v in enumerate(err):
    ax2.text(i, v + 1.2, str(v), ha="center", color="#D0021B", fontsize=10, fontweight="bold")

ax1.set_title("六臂消融：Token 成本与工具报错（B 臂叠加后报错翻倍 14→32）", fontsize=13, fontweight="bold")
ax1.grid(axis="y", linestyle="--", alpha=0.35)
ax1.set_axisbelow(True)
plt.tight_layout()
plt.savefig(OUT + "mc-clone-cost.png", bbox_inches="tight")
plt.close()

print("charts generated:")
import os
for f in sorted(os.listdir(OUT)):
    if f.endswith(".png"):
        print(" ", f, os.path.getsize(OUT + f), "bytes")
