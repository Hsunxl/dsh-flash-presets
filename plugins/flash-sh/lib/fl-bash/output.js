// 上游输出泵的本地副本：与 @deepseek-ai/dsh-subprocess-local/src/output.ts 的
// OutputCollector、以及 @deepseek-ai/dsh-tool-bash/src/background.ts 的
// processSources / ringDelta 保持同一语义。
//
// 这里只复制“有界尾窗口 + 累计字节偏移”的必要部分；不引入 spill。
// 目的：fl_bash 的后台输出不再维护自研环形缓冲，而是使用与宿主一致的
// { text, nextOffset, lossy } pull-source 契约。若上游改语义，按同一文件同步。

/**
 * 一条流的有界尾窗口。push() 接收原始 Buffer；readFrom() 返回从 fromByte 起的文本、
 * 下一偏移和 lossy（请求的起点已滑出保留窗口）。
 */
function utf8Forward(buf, index) {
  let i = Math.max(0, Math.min(index, buf.length));
  while (i < buf.length && (buf[i] & 0xc0) === 0x80) i += 1;
  return i;
}

export class OutputCollector {
  constructor(maxBytes, label = "stream") {
    this.maxBytes = Math.max(1, Number(maxBytes) || 1);
    this.label = label;
    this.chunks = [];
    this.bytes = 0;
    this.total = 0;
  }

  push(chunk) {
    if (!chunk || chunk.length === 0) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.total += buf.length;
    this.chunks.push(buf);
    this.bytes += buf.length;
    while (this.bytes > this.maxBytes) {
      const head = this.chunks[0];
      const excess = this.bytes - this.maxBytes;
      const cut = utf8Forward(head, excess);
      if (cut >= head.length) {
        this.chunks.shift();
        this.bytes -= head.length;
      } else {
        this.chunks[0] = head.subarray(cut);
        this.bytes -= cut;
      }
    }
  }

  readFrom(fromByte) {
    const start = Number.isFinite(fromByte) && fromByte >= 0 ? fromByte : 0;
    const windowStart = this.total - this.bytes;
    const buffer = Buffer.concat(this.chunks);
    const lossy = start < windowStart;
    const rel = lossy ? 0 : utf8Forward(buffer, start - windowStart);
    return { text: buffer.subarray(rel).toString("utf8"), nextOffset: this.total, lossy };
  }
}

/**
 * 把进程的两条 observed 流映射成 ctx.jobs 的 pull source。
 * 与上游 processSources 相同：启动完成前读不到内容，读取不消费模型游标。
 */
export function processSources(proc) {
  const source = (channel) => ({
    channel,
    read: (fromByte) => {
      const live = proc();
      return live === undefined
        ? { text: "", nextOffset: fromByte, lossy: false }
        : live.observed[channel].readFrom(fromByte);
    },
  });
  return [source("stdout"), source("stderr")];
}

/**
 * 把一次读取的 chunks 渲染成前台停止等待时的文本：stdout 顺序拼接，
 * stderr 汇总到 [stderr] 段。与上游 ringDelta 相同。
 */
export function ringDelta(chunks) {
  const out = chunks.filter((chunk) => chunk.channel !== "stderr").map((chunk) => chunk.text).join("");
  const err = chunks.filter((chunk) => chunk.channel === "stderr").map((chunk) => chunk.text).join("");
  const separator = out.length > 0 && !out.endsWith("\n") ? "\n" : "";
  return out + (err.length > 0 ? separator + "[stderr]\n" + err : "");
}
