/**
 * 计划模式跨进程文件锁、路径解析与持久化工具原语。
 */

import { existsSync, readFileSync, writeSync, mkdirSync, renameSync, statSync, openSync, closeSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const HEADLESS_ENV = "DSH_PLAN_MODE_UI_HEADLESS";
const HEADLESS_PROMPT_VALUES = new Set(["prompt", "prompt-only", "sections"]);
const WIN_TRANSIENT_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

export function dshHome() {
  const v = process.env.DSH_HOME;
  return v !== undefined && v !== "" ? v : join(homedir(), ".dsh");
}

export function headlessForced() {
  const v = String(process.env[HEADLESS_ENV] ?? "").trim().toLowerCase();
  return v === "off" || v === "0" || v === "false" || v === "no";
}

export function headlessPromptOnly() {
  const v = String(process.env[HEADLESS_ENV] ?? "").trim().toLowerCase();
  return HEADLESS_PROMPT_VALUES.has(v);
}

export function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (error) {}
}

/** Windows 跨进程/杀毒瞬时占用重试的原子 rename；永久失败时清理 tmp 并向上抛错。 */
export function renameAtomicSync(tmp, dest) {
  const maxAttempts = process.platform === "win32" ? 8 : 1;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      renameSync(tmp, dest);
      return;
    } catch (error) {
      if (process.platform === "win32" && error && WIN_TRANSIENT_CODES.has(error.code) && attempt + 1 < maxAttempts) {
        sleepSync(10 * (attempt + 1));
        continue;
      }
      try { unlinkSync(tmp); } catch (error2) {}
      throw error;
    }
  }
}

/** 解析锁文件 token 里的持有进程 PID；格式不符返回 null。 */
function lockHolderPid(content) {
  if (typeof content !== "string") return null;
  const m = /^(\d+):/.exec(content.trim());
  if (!m) return null;
  const pid = Number(m[1]);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

/** PID 是否仍存活：EPERM 说明进程存在但无权限发信号，按存活处理；无法判定时也按存活处理（不抢占）。 */
function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error && error.code === "EPERM") return true;
    if (error && error.code === "ESRCH") return false;
    return true;
  }
}

/**
 * 回收一个已确认陈旧的锁。先把当前锁 rename 到唯一 stale 路径，再读回 token 确认
 * 移走的正是刚才判定死亡的那把锁；如果中间已有新持有者创建了锁，token 会不同，
 * 此时把锁文件恢复回原位并让调用方重试，绝不再 unlink 别人的活锁。
 * 返回 true 表示旧锁已被移除；false 表示检测到竞态并已恢复（调用方应重试）。
 */
function reclaimStaleLock(lock, expectedToken) {
  const stale = lock + ".stale." + process.pid + "." + Date.now() + "." + Math.random().toString(36).slice(2);
  renameSync(lock, stale);
  let movedToken = null;
  try { movedToken = readFileSync(stale, "utf8"); } catch (error) {}
  if (expectedToken !== null && movedToken !== expectedToken) {
    // rename 与读取之间锁被新持有者替换了：恢复现场，不能把活锁删掉。
    try {
      if (!existsSync(lock)) renameSync(stale, lock);
      else throw Object.assign(new Error("lock reclaim race: cannot restore moved live lock"), { code: "ELOCKRESTORE" });
    } catch (error) {
      if (error && error.code === "ELOCKRESTORE") throw error;
      throw Object.assign(new Error("lock reclaim race: restore failed"), { code: "ELOCKRESTORE" });
    }
    return false;
  }
  try { unlinkSync(stale); } catch (error) {}
  return true;
}

/**
 * 跨进程写锁：同一 $DSH_HOME 上可能同时跑多个实例（桌面端 + CLI），
 * 单纯 rename 覆盖会让最后写入者把别人的改动抹掉。加锁 + 写前以磁盘为准重载；
 * 等锁超时绝不无锁硬写。只有确认持有进程已退出（或 token 不可解析且 mtime 过旧）才回收，
 * 回收时用 token 二次确认，绝不因“等得久了”抢占仍在运行的持有者。
 */
export function withLock(lock, fn) {
  const dir = dirname(lock);
  const token = process.pid + ":" + Date.now() + ":" + Math.random().toString(36).slice(2);
  let fd = null;
  let winTransient = 0;
  try { mkdirSync(dir, { recursive: true }); } catch (error) {}
  for (let i = 0; i < 120 && fd === null; i++) {
    try {
      fd = openSync(lock, "wx");
      try {
        writeSync(fd, token);
      } catch (writeErr) {
        try { closeSync(fd); } catch (e2) {}
        try { unlinkSync(lock); } catch (e3) {}
        fd = null;
        throw writeErr;
      }
    } catch (error) {
      if (error && error.code !== "EEXIST") {
        // Windows 上刚 unlink 的锁文件偶发短暂 EPERM/EBUSY/EACCES（delete-pending / 杀软句柄）：有界重试
        if (process.platform === "win32" && WIN_TRANSIENT_CODES.has(error.code) && winTransient < 20) {
          winTransient += 1;
          sleepSync(10);
          continue;
        }
        throw error;
      }
      let holderPid = null;
      let holderKnown = true;
      let holderToken = null;
      try {
        holderToken = readFileSync(lock, "utf8");
        holderPid = lockHolderPid(holderToken);
      } catch (errorRead) {
        holderKnown = false;
      }
      // 持有进程已退出（或读到空/损坏 token）才算陈旧；持有者仍存活时只等待，不抢占
      const holderDead = holderKnown && holderPid !== null && !pidAlive(holderPid);
      const tokenUnreadable = !holderKnown || holderPid === null;
      try {
        if (holderDead || (tokenUnreadable && Date.now() - statSync(lock).mtimeMs > 3000)) {
          if (reclaimStaleLock(lock, holderToken)) continue;
        }
      } catch (error2) {
        // token 二次确认失败说明回收窗口里出现了新持有者：fail-closed，不能继续抢锁。
        if (error2 && error2.code === "ELOCKRESTORE") throw error2;
      }
      sleepSync(10);
    }
  }
  if (fd === null) {
    throw new Error("[plan-mode-ui] lock acquisition timed out: " + lock);
  }
  try {
    return fn();
  } finally {
    try { closeSync(fd); } catch (error) {}
    // 仅当锁文件仍归本调用方所有时才 unlink，防止因陈旧锁回收误删新持有者的锁
    try {
      if (readFileSync(lock, "utf8") === token) unlinkSync(lock);
    } catch (error) {}
  }
}

export function mergeSessionMap(diskMap, memMap, setPair, delKey, now, ttlMs, maxEntries) {
  // 以磁盘最新快照为权威基线，仅叠加本次显式变更（setPair / delKey），避免陈旧内存表复活跨进程已删除条目
  const merged = new Map();
  for (const [k, ts] of diskMap) {
    if (typeof ts === "number" && now - ts < ttlMs) merged.set(k, ts);
  }
  if (setPair !== undefined) {
    // 先删再插移到队尾，防止刚写入的热键在超出 maxEntries 时被首项淘汰
    merged.delete(setPair[0]);
    merged.set(setPair[0], setPair[1]);
  }
  if (delKey !== undefined) merged.delete(delKey);
  while (merged.size > maxEntries) merged.delete(merged.keys().next().value);
  memMap.clear();
  for (const [k, ts] of merged) memMap.set(k, ts);
  const obj = {};
  for (const [k, ts] of merged) obj[k] = ts;
  return obj;
}

// 仅用于单元测试：验证回收陈旧锁时会二次核对 token，不误删新持有者的锁。
export const __reclaimStaleLockForTest = reclaimStaleLock;
