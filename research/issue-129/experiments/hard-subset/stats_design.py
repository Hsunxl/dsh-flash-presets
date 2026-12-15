#!/usr/bin/env python
"""Design calculation for issue #129 hard-subset preregistration.

Two-proportion sample size (pooled-variance variant), delta=10pp, alpha=.05 two-sided, power=.8.
Cells per arm = tasks x reps; a "cell" is one task x one rep, scored pass/fail.
"""
import argparse, math


def z(p):
    # Acklam-free: use statistics.NormalDist (Python 3.8+)
    from statistics import NormalDist
    return NormalDist().inv_cdf(p)


def cells_per_arm(p1, p2, alpha=0.05, power=0.8):
    za, zb = z(1 - alpha / 2), z(power)
    pbar = (p1 + p2) / 2
    num = (za * math.sqrt(2 * pbar * (1 - pbar)) + zb * math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2
    return num / (p2 - p1) ** 2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--delta", type=float, default=0.10)
    ap.add_argument("--alpha", type=float, default=0.05)
    ap.add_argument("--power", type=float, default=0.8)
    ap.add_argument("--tasks", type=int, default=None, help="subset size; prints reps needed")
    a = ap.parse_args()
    print(f"design: delta={a.delta:.2f} alpha={a.alpha} (two-sided) power={a.power}")
    print("p1(base)\tp2(arm)\tcells/arm\tcells/arm(ceil)")
    rows = []
    for p1 in (0.30, 0.35, 0.40, 0.45, 0.50, 0.55, 0.60, 0.65, 0.70, 0.75):
        p2 = p1 + a.delta
        n = cells_per_arm(p1, p2, a.alpha, a.power)
        rows.append((p1, p2, n))
        print(f"{p1:.2f}\t{p2:.2f}\t{n:.1f}\t{math.ceil(n)}")
    if a.tasks:
        print(f"\nsubset tasks K={a.tasks}; worst-case cells/arm={math.ceil(max(r[2] for r in rows))}")
        for p1, p2, n in rows:
            print(f"  p1={p1:.2f}: reps={math.ceil(math.ceil(n)/a.tasks)} (cells {math.ceil(n)})")


if __name__ == "__main__":
    main()