// installed by herdr-pane-rename
// managed by the plugin; reinstalling overwrites this file.
// @ts-nocheck

import { spawn } from "node:child_process";

const RUN_PY = "/Users/gabe/herdr-pane-rename/run.py";

function claimPane(sessionId: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = spawn("python3", [RUN_PY, "hook", "omp"], { stdio: ["pipe", "pipe", "ignore"] });
    let stdout = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.on("error", () => resolve(undefined));
    child.on("close", () => {
      try {
        resolve(JSON.parse(stdout).hookSpecificOutput.additionalContext);
      } catch {
        resolve(undefined);
      }
    });
    child.stdin.end(JSON.stringify({ session_id: sessionId }));
  });
}

export default function (pi) {
  if (process.env.HERDR_ENV !== "1" || !process.env.HERDR_PANE_ID) return;
  pi.on("before_agent_start", async (event, ctx) => {
    const sessionId = ctx?.sessionManager?.getSessionId?.();
    if (!sessionId) return;
    const text = await claimPane(sessionId);
    if (!text) return;
    const base = Array.isArray(event?.systemPrompt) ? event.systemPrompt : [];
    return { systemPrompt: [...base, text] };
  });
}
