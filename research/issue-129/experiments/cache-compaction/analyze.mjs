// 实验 4：缓存命中率与自动压缩对 A vs F Token/费用对比的混杂量化与固定对照。
// 数据源：research/issue-129/data 公开数据（A/B/F1 = clean29 87 条；S = F 补跑 115 题 345 条）。
// 口径：ev_input=未缓存输入(miss)，ev_cache_read=缓存读(hit)，ev_output=输出，ev_total=三者之和；
//       费用按官方高峰价 未缓存输入 ¥2/M、缓存命中 ¥0.04/M、输出 ¥8/M 重算（与 README §3.3 一致）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(HERE, '../../data');
const P_MISS = 2, P_HIT = 0.04, P_OUT = 8;
const load = (rel) => fs.readFileSync(path.join(DATA, rel), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const load3 = (prefix) => ['r0', 'r1', 'r2'].flatMap((r) => load(prefix + '_' + r + '.jsonl'));
const D = {
  A: load3('clean29/results_A-original'),
  B: load3('clean29/results_B-modified'),
  F1: load3('clean29/results_F-bg-slim'),
  S: load3('supplement/results_F-bg-slim_rerun'),
};
const aTasks = new Set(D.A.map((r) => r.task_id));
D.F2 = D.S.filter((r) => aTasks.has(r.task_id));
const ev = (r, k) => Number((r.events || {})[k] || 0);
const hitRate = (rows) => { const h = rows.reduce((s, r) => s + ev(r, 'ev_cache_read'), 0); const i = rows.reduce((s, r) => s + ev(r, 'ev_input'), 0); return h + i === 0 ? 0 : h / (h + i); };
const H0 = hitRate(D.A);
const costOrig = (r) => (ev(r, 'ev_input') * P_MISS + ev(r, 'ev_cache_read') * P_HIT + ev(r, 'ev_output') * P_OUT) / 1e6;
const costNorm = (r, h0 = H0) => { const inp = ev(r, 'ev_input') + ev(r, 'ev_cache_read'); return (inp * ((1 - h0) * P_MISS + h0 * P_HIT) + ev(r, 'ev_output') * P_OUT) / 1e6; };

// 口径自检：每条记录 ev_total 必须等于三项之和
let checked = 0, mismatches = [];
for (const [name, rows] of Object.entries(D)) for (const r of rows) { checked++; if (ev(r, 'ev_total') !== ev(r, 'ev_input') + ev(r, 'ev_cache_read') + ev(r, 'ev_output')) mismatches.push({ set: name, task_id: r.task_id }); }

const armStats = (rows) => {
  const sum = (k) => rows.reduce((s, r) => s + ev(r, k), 0);
  const inp = sum('ev_input'), hit = sum('ev_cache_read'), out = sum('ev_output'), tot = sum('ev_total');
  const cost = rows.reduce((s, r) => s + costOrig(r), 0);
  const costNormTotal = rows.reduce((s, r) => s + costNorm(r), 0);
  const compRec = rows.filter((r) => ev(r, 'compaction_events') > 0);
  return {
    n: rows.length, tasks: new Set(rows.map((r) => r.task_id)).size,
    ev_input: inp, ev_cache_read: hit, ev_output: out, ev_total: tot,
    cache_hit_rate: hit / (hit + inp), cost_cny: cost, cost_norm_fixed_hit_cny: costNormTotal,
    mean_tokens: tot / rows.length, mean_cost_cny: cost / rows.length,
    compaction_events: sum('compaction_events'), compaction_records: compRec.length, compaction_dur_s: sum('compaction_dur_s'),
  };
};
const arms = Object.fromEntries(Object.entries(D).map(([k, rows]) => [k, armStats(rows)]));

const keyOf = (r) => r.task_id + '|' + r.rep;
const index = (rows) => new Map(rows.map((r) => [keyOf(r), r]));
function bootstrapMeanCI(vals, reps = 4000) {
  if (vals.length === 0) return null;
  const means = [];
  for (let i = 0; i < reps; i++) { let s = 0; for (let j = 0; j < vals.length; j++) s += vals[Math.floor(Math.random() * vals.length)]; means.push(s / vals.length); }
  means.sort((a, b) => a - b);
  return [means[Math.floor(reps * 0.025)], means[Math.floor(reps * 0.975)]];
}
const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;
const median = (v) => { const s = [...v].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function compare(baseName, armName) {
  const bi = index(D[baseName]), ai = index(D[armName]);
  const keys = [...bi.keys()].filter((k) => ai.has(k));
  const rows = keys.map((k) => {
    const b = bi.get(k), a = ai.get(k);
    return {
      key: k,
      dTotal: ev(a, 'ev_total') - ev(b, 'ev_total'),
      dInput: ev(a, 'ev_input') - ev(b, 'ev_input'),
      dHit: ev(a, 'ev_cache_read') - ev(b, 'ev_cache_read'),
      dOut: ev(a, 'ev_output') - ev(b, 'ev_output'),
      dCost: costOrig(a) - costOrig(b),
      dCostNorm: costNorm(a) - costNorm(b),
      dHitRate: (ev(a, 'ev_cache_read') / (ev(a, 'ev_input') + ev(a, 'ev_cache_read'))) - (ev(b, 'ev_cache_read') / (ev(b, 'ev_input') + ev(b, 'ev_cache_read'))),
      dCompaction: ev(a, 'compaction_events') - ev(b, 'compaction_events'),
    };
  });
  const pick = (k) => rows.map((r) => r[k]);
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const baseTotal = D[baseName].reduce((s, r) => s + ev(r, 'ev_total'), 0);
  const baseCost = D[baseName].reduce((s, r) => s + costOrig(r), 0);
  const out = { pairs: rows.length, mean_per_pair: {}, sum: {}, pct: {} };
  for (const k of ['dTotal', 'dInput', 'dHit', 'dOut', 'dCost', 'dCostNorm', 'dHitRate', 'dCompaction']) {
    out.sum[k] = sum(k);
    out.mean_per_pair[k] = mean(pick(k));
    if (k !== 'dHitRate' && k !== 'dCompaction') out.pct[k] = (sum(k) / (k === 'dCost' || k === 'dCostNorm' ? baseCost : baseTotal)) * 100;
  }
  const nz = pick('dTotal').filter((x) => x !== 0).length;
  out.nonzero_total_pairs = nz;
  out.median_dTotal = median(pick('dTotal'));
  out.ci95_mean_dTotal = bootstrapMeanCI(pick('dTotal'));
  out.ci95_mean_dCostNorm = bootstrapMeanCI(pick('dCostNorm'));
  return out;
}
const pairs = {
  A_vs_F1: compare('A', 'F1'),
  A_vs_F2: compare('A', 'F2'),
  F1_vs_F2: compare('F1', 'F2'),
  B_vs_A: compare('A', 'B'),
};
const out = {
  generatedAt: new Date().toISOString(),
  formula: { P_MISS, P_HIT, P_OUT, H0, note: 'cost = (miss*2 + hit*0.04 + out*8)/1e6；cost_norm 把每条记录的输入总 token 按固定命中率 H0 重新计价' },
  invariant: { checked, mismatches: mismatches.length },
  arms, pairs,
};
fs.writeFileSync(path.join(HERE, 'results.json'), JSON.stringify(out, null, 1));
for (const [k, s] of Object.entries(arms)) console.log(k, JSON.stringify({ n: s.n, tasks: s.tasks, total: s.ev_total, hit_rate: +s.cache_hit_rate.toFixed(4), cost: +s.cost_cny.toFixed(4), cost_norm: +s.cost_norm_fixed_hit_cny.toFixed(4), comp: s.compaction_events, compRec: s.compaction_records }));
for (const [k, p] of Object.entries(pairs)) console.log(k, JSON.stringify({ pairs: p.pairs, sum: p.sum, pct: Object.fromEntries(Object.entries(p.pct).map(([kk, v]) => [kk, +v.toFixed(2)])), nz: p.nonzero_total_pairs, med: p.median_dTotal, ci_total: p.ci95_mean_dTotal && p.ci95_mean_dTotal.map((x) => Math.round(x)) }));
console.log('invariant', JSON.stringify(out.invariant));
