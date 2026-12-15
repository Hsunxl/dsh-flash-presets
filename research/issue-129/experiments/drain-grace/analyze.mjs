import fs from 'node:fs';
const j = JSON.parse(fs.readFileSync(new URL('./mechanism-results.json', import.meta.url), 'utf8'));
const m = new Map();
for (const x of j.results) { if (!m.has(x.grace)) m.set(x.grace, []); m.get(x.grace).push(x); }
for (const [g, rows] of m) {
  console.log('grace', g);
  const byD = new Map();
  for (const x of rows) { const k = x.delay; if (!byD.has(k)) byD.set(k, { cap: 0, n: 0, lag: [], ms: [], forced: 0 }); const b = byD.get(k); b.n++; if (x.tailCaptured) b.cap++; if (x.pipeForced) b.forced++; if (x.actualTailLagMs != null) b.lag.push(x.actualTailLagMs); b.ms.push(x.settleMsFromRootExit); }
  for (const [d, b] of [...byD].sort((a, b) => a[0] - b[0])) console.log('  delay', d, 'cap', b.cap + '/' + b.n, 'forced', b.forced, 'lag', JSON.stringify(b.lag), 'settle', JSON.stringify(b.ms));
}
const real = JSON.parse(fs.readFileSync(new URL('./results.json', import.meta.url), 'utf8'));
console.log('real path rows', real.results.length, 'tailCaptured', real.results.filter(x=>x.tailCaptured).length, 'pipeForced', real.results.filter(x=>x.pipeForced).length);
