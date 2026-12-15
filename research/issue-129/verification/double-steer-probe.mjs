// issue #129 §7.3 第 5 项探针：bg-job-guard 与 delivery-gate 在同一个 agent/turn-stopping 上同时 steer。
//
// 这不是「期望通过」的回归测试，而是冲突复现探针：
//   - 期望输出 steers=2（两个插件各压一条），exit 0 表示冲突复现；
//   - 若输出 1 或 0，说明当前代码/顺序没有复现，exit 1 并打印原因。
//
// 依赖宿主包（@deepseek-ai/dsh-llm、zod）；没有时跳过（exit 0），与 flash-sh 的 host 测试同一约定。
// 用法：
//   DSH_HOST_NM=<dsh 安装的 node_modules> node research/issue-129/verification/double-steer-probe.mjs

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerHooks, createRequire } from 'node:module';

const hostNm = process.env.DSH_HOST_NM ? path.resolve(process.env.DSH_HOST_NM) : '';
const hostRequire = createRequire(hostNm ? path.join(hostNm, '__host__.js') : import.meta.url);
const hostAvailable = (() => {
  if (!hostNm) return false;
  try { hostRequire.resolve('@deepseek-ai/dsh-llm'); return true; } catch { return false; }
})();
if (!hostAvailable) {
  console.log('double-steer-probe: 跳过（未设置 DSH_HOST_NM 或找不到 @deepseek-ai/dsh-llm）');
  process.exit(0);
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context); }
    catch (e) {
      const bare = !specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.startsWith('node:') && !specifier.startsWith('file:');
      if (bare) {
        try { return { url: pathToFileURL(hostRequire.resolve(specifier)).href, shortCircuit: true }; } catch {}
      }
      throw e;
    }
  },
});

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const bg = await import(pathToFileURL(path.join(repoRoot, 'lib', 'bg-job-guard.js')).href);
const dg = await import(pathToFileURL(path.join(repoRoot, 'lib', 'delivery-gate.js')).href);

const ws = mkdtempSync(path.join(tmpdir(), 'dsh-double-steer-'));
const scriptName = process.platform === 'win32' ? 'verify.ps1' : 'verify.sh';
writeFileSync(path.join(ws, scriptName), process.platform === 'win32'
  ? 'Write-Output FAIL; exit 1\n'
  : 'echo FAIL; exit 1\n');

try {
  const listeners = new Map();
  const steers = [];
  const session = { id: 's_double_steer_probe', delegationDepth: 0 };
  const agent = { id: 'a_double_steer_probe', session, steer: (m) => steers.push(m) };
  const jobs = {
    list: (owner) => owner === agent.id
      ? [{ id: 'fl_bash-probe', kind: 'fl_bash', owner: agent.id, status: 'running', label: 'probe job' }]
      : [],
  };
  const ctx = {
    systemPrompt: { section: () => () => {} },
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {}; },
    on: (ev, fn) => { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); return () => {}; },
    get: (n) => n === 'jobs' ? jobs : n === 'workingDirectory' ? { ensure: async () => ws } : undefined,
  };

  bg.apply(ctx, { enabled: true, maxRounds: 2 });
  dg.apply(ctx, { enabled: true, scripts: [scriptName], timeoutMs: 5000, maxRounds: 2 });

  const emit = async (ev, ...args) => { for (const fn of listeners.get(ev) || []) await fn(...args); };
  await emit('session/event', session, { type: 'turn/start', data: { turn: 1 } });
  await emit('session/event', session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'All done!' }] } } });

  const t0 = Date.now();
  await emit('agent/turn-stopping', { agent, turn: 1 });
  const deadline = Date.now() + 5000;
  while (steers.length < 2 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
  }

  const result = {
    steers: steers.length,
    elapsedMs: Date.now() - t0,
    listeners: [...listeners.keys()],
    texts: steers.map((m) => String(m?.content?.[0]?.text || m?.content || '').slice(0, 80)),
  };
  console.log(JSON.stringify(result, null, 2));
  if (steers.length === 2) {
    console.log('CONFLICT REPRODUCED: bg-job-guard + delivery-gate both steered in one turn.');
    process.exitCode = 0;
  } else {
    console.log('NOT REPRODUCED: expected 2 steers, got ' + steers.length);
    process.exitCode = 1;
  }
} finally {
  rmSync(ws, { recursive: true, force: true });
}