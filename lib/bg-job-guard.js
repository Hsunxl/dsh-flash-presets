// 后台作业防遗忘守卫（bg-job-guard，零 system prompt token，保前缀缓存，全端通用）：
// 1. 缓存友好尾部提醒（agent/pre-step）：从权威 ctx.jobs 实时列出本会话处于 running/stopping 的作业，
//    仅在「活跃作业集合变化 / 发生上下文压缩后 / 新回合开启时」追加极简 <system-reminder>（绝不输出秒级计时器），
//    任务结束后立刻停止提醒（杜绝脏提醒），无活跃作业时 0 字节开销。
// 2. 带熔断上限的 Stop 门禁（agent/turn-stopping）：若模型在仍有活跃后台作业时试图结束回合，
//    且最终回复未显式点名移交这些 jobId，则 steer 提醒其等待完成（job_output）、清理（job_kill）或明确移交用户（每回合最多拦 maxRounds=2 次）。
// 开关：DSH_BG_JOB_GUARD=0|1 或 config.bgJobGuard.enabled=false（默认开启）。

export const name = "bg-job-guard";
export const inject = [];
export const __mentionsJobIdForTest = mentionsJobId;

const TAG = "[bg-job-guard]";
const SESSION_CAP = 200;
const DEFAULT_MAX_ROUNDS = 2;
const MAX_ROUNDS_CAP = 5;
const LABEL_MAX_CHARS = 80;
// 移交豁免要求答复里出现完整的 jobId 词元；过短（如纯数字序号）无法可靠区分，不参与豁免
const HANDOFF_MIN_ID_LEN = 4;

function mentionsJobId(text, id) {
  const s = String(id);
  if (s.length < HANDOFF_MIN_ID_LEN) return false;
  const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // 完整词元：前面不能紧邻 id 延续字符；后面允许句末标点，但 "." "/" ":" 后若还有
  // id 字符，说明文本写的是更长的 id/路径（如 job-1234.5、job-1234/log），不算点名。
  return new RegExp("(^|[^A-Za-z0-9_.:/-])" + escaped + "(?=$|[^A-Za-z0-9_-])(?![.:/][A-Za-z0-9_-])").test(text);
}

let cachedCreateUserMessage;
async function makeUserMessage(text, source) {
  if (cachedCreateUserMessage === undefined) {
    try {
      const mod = await import("@deepseek-ai/dsh-llm");
      cachedCreateUserMessage = typeof mod.createUserMessage === "function" ? mod.createUserMessage : null;
    } catch (error) {
      cachedCreateUserMessage = null;
    }
  }
  const content = [{ type: "text", text }];
  if (cachedCreateUserMessage) return cachedCreateUserMessage({ content, source });
  return { role: "user", content, source };
}

function log(message) {
  try { console.info(TAG + " " + message); } catch (error) {}
}

function isOff(config) {
  const env = String(process.env.DSH_BG_JOB_GUARD ?? "").trim().toLowerCase();
  if (env === "0" || env === "false" || env === "off") return true;
  if (env === "1" || env === "true" || env === "on") return false;
  return config?.enabled === false;
}

function clampInt(v, fallback, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function isSubagent(session) {
  if (!session || typeof session !== "object") return false;
  return session.delegationDepth > 0 || session.header?.delegationDepth > 0 || session.header?.origin === "subagent";
}

function sessionKey(session) {
  if (!session || typeof session !== "object") return undefined;
  const id = session.id || session.sessionId;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

function resolveSvc(ctx, agent, svc) {
  try {
    const get = (k) => {
      try { return agent?.ctx?.get?.(k) ?? ctx?.get?.(k); } catch (error) { return undefined; }
    };
    const presets = get("agentPresets");
    return (presets && typeof presets.serviceFor === "function" ? presets.serviceFor(agent, svc) : undefined) ?? get(svc);
  } catch (error) {
    return undefined;
  }
}

function isSessionReadOnlyOrPlanning(ctx, agent) {
  try {
    const pm = resolveSvc(ctx, agent, "planMode");
    if (pm && typeof pm.loggedActive === "function" && agent?.session !== undefined && pm.loggedActive(agent.session) === true) return true;
    const proj = resolveSvc(ctx, agent, "sessionProjections");
    if (proj && agent?.session !== undefined) {
      if (typeof proj.snapshot === "function") {
        const snap = proj.snapshot(agent.session, ["plan"]);
        const plan = snap?.values?.plan ?? snap?.plan ?? snap?.planMode;
        if (plan && plan.active === true) return true;
      } else if (typeof proj.stateOf === "function") {
        const st = proj.stateOf(agent.session, "plan");
        if (st && st.active === true) return true;
      }
    }
  } catch (error) {}
  return false;
}

/** 从权威 ctx.jobs 列出归属当前 agent/session 的活跃作业（仅 running / stopping）。 */
export function activeJobsFor(ctx, agent) {
  const jobs = resolveSvc(ctx, agent, "jobs");
  if (!jobs || typeof jobs.list !== "function") return [];
  const owner = agent?.id ?? sessionKey(agent?.session);
  if (!owner) return [];
  let list;
  try {
    list = jobs.list(owner);
  } catch (error) {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const active = list.filter((j) => j && j.owner === owner && (j.status === "running" || j.status === "stopping"));
  active.sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
  return active;
}

function compactLabel(raw) {
  const s = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= LABEL_MAX_CHARS) return s;
  return s.slice(0, LABEL_MAX_CHARS - 1) + "…";
}

/** 渲染缓存友好的离散活跃后台清单（不含秒级跳动计时器）。 */
export function renderActiveJobsReminder(activeJobs, compacted) {
  const header = compacted
    ? "[bg-job-guard] Context was compacted; active background jobs still running in this session:"
    : "[bg-job-guard] Active background jobs in this session:";
  const lines = [header];
  for (const j of activeJobs) {
    lines.push(`- id=${j.id} | kind=${j.kind ?? "job"} | state=${j.status} | cmd=${JSON.stringify(compactLabel(j.label))}`);
  }
  lines.push("Use job_output to check/wait, or job_kill to stop jobs you no longer need.");
  return "<system-reminder>\n" + lines.join("\n") + "\n</system-reminder>";
}

function jobsSignature(activeJobs) {
  return activeJobs.map((j) => `${j.id}:${j.status}`).join("|");
}

function capSet(map, key, value) {
  map.delete(key);
  while (map.size >= SESSION_CAP) map.delete(map.keys().next().value);
  map.set(key, value);
}

export function apply(ctx, config) {
  const cfg = config !== null && typeof config === "object" ? config : {};
  const resolved = {
    enabled: cfg.enabled !== false,
    maxRounds: clampInt(cfg.maxRounds, DEFAULT_MAX_ROUNDS, 0, MAX_ROUNDS_CAP),
  };
  let disposed = false;
  // 每会话状态：最近一次提醒的作业集合签名、是否刚经历压缩、当前回合最终助手文本、Stop 拦截计数
  const state = new Map();
  const getState = (key) => {
    let st = state.get(key);
    if (!st) {
      st = { lastSig: "", compacted: false, turn: undefined, stopRounds: 0, lastAssistantText: "" };
      capSet(state, key, st);
    }
    return st;
  };

  if (typeof ctx.effect === "function") {
    ctx.effect(() => () => {
      disposed = true;
      state.clear();
    }, "bg-job-guard: lifecycle");
  }
  if (typeof ctx.on !== "function") return;

  // 监听压缩与回合事件：压缩后强制重注活跃后台清单，绝不在 0.25 早期压缩后失忆
  const offSession = ctx.on("session/event", (session, event) => {
    if (disposed || isOff(resolved) || !session || !event || isSubagent(session)) return;
    const key = sessionKey(session);
    if (key === undefined) return;
    const type = event.type;
    const d = event.data !== undefined && event.data !== null && typeof event.data === "object" ? event.data : event;
    if (type === "turn/start") {
      const st = getState(key);
      st.turn = d.turn ?? st.turn;
      st.stopRounds = 0;
      st.lastAssistantText = "";
      // 新回合开始若仍有活跃后台，允许再次提醒一次
      st.lastSig = "";
    } else if (typeof type === "string" && (type.includes("compact") || type === "compaction/applied" || type === "compaction/end")) {
      const st = getState(key);
      st.compacted = true;
      st.lastSig = "";
    } else if (type === "assistant/message") {
      const msg = d.message ?? d;
      const parts = Array.isArray(msg?.content) ? msg.content : [];
      const txt = parts.filter((p) => p?.type === "text").map((p) => String(p.text ?? "")).join("");
      if (txt.trim().length > 0) {
        const st = getState(key);
        st.lastAssistantText = txt;
      }
    }
  });
  if (typeof ctx.effect === "function" && typeof offSession === "function") {
    ctx.effect(() => offSession, "bg-job-guard: session/event");
  }

  const offDisposed = ctx.on("agent/disposed", (payload) => {
    const key = sessionKey(payload?.agent?.session);
    if (key !== undefined) state.delete(key);
  });
  if (typeof ctx.effect === "function" && typeof offDisposed === "function") {
    ctx.effect(() => offDisposed, "bg-job-guard: agent/disposed");
  }

  // 1) 尾部缓存友好提醒（agent/pre-step）：不改 system prompt，仅在活跃集合变化或压缩后追加
  const offPreStep = ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (disposed || isOff(resolved)) return decision;
    try {
      if (!decision || decision.kind !== "enter" || payload?.signal?.aborted) return decision;
      const msgs = Array.isArray(decision.messages) ? decision.messages : [];
      const claimed = Array.isArray(payload?.messages) ? payload.messages : [];
      if (msgs.length === 0 && (payload?.step === 1 || claimed.length > 0)) return decision;
      const agent = payload?.agent;
      const sess = agent?.session;
      const key = sessionKey(sess);
      if (key === undefined || isSubagent(sess)) return decision;
      const active = activeJobsFor(ctx, agent);
      const st = getState(key);
      if (active.length === 0) {
        st.lastSig = "";
        st.compacted = false;
        return decision;
      }
      const sig = jobsSignature(active);
      if (!st.compacted && sig === st.lastSig) return decision;
      const text = renderActiveJobsReminder(active, st.compacted);
      st.lastSig = sig;
      st.compacted = false;
      const msg = await makeUserMessage(text, { kind: "bg-job-guard", form: "notice", summary: `${active.length} active background job(s)` });
      return { ...decision, messages: [...msgs, msg] };
    } catch (error) {
      return decision;
    }
  });
  if (typeof ctx.effect === "function" && typeof offPreStep === "function") {
    ctx.effect(() => offPreStep, "bg-job-guard: agent/pre-step");
  }

  // 2) 带熔断上限的 Stop 门禁（agent/turn-stopping）：防止带着遗忘的活后台进程直接交差
  const offStopping = ctx.on("agent/turn-stopping", async (payload) => {
    if (disposed || isOff(resolved) || resolved.maxRounds <= 0) return;
    const agent = payload?.agent;
    const sess = agent?.session;
    if (!agent || !sess || isSubagent(sess)) return;
    if (payload?.signal?.aborted === true) return;
    if (isSessionReadOnlyOrPlanning(ctx, agent)) return;
    const key = sessionKey(sess);
    if (key === undefined) return;
    const active = activeJobsFor(ctx, agent);
    if (active.length === 0) return;
    const st = getState(key);
    if (payload?.turn !== undefined && st.turn !== undefined && payload.turn !== st.turn) {
      st.turn = payload.turn;
      st.stopRounds = 0;
    }
    // 若模型已在最终答复中显式点名全部活跃 jobId（例如受控移交 dev server 给用户），视为有意移交、不误拦
    if (st.lastAssistantText && active.every((j) => mentionsJobId(st.lastAssistantText, j.id))) {
      return;
    }
    if (st.stopRounds >= resolved.maxRounds) return;
    st.stopRounds += 1;
    const listText = active.map((j) => `- ${j.id} (${j.status}): ${compactLabel(j.label)}`).join("\n");
    const text = [
      "[bg-job-guard] Active background job(s) are still running in this session:",
      listText,
      "Before ending this turn, either collect their output with job_output(wait: true), terminate unneeded jobs with job_kill (to prevent leaked processes/file locks on Windows), or explicitly mention the job id(s) in your reply if intentionally leaving a server running for the user.",
    ].join("\n");
    try {
      const msg = await makeUserMessage(text, { kind: "user" });
      agent.steer(msg);
      log(`turn ${String(st.turn ?? "?")} blocked (${active.length} active job(s)) → steered (${st.stopRounds}/${resolved.maxRounds})`);
    } catch (error) {
      log("steer failed: " + String((error && error.message) || error));
    }
  });
  if (typeof ctx.effect === "function" && typeof offStopping === "function") {
    ctx.effect(() => offStopping, "bg-job-guard: agent/turn-stopping");
  }
}

export default { name, inject, apply };
