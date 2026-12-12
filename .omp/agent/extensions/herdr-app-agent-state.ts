// Reports the omp state to herdr-core as OSC 7501 records.
// The Herdr desktop app shows omp as an agent from these records.
// `herdr-omp-agent-state.ts` reports the same states to Herdr TUI over its socket.

type Report = {
  state: "idle" | "working" | "blocked" | "error";
  kind?: "permission" | "question";
  msg?: string;
};

// herdr-core puts the terminal address in `HC_TERMINAL_ID`.
// omp sets `OMPCODE=1` in each shell it starts. An omp in such a shell is not the root agent of its terminal.
const enabled = !!process.env.HC_TERMINAL_ID && process.env.OMPCODE !== "1";

const IDLE_DEBOUNCE_MS = 250;
const RETRY_GRACE_MS = 2500;
const MSG_MAX = 2048;
const CLEAR = "\x1b]7501;state=clear\x1b\\";
const RETRYABLE =
  /overloaded|provider.?returned.?error|rate.?limit|too many requests|429|500|502|503|504|service.?unavailable|server.?error|internal.?error|network.?error|connection.?error|connection.?refused|connection.?lost|websocket.?closed|websocket.?error|other side closed|fetch failed|upstream.?connect|reset before headers|socket hang up|ended without|http2 request did not get a response|timed? out|timeout|terminated|retry delay/i;

// The record encodes `msg` as base64, so a colon in the text does not end the field.
function record({ state, kind, msg }: Report): string {
  const fields = [`state=${state}`, "app=omp"];
  if (kind) fields.push(`kind=${kind}`);
  if (msg) {
    const text = msg.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, MSG_MAX);
    fields.push(`msg=${Buffer.from(text).toString("base64")}`);
  }
  return `\x1b]7501;${fields.join(":")}\x1b\\`;
}

// retryableError is the error text of a turn that omp retries, else undefined.
function retryableError(event: any): string | undefined {
  const messages: any[] = Array.isArray(event?.messages) ? event.messages : [];
  const assistant = messages.findLast((m) => m?.role === "assistant");
  if (assistant?.stopReason !== "error") return undefined;
  const text = String(assistant.errorMessage ?? "");
  return RETRYABLE.test(text) ? text || "retryable provider error" : undefined;
}

function question(args: any): string {
  const first = (Array.isArray(args?.questions) ? args.questions : []).find(
    (q: any) => typeof q?.question === "string",
  );
  return first?.question ?? "waiting for user input";
}

export default function (pi: any) {
  if (!enabled) return;

  // Only the session with a UI reports. Subagents run without one.
  let root = false;
  let active = false;
  let retrying = false;
  let failure: string | undefined;
  let blocks: Report[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = "";

  const isRoot = (ctx: any) => (root ||= ctx?.hasUI === true);

  function current(): Report {
    if (blocks.length > 0) return blocks[blocks.length - 1];
    if (failure !== undefined) return { state: "error", msg: failure };
    return { state: active || retrying ? "working" : "idle" };
  }

  function publish() {
    const next = record(current());
    if (next === last) return;
    last = next;
    process.stdout.write(next);
  }

  function later(ms: number, fn: () => void) {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
    timer.unref?.();
  }

  function settle() {
    clearTimeout(timer);
    retrying = false;
    failure = undefined;
  }

  function block(ctx: any, report: Report) {
    if (!isRoot(ctx)) return;
    clearTimeout(timer);
    blocks.push(report);
    publish();
  }

  function unblock(ctx: any) {
    if (!isRoot(ctx)) return;
    blocks.pop();
    publish();
  }

  pi.on("session_start", (_event: any, ctx: any) => {
    if (!isRoot(ctx)) return;
    // A reload replaces this extension during a turn without a new `agent_start`.
    active = ctx?.isIdle?.() === false;
    publish();
  });

  pi.on("session_switch", (_event: any, ctx: any) => {
    if (!isRoot(ctx)) return;
    settle();
    active = false;
    blocks = [];
    publish();
  });

  pi.on("agent_start", (_event: any, ctx: any) => {
    if (!isRoot(ctx)) return;
    settle();
    active = true;
    publish();
  });

  pi.on("agent_end", (event: any) => {
    // omp can send a duplicate `agent_end` during a retry. It must not cancel the retry hold.
    if (!root || !active || event?.willContinue === true) return;
    active = false;
    const error = retryableError(event);
    if (error === undefined) {
      later(IDLE_DEBOUNCE_MS, publish);
      return;
    }
    // If omp does not retry within the grace period, the turn failed.
    retrying = true;
    later(RETRY_GRACE_MS, () => {
      retrying = false;
      failure = error;
      publish();
    });
  });

  pi.on("tool_approval_requested", (event: any, ctx: any) =>
    block(ctx, {
      state: "blocked",
      kind: "permission",
      msg: event?.reason || `${event?.toolName || "Tool"} approval`,
    }),
  );

  pi.on("tool_approval_resolved", (_event: any, ctx: any) => unblock(ctx));

  pi.on("tool_execution_start", (event: any, ctx: any) => {
    if (event?.toolName === "ask") block(ctx, { state: "blocked", kind: "question", msg: question(event.args) });
  });

  pi.on("tool_execution_end", (event: any, ctx: any) => {
    if (event?.toolName === "ask") unblock(ctx);
  });

  pi.on("session_shutdown", () => {
    if (!root) return;
    clearTimeout(timer);
    process.stdout.write(CLEAR);
  });
}
