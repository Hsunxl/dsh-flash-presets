import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_LOG_PATH } from "./constants.js";

// 日志文件写盘失败不得影响宿主工具执行；输出走文件而非 stdout（--json 事件流在 stdout）。
export function resolveLogPath() {
  const fromEnv = process.env.PWSH_AB_EVAL_LOG;
  return typeof fromEnv === "string" && fromEnv.trim().length > 0 ? fromEnv.trim() : DEFAULT_LOG_PATH;
}

export function createLogger(base) {
  return function log(event, fields) {
    try {
      const path = resolveLogPath();
      mkdirSync(dirname(path), { recursive: true });
      const record = { ts: Date.now(), iso: new Date().toISOString(), pid: process.pid, ...base, ...(fields || {}), event };
      appendFileSync(path, JSON.stringify(record) + "\n", "utf8");
    } catch (error) {
      // 日志不可写时静默跳过（不影响评测结果）
    }
  };
}
