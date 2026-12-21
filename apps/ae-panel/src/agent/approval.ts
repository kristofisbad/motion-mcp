// "Ask before applying" (Stage 1, owner-approved option 2B): the pending
// approval requests of the panel's own chat. The chat UI, the in-panel API
// agent and the loopback MCP HTTP server run in one panel process but in
// separate bundles (ui.js, agent/runner.cjs, bridge/embedded.cjs), each with
// its own copy of this module, so the state lives on globalThis under a
// registered symbol all copies share: one queue per panel process.
import { askBeforeApplying } from "@motion-mcp/core";
import type { ApprovalRequest, ApproveProvider } from "../../../mcp-server/src/server";
export type { ApprovalRequest } from "../../../mcp-server/src/server";

/** Marks the panel's own chat sessions on the loopback MCP HTTP endpoint. */
export const PANEL_CHAT_HEADER = "X-Motion-MCP-Panel";
export const PANEL_CHAT_HEADER_VALUE = "chat";

export interface PendingApproval {
  id: string;
  request: ApprovalRequest;
}
export type ApprovalListener = (pending: PendingApproval | null) => void;

interface ApprovalEntry extends PendingApproval {
  resolve: (apply: boolean) => void;
  onAbort: () => void;
}
interface ApprovalState {
  queue: ApprovalEntry[];
  listeners: Set<ApprovalListener>;
  nextId: number;
}
const STATE_KEY = Symbol.for("motion-mcp.panel-approval");
function state(): ApprovalState {
  const holder = globalThis as unknown as Record<symbol, ApprovalState | undefined>;
  let found = holder[STATE_KEY];
  if (found === undefined) {
    found = { queue: [], listeners: new Set(), nextId: 1 };
    holder[STATE_KEY] = found;
  }
  return found;
}
function head(s: ApprovalState): PendingApproval | null {
  const entry = s.queue[0];
  return entry === undefined ? null : { id: entry.id, request: entry.request };
}
function notify(s: ApprovalState): void {
  const pending = head(s);
  for (const listener of s.listeners) listener(pending);
}

/**
 * Queues one approval request and resolves true (Apply) or false (Skip,
 * aborted). Requests wait in order; only the head is shown.
 */
export function requestApproval(request: ApprovalRequest, signal: AbortSignal): Promise<boolean> {
  const s = state();
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const entry: ApprovalEntry = {
      id: "ask-" + s.nextId++,
      request,
      resolve,
      onAbort: () => settle(s, entry, false)
    };
    signal.addEventListener("abort", entry.onAbort, { once: true });
    s.queue.push(entry);
    notify(s);
  });
}
function settle(s: ApprovalState, entry: ApprovalEntry, apply: boolean): void {
  const index = s.queue.indexOf(entry);
  if (index === -1) return; // already answered or aborted
  s.queue.splice(index, 1);
  entry.resolve(apply);
  notify(s);
}
/** Answers the request with this id; unknown or settled ids are ignored. */
export function answerApproval(id: string, apply: boolean): void {
  const s = state();
  const entry = s.queue.find((candidate) => candidate.id === id);
  if (entry !== undefined) settle(s, entry, apply);
}
/** Registers a listener, called at once with the current head and on every change. */
export function onApproval(listener: ApprovalListener): () => void {
  const s = state();
  s.listeners.add(listener);
  listener(head(s));
  return () => {
    s.listeners.delete(listener);
  };
}

/**
 * The provider the panel's own backends hand to the MCP server: asking is on
 * exactly while the owner's switch is on, read from settings.json at each plan
 * so a change counts at once and never restarts the agent.
 */
export const panelApproval: ApproveProvider = {
  enabled: () => askBeforeApplying(),
  ask: (request, signal) => requestApproval(request, signal)
};
