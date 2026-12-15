#!/usr/bin/env python
"""Baseline scan report for issue #129 (A 臂 full 套基线).

Reads graded results_*.jsonl from the bench runs dir for ONE experiment id + arm,
computes per-task pass rate (cells = task x rep, pass = frac >= 1.0), tokens and wall time,
writes baseline.json, and prints the per-task distribution used by selection.md.

Usage:
  python -X utf8 analyze_baseline.py --runs <bench>/runs --experiment <id> --arm A-baseline-scan \
      --suite full --out baseline.json
"""
import argparse, glob, json, os, statistics

PRICE = {'cache_hit': 0.04, 'cache_miss': 2.0, 'output': 8.0}  # CNY per Mtok, config.ab-a.json


def iter_jsonl(path):
    with open(path, encoding='utf-8', errors='replace') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                yield json.loads(line)
            except json.JSONDecodeError:
                continue


def cost_of(ev):
    miss = ev.get('ev_input', 0) + ev.get('ev_cache_read', 0) * 0
    hit = ev.get('ev_cache_read', 0)
    out = ev.get('ev_output', 0)
    # ev_input already excludes cache-read in this bench (prompt tokens split); align with README accounting
    return (miss / 1e6 * PRICE['cache_miss'] + hit / 1e6 * PRICE['cache_hit'] + out / 1e6 * PRICE['output'])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--runs', required=True)
    ap.add_argument('--experiment', required=True)
    ap.add_argument('--arm', default='A-baseline-scan')
    ap.add_argument('--suite', default='full')
    ap.add_argument('--suite-file', default=None)
    ap.add_argument('--out', default='baseline.json')
    a = ap.parse_args()

    suite_ids = None
    if a.suite_file and os.path.isfile(a.suite_file):
        suite_ids = json.load(open(a.suite_file, encoding='utf-8'))['task_ids']

    files = sorted(glob.glob(os.path.join(a.runs, f'results_{a.arm}_r*.jsonl')))
    if not files:
        raise SystemExit(f'no results files for arm {a.arm} in {a.runs} (run bench.py grade first)')
    rows, foreign = [], 0
    for fp in files:
        for r in iter_jsonl(fp):
            eid = (r.get('experiment') or {}).get('id')
            if eid != a.experiment:
                foreign += 1
                continue
            r['_file'] = os.path.basename(fp)
            rows.append(r)

    by_task = {}
    for r in rows:
        by_task.setdefault(r['task_id'], []).append(r)

    tasks = []
    for tid in sorted(by_task):
        recs = by_task[tid]
        n = len(recs)
        scored = [r for r in recs if r.get('status') == 'ok' and isinstance(r.get('frac'), (int, float))]
        passes = sum(1 for r in scored if r['frac'] >= 1.0)
        errs = [r for r in recs if 'grader_error' in (r.get('detail') or {}) or r.get('status') != 'ok']
        ev = [r.get('events') or {} for r in recs]
        miss = sum(e.get('ev_input', 0) for e in ev)
        hit = sum(e.get('ev_cache_read', 0) for e in ev)
        out = sum(e.get('ev_output', 0) for e in ev)
        tasks.append({
            'task_id': tid,
            'dimension': recs[0].get('dimension'),
            'source': recs[0].get('source'),
            'stratum': recs[0].get('stratum'),
            'n_cells': n,
            'n_scored': len(scored),
            'n_pass': passes,
            'p_hat': (passes / len(scored)) if scored else None,
            'mean_frac': (statistics.fmean(r['frac'] for r in scored) if scored else None),
            'statuses': sorted({r.get('status') for r in recs}),
            'grader_error': any('grader_error' in (r.get('detail') or {}) for r in recs),
            'wall_s_mean': statistics.fmean(r.get('wall_s') or 0 for r in recs),
            'tokens': {'input': miss, 'cache_read': hit, 'output': out, 'total': miss + hit + out},
            'cost_cny': cost_of({'ev_input': miss, 'ev_cache_read': hit, 'ev_output': out}),
            'leak_suspect': any(r.get('leak_suspect') for r in recs),
            'unverified': any(r.get('unverified') for r in recs),
        })

    n_cells = sum(t['n_cells'] for t in tasks)
    n_scored = sum(t['n_scored'] for t in tasks)
    n_pass = sum(t['n_pass'] for t in tasks)
    with_p = [t for t in tasks if t['p_hat'] is not None]
    doc = {
        'meta': {
            'experiment_id': a.experiment,
            'arm': a.arm,
            'suite': a.suite,
            'n_suite_tasks': len(suite_ids) if suite_ids else None,
            'reps': 1,
            'runs_dir': os.path.abspath(a.runs),
            'results_files': [os.path.basename(f) for f in files],
            'rows_total': len(rows),
            'rows_foreign_experiment_ignored': foreign,
            'pricing_cny_per_mtok': PRICE,
        },
        'totals': {
            'n_tasks': len(tasks),
            'n_cells': n_cells,
            'n_scored': n_scored,
            'n_pass': n_pass,
            'pass_rate': (n_pass / n_scored) if n_scored else None,
            'cells_ungraded_or_error': n_cells - n_scored,
            'tokens': {
                'input': sum(t['tokens']['input'] for t in tasks),
                'cache_read': sum(t['tokens']['cache_read'] for t in tasks),
                'output': sum(t['tokens']['output'] for t in tasks),
                'total': sum(t['tokens']['total'] for t in tasks),
            },
            'cost_cny': sum(t['cost_cny'] for t in tasks),
            'wall_s_sum': sum(t['wall_s_mean'] * t['n_cells'] for t in tasks),
            'wall_s_mean': statistics.fmean(t['wall_s_mean'] for t in tasks) if tasks else None,
        },
        'distribution': {},
        'tasks': tasks,
    }
    dist = {}
    for t in with_p:
        k = f"{t['p_hat']:.2f}"
        dist[k] = dist.get(k, 0) + 1
    doc['distribution'] = {'p_hat_histogram': dist}
    if with_p:
        ps = [t['p_hat'] for t in with_p]
        doc['distribution'].update({
            'mean_p_hat': statistics.fmean(ps),
            'n_p_le_0.75': sum(1 for p in ps if p <= 0.75),
            'n_p_eq_0': sum(1 for p in ps if p == 0.0),
            'n_p_eq_1': sum(1 for p in ps if p == 1.0),
        })
    missing = sorted(set(suite_ids) - set(by_task)) if suite_ids else []
    doc['meta']['suite_tasks_missing_from_results'] = missing
    json.dump(doc, open(a.out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    tot = doc['totals']
    print(f"tasks={tot['n_tasks']} cells={tot['n_cells']} scored={tot['n_scored']} pass={tot['n_pass']} "
          f"rate={tot['pass_rate']}")
    print(f"tokens total={tot['tokens']['total']} cost=CNY {tot['cost_cny']:.4f} wall_mean_s={tot['wall_s_mean']:.1f}")
    print('p_hat histogram:', dist)
    print('n_p_le_0.75 =', doc['distribution'].get('n_p_le_0.75'))
    if missing:
        print('MISSING suite tasks:', len(missing), missing[:10])


if __name__ == '__main__':
    main()