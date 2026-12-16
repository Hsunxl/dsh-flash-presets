# dsh-flash-presets · My Research Fork

> A research fork of [LarryE135/dsh-flash-presets](https://github.com/LarryE135/dsh-flash-presets) (research baseline `0.4.1`, now tracking upstream `0.4.2`).
> Current version: 0.4.2 (tracks upstream stable; research baseline 0.4.1) · `plan-mode v1` (1.0.0) · requires DSH `>=0.2.1-rc.5`.
> This branch documents my full optimization experiments on **shell routing and long-horizon task lifecycle on Windows**: what I changed, what I measured, where the data lives.
>
> Chinese version: **[`README.md`](README.md)** · Upstream original docs: **[`upstream/README.en.md`](upstream/README.en.md)** · Full research log: **[`research/issue-129/README.md`](research/issue-129/README.md)**

---

## One-line conclusion

The problem is not in the prompt — it's in the **tool surface and lifecycle**. With **zero new persona rules**:

- Routine `pwsh` misroutes **36 → 0**
- Total tokens **−3.76%**, wall time **−6.5%**, cost **−5.04%** — **historical numbers only; the claim was retracted on 2026-12-16** (re-checked as one O08 task plus batch noise, paired CI crosses 0). Do not cite it as a performance result; see [`research/issue-129/README.md`](research/issue-129/README.md) §3.3
- Accuracy held at 82/87 (vs baseline 83/87; the 1-task gap is single-choice stochastic noise); the later D×C×M eight-arm ablation also found no accuracy gain ([`experiments/pwsh-slim-ablation`](research/issue-129/experiments/pwsh-slim-ablation/README.md))

---

## 1. What I changed

### 1.1 Mechanism layer (672 added lines, zero host source changes)

> **Scope note (2026-12-16, current reconciliation)**: the 672 lines / 7 files figure is a **historical count that included P1**. P1 (`lib/pwsh-slim.js` and its `core`/`bundle` wiring) was retired for lack of an accuracy gain and removed from the current code. The full module, wiring diff and restore steps are archived at [`research/issue-129/archive/2026-12-16-p1-p2-retirement/`](research/issue-129/archive/2026-12-16-p1-p2-retirement/README.md). Historical numbers are kept verbatim.
>
> **What current `main` actually keeps** (authoritative table and evidence: [`research/issue-129/CONVERGENCE-2026-12-16.md`](research/issue-129/CONVERGENCE-2026-12-16.md) §7):
> - **#129 self-developed retained**: **U3** background output wiring (`fl-bash/output.js` `OutputCollector`/`processSources`/`ringDelta`, wired to `ctx.jobs`) and **U4** configurable `drainGraceMs` (default 400, `0` = no limit).
> - **Pre-existing fork enhancements / safety fixes (not #129 self-developed; still present)**: `bg-job-guard` (still contains the U6a pre-step reminder and the U6b turn-stopping gate; mounted by default), the `fl-bash` background tool surface and 5-minute foreground red line, hardening in `delivery-gate` / `tool-concurrency` / `fs-lock` / `package-integrity` / `row-overrides` / `compaction-config`, and the persona text additions in both presets.
> - **Already upstream (not fork-developed)**: the `fl-bash/standby.js` standby pool, sync and checksums (formerly P7a), both presets / aliases / plan mode / `prompt-cache` / the `fl-bash` trunk, etc.
> - **Retired / not adopted**: P1 `pwsh-slim` is deleted (archive only); P2 silent redirect never landed.
> - **Legacy numbers P1–P7 are for historical archive references only, no longer a current todo list**. The U6a/U6b plans (reuse upstream / merge upstream) were not executed in the current code: `bg-job-guard` is still present, and retiring it is an owner decision.

| File | Change | What it does |
|---|---|---|
| `lib/fl-bash.js` · `plugins/flash-sh/lib/index.js` | +311 (historical count) | Historical implementation: `run_in_background` wired to `ctx.jobs`, 5-minute foreground red line, ring output buffer, 400 ms pipe-drain fallback. Current U3/U4 replace the output source with `OutputCollector`/`processSources` and make the drain grace configurable via `drainGraceMs` (see above) |
| `lib/pwsh-slim.js` | **retired (deleted 2026-12-16)** | Historical implementation: prepended a routing note to `pwsh.description` when `fl_bash` coexists (host text and safety/sandbox contracts untouched); restored on dispose. The eight-arm ablation found no accuracy gain (D only cut misroutes from 23/59 to 0/17). Full source, wiring and restore steps are archived at the [archive directory](research/issue-129/archive/2026-12-16-p1-p2-retirement/README.md) |
| `lib/bg-job-guard.js` | new, 12.2 KB (historical count) | Cache-friendly tail reminder on `agent/pre-step` (U6a is still implemented here) + circuit-breaker gate on `agent/turn-stopping` (U6b is still implemented here, maxRounds 2); still mounted by default, retirement is an owner decision |
| `lib/core.js` · `lib/bundle.js` | +9 / +28 | Historical count (included P1 wiring): mounts `tool-concurrency` and `pwsh-slim`; current wiring is in the archive |
| `plugins/flash-sh/lib/fl-bash/standby.js` | +13 (historical count) | Standby-pool background support; the standby pool already exists upstream at `cd0f698`, and the current fork delta in this file is U4 `drainGraceMs` (P5 (+13) is no longer listed as a fork retention item) |

### 1.2 Four persona edits (commit `2661734`, i.e. the closed PR #117)

Started from a root `AGENTS.md` constitution; rules didn't reach the tool surface, so I baked them into the persona:

| Section | Problem it addresses |
|---|---|
| `TASK TIER` | Cheap probing works short-range but derails long-horizon → classify SHORT/LONG up front; plan as LONG, execute as SHORT |
| `SHELL ROUTING & RUN_CODE` | `fl_bash` / `pwsh` overlap → `fl_bash` owns routine commands, `pwsh` limited to Windows-native with a stated reason |
| `FRESHNESS` | Context rot under 0.25 compaction → re-fetch dynamic state; cross-session conclusions are unverified hypotheses |
| `FRONT DOOR / VERIFICATION` | Long-horizon lacks upfront planning and evidence discipline → status only from verifiable evidence; worker self-reports are pending |

Plus notes on rules 2/4/8/10 (rule 4 = run lint before the program on SHORT tier; clean lint ≠ verified behavior).

> Verdict on this round: **insufficient gain**. That's why the final design drops prompt stacking for the mechanism layer above.

---

## 2. What I measured

### 2.1 Benchmark 1: dsh-bench Clean29×3 (29 tasks × 3 reps = 87 runs/arm)

![Clean29×3 three-arm relative cost](research/issue-129/charts/clean29-relative.png)

![Clean29×3 absolute values](research/issue-129/charts/clean29-absolute.png)

| Arm | Accuracy | Total tokens | Total cost | Median latency | Routine `pwsh` misroutes |
|---|---:|---:|---:|---:|---:|
| A baseline | 83/87 (95.4%) | 28,054,770 | ¥12.20 | 72.0 s | 36 |
| **F (this change)** | 82/87 (94.3%) | **26,998,654** | **¥11.59** | **69.9 s** | **0** |
| B (prompt stacking, reference) | 83/87 (95.4%) | 31,423,846 | ¥12.29 | 69.6 s | — |

F vs A: total tokens **−3.76%**, total cost **−5.00%**, wall time **−6.68%**, median latency **−2.92%**.
Cost is recomputed from real tokens at official peak prices (uncached input ¥2/M, cache hit ¥0.04/M, output ¥8/M).

> **Retracted on 2026-12-16 (numbers kept)**: these deltas were re-checked with added confounder controls and are best read as **one O08 task plus batch noise** —
> the paired mean Δtoken 95% CI crosses 0, two runs of the same config differ by −12.70%, and after fixing the cache-hit rate the cost delta narrows from −5.00% to −4.22%.
> **They are historical figures and must not be cited as a performance gain.** Correction and counter-evidence: [`research/issue-129/README.md`](research/issue-129/README.md) §3.3 and [`cache-compaction`](research/issue-129/experiments/cache-compaction/README.md).

**Token breakdown**:

| Arm | Uncached input | Cache hits | Output | Total | Cache hit rate | Mean / median latency |
|---|---:|---:|---:|---:|---:|---|
| A baseline | 1,062,195 | 25,862,656 | 1,129,919 | 28,054,770 | 96.05% | 108.6 s / 72.0 s |
| **F (this change)** | 973,756 | 24,944,512 | 1,080,386 | **26,998,654** | **96.24%** | **101.3 s / 69.9 s** |
| B (stacked) | 871,617 | 29,380,992 | 1,171,237 | 31,423,846 | 97.12% | 111.2 s / 69.6 s |

### 2.2 Benchmark 2: MC Clone v4.2 Track S six-arm ablation (73 tasks + G0/G1/G2 gates)

![Six-arm ablation 4D scores](research/issue-129/charts/mc-clone-ablation.png)

![Six-arm ablation tokens and tool errors](research/issue-129/charts/mc-clone-cost.png)

| Arm | Config | 4D score | 73 tasks | Tool errors |
|---|---|---:|---|---:|
| A-original | Vanilla, no AGENTS.md | **100.00** | 73P/0p/0F | **14** |
| B-modified | Modified preset + AGENTS.md | 100.00 | 73P/0p/0F | 32 |
| C-preset-only | Preset only | 100.00 | 73P/0p/0F | 20 |
| D-agents-only | AGENTS.md only | 100.00 | 73P/0p/0F | 18 |
| E-freshness-only | FRESHNESS section only | 69.14 | 63P/3p/0F | 19 |
| F-bg-slim | A-arm persona + mechanism layer | different baseline, not cross-compared | — | — |

**Key reading**: preset edits and `AGENTS.md` each reach 100 alone (C, D), but stacking them (B) adds no score and doubles tool errors (14 → 32). That is the direct evidence for abandoning the prompt route.

### 2.3 10 integration tests + 547 unit tests

- `research/issue-129/test_three_features.mjs`: **10 items** total; on this branch **7 pass + 3 skipped** (`acceptance-gate` is a separate feature and `lib/acceptance-gate.js` is absent from the 0.4.1 baseline — marked "not executed ≠ passed").
  **The 13-item / 34-assertion figures are the pre-retirement snapshot**; P1's 3 tests are archived as `research/issue-129/archive/2026-12-16-p1-p2-retirement/test/pwsh-slim.test.mjs` (3/3 runnable on their own)
- `plugins/flash-sh/test/unit.mjs` + `test/sandbox.mjs`: **547 tests** all pass
- DSH `0.3.0-rc.1` live run: `run_in_background` → `job/registered` → `job_output(wait:true)` verified

---

## 3. Full research log

From the constitution prompt → tool_use dedup → four persona edits → A/B two-arm → closing the earlier issue with impure attribution → six-arm orthogonal ablation → mechanism layer. Every step's motive, result, and pitfalls are recorded in:

**→ [`research/issue-129/README.md`](research/issue-129/README.md)**

It also contains the per-test checklist, raw data file index, reproduction commands, and the test boundaries I flagged honestly (what was never benchmarked, what only has unit coverage).

---

## 4. Install

```console
# From this fork's GitHub tag
dsh plugin --profile web add github:Hsunxl/dsh-flash-presets#v0.4.2

# Or pin the version (once published to npm)
dsh plugin --profile web add dsh-flash-presets@0.4.2
```

Requires DSH `>=0.2.1-rc.5`; `fl-bash` auto-enables on Windows x64.

---

## 5. Upstream original docs

The original `0.4.2` documentation (plugin card layout, all component details, runtime switches, upgrade guide, troubleshooting) is preserved verbatim at:

**→ [`upstream/README.en.md`](upstream/README.en.md)** · [`upstream/README.md`](upstream/README.md)

Upstream: [LarryE135/dsh-flash-presets](https://github.com/LarryE135/dsh-flash-presets) · License: [LICENSE](LICENSE) / [NOTICE](NOTICE)
