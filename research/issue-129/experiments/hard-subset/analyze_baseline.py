#!/usr/bin/env python
"""Baseline scan report for issue #129 (A 臂 full 套基线扫描).

Reads graded results_*.jsonl for ONE experiment id + arm, computes per-task pass rate
(cell = task x rep, pass = frac >= 1.0), tokens, wall time; writes baseline.json.

grader_error cells are NOT counted as wrong answers (they are ungradable): they get
p_hat=None and are excluded from the pass-rate denominator, and listed separately.

Usage:
  python -X utf8 analyze_baseline.py --runs <bench>/runs --experiment <id> \
      --arm A-baseline-scan --suite-file <bench>/suites/full.json --out baseline.json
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--runs', required=True)
    ap.add_argument('--experiment', required=True)
    ap.add_argument('--arm', default='A-baseline-scan')
    ap.add_argument('--suite', default='full')
    ap.add_argument('--suite-file', default=None)
    ap.add_argument('--hard-suite-file', default=None)
    ap.add_argument('--clean-suite-file', default=None)
    ap.add_argument('--threshold', type=float, default=0.75)
    ap.add_argument('--out', default='baseline.json')
    a = ap.parse_args()

    suite_ids = json.load(open(a.suite_file, encoding='utf-8'))['task_ids'] if a.suite_file else None
    hard_ids = set(json.load(open(a.hard_suite_file, encoding='utf-8'))['task_ids']) if a.hard_suite_file else set()
    clean_ids = set(json.load(open(a.clean_suite_file, encoding='utf-8'))['task_ids']) if a.clean_suite_file else set()

    files = sorted(glob.glob(os.path.join(a.runs, f'results_{a.arm}_r*.jsonl')))
    if not files:
        raise SystemExit(f'no results files for arm {a.arm} in {a.runs} (run bench.py grade first)')
    rows, foreign = [], 0
    for fp in files:
        for r in iter_jsonl(fp):
            if (r.get('experiment') or {}).get('id') != a.experiment:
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
        ge = [r for r in recs if 'grader_error' in (r.get('detail') or {})]
        scored = [r for r in recs if r not in ge and r.get('status') == 'ok' and isinstance(r.get('frac'), (int, float))]
        passes = sum(1 for r in scored if r['frac'] >= 1.0)
        ev = [r.get('events') or {} for r in recs]
        miss = sum(e.get('ev_input', 0) for e in ev)
        hit = sum(e.get('ev_cache_read', 0) for e in ev)
        out = sum(e.get('ev_output', 0) for e in ev)
        fracs = [r['frac'] for r in scored]
        tasks.append({
            'task_id': tid,
            'dimension': recs[0].get('dimension'),
            'source': recs[0].get('source'),
            'stratum': recs[0].get('stratum'),
            'in_hardcore43': tid in hard_ids,
            'in_clean27': tid in clean_ids,
            'n_cells': len(recs),
            'n_scored': len(scored),
            'n_pass': passes,
            'p_hat': (passes / len(scored)) if scored else None,
            'mean_frac': (statistics.fmean(fracs) if fracs else None),
            'statuses': sorted({r.get('status') for r in recs}),
            'grader_error': bool(ge),
            'grader_error_detail': (ge[0].get('detail') if ge else None),
            'rids': [r.get('rid') for r in recs],
            'wall_s_mean': statistics.fmean(r.get('wall_s') or 0 for r in recs),
            'tokens': {'input': miss, 'cache_read': hit, 'output': out, 'total': miss + hit + out},
            'cost_cny': (miss / 1e6 * PRICE['cache_miss'] + hit / 1e6 * PRICE['cache_hit']
                         + out / 1e6 * PRICE['output']),
            'leak_suspect': any(r.get('leak_suspect') for r in recs),
            'unverified': any(r.get('unverified') for r in recs),
        })

    graded = [t for t in tasks if t['p_hat'] is not None]
    n_cells = sum(t['n_cells'] for t in tasks)
    n_scored = sum(t['n_scored'] for t in graded)
    n_pass = sum(t['n_pass'] for t in graded)
    subset = [t for t in graded if t['p_hat'] <= a.threshold]
    erg = [t for t in tasks if t['grader_error']]
    dims = {}
    for t in tasks:
        d = dims.setdefault(t['dimension'], {'tasks': 0, 'scored': 0, 'pass': 0, 'fails': 0})
        d['tasks'] += 1
        if t['p_hat'] is not None:
            d['scored'] += t['n_scored']
            d['pass'] += t['n_pass']
            d['fails'] += (t['n_scored'] - t['n_pass'])
    for d in dims.values():
        d['pass_rate'] = (d['pass'] / d['scored']) if d['scored'] else None

    doc = {
        'meta': {
            'experiment_id': a.experiment,
            'arm': a.arm,
            'arm_equivalence': 'preset/plugins/patches/expect/proxy_port 与 config.ab-a.json 的 A-original 逐字段一致；仅改了臂标签以避免与既有 runs 同名',
            'suite': a.suite,
            'n_suite_tasks': len(suite_ids) if suite_ids else None,
            'reps': 1,
            'runs_dir': os.path.abspath(a.runs),
            'results_files': [os.path.basename(f) for f in files],
            'rows_total': len(rows),
            'rows_foreign_experiment_ignored': foreign,
            'pricing_cny_per_mtok': PRICE,
            'selection_threshold': a.threshold,
        },
        'totals': {
            'n_tasks': len(tasks),
            'n_tasks_gradable': len(graded),
            'n_cells': n_cells,
            'n_scored': n_scored,
            'n_pass': n_pass,
            'pass_rate_excluding_grader_error': (n_pass / n_scored) if n_scored else None,
            'pass_rate_as_scored_including_grader_error_as_wrong': (n_pass / n_cells) if n_cells else None,
            'cells_grader_error': len(erg),
            'tokens': {
                'input': sum(t['tokens']['input'] for t in tasks),
                'cache_read': sum(t['tokens']['cache_read'] for t in tasks),
                'output': sum(t['tokens']['output'] for t in tasks),
                'total': sum(t['tokens']['total'] for t in tasks),
            },
            'cost_cny': sum(t['cost_cny'] for t in tasks),
            'wall_s_mean': statistics.fmean(t['wall_s_mean'] for t in tasks) if tasks else None,
            'wall_s_median': statistics.median(t['wall_s_mean'] for t in tasks) if tasks else None,
            'wall_s_max': max(t['wall_s_mean'] for t in tasks) if tasks else None,
        },
        'distribution': {
            'p_hat_counts': {('%.2f' % t['p_hat']): sum(1 for x in graded if abs(x['p_hat'] - t['p_hat']) < 1e-9)
                             for t in graded},
            'mean_frac_counts': ('见 mean_frac 字段：r=1 时 mean_frac==p_hat，部分通过的题记 frac<1'),
            'n_subset': len(subset),
            'subset_fraction_of_suite': (len(subset) / len(tasks)) if tasks else None,
            'per_dimension': dims,
            'subset_overlap_hardcore43': sum(1 for t in subset if t['in_hardcore43']),
            'subset_overlap_clean27': sum(1 for t in subset if t['in_clean27']),
            'failures_not_in_subset_partial_credit': [t['task_id'] for t in graded
                                                      if t['p_hat'] > a.threshold and (t['mean_frac'] or 1) < 1.0],
        },
        'subset_task_ids': [t['task_id'] for t in subset],
        'indeterminate_task_ids': [t['task_id'] for t in erg],
        'tasks': tasks,
    }
    ts = [r.get('ts') for r in rows if r.get('ts')]
    doc['meta']['scan_window_ts'] = {'first': min(ts) if ts else None, 'last': max(ts) if ts else None,
                                     'span_s': (max(ts) - min(ts)) if ts else None}
    doc['meta']['model'] = rows[0].get('model') if rows else None
    doc['meta']['host'] = rows[0].get('host') if rows else None
    doc['meta']['isolation'] = rows[0].get('isolation') if rows else None
    doc['meta']['slots'] = 6
    keys = [(r.get('arm'), r.get('task_id'), r.get('rep')) for r in rows]
    doc['integrity'] = {'duplicate_cells': len(keys) - len(set(keys)), 'n_unique_tasks': len(by_task),
                        'leak_suspect_cells': sum(1 for r in rows if r.get('leak_suspect')),
                        'unverified_cells': sum(1 for r in rows if r.get('unverified')),
                        'resampled_cells': sum(1 for r in rows if r.get('resampled'))}
    missing = sorted(set(suite_ids) - set(by_task)) if suite_ids else []
    doc['meta']['suite_tasks_missing_from_results'] = missing
    json.dump(doc, open(a.out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    tot = doc['totals']
    print(f"tasks={tot['n_tasks']} gradable={tot['n_tasks_gradable']} cells={tot['n_cells']} scored={tot['n_scored']} pass={tot['n_pass']}")
    print(f"pass_rate(excl grader_error)={tot['pass_rate_excluding_grader_error']:.4f}  as_scored={tot['pass_rate_as_scored_including_grader_error_as_wrong']:.4f}")
    print(f"tokens={tot['tokens']['total']} cost=CNY {tot['cost_cny']:.4f} wall mean/median/max s = "
          f"{tot['wall_s_mean']:.1f}/{tot['wall_s_median']:.1f}/{tot['wall_s_max']:.1f}")
    print('p_hat counts:', doc['distribution']['p_hat_counts'])
    print('n_subset(p<=%.2f) = %d' % (a.threshold, doc['distribution']['n_subset']))
    for name, d in dims.items():
        print(f"  dim {name}: tasks={d['tasks']} pass={d['pass']}/{d['scored']} ({d['pass_rate']:.3f})")
    print('subset_ids:', doc['subset_task_ids'])
    print('grader_error ids:', doc['indeterminate_task_ids'])
    if missing:
        print('MISSING suite tasks:', len(missing), missing[:10])


if __name__ == '__main__':
    main()