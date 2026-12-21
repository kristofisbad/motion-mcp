// "Ask before applying" (Stage 1, owner-approved option 2B): the pending
// approval requests of the panel's own chat and the chat turn they belong to.
// The chat UI, the in-panel API agent and the loopback MCP HTTP server run in
// one panel process but in separate bundles (ui.js, agent/runner.cjs,
// bridge/embedded.cjs), each with its own copy of this module, so the state
// lives on globalThis under a registered symbol all copies share: one queue
// and one current turn per panel process.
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
  /** The chat turn that was open when the tool call started, or null. */
  turn: object | null;
}
interface ApprovalState {
  queue: ApprovalEntry[];
  listeners: Set<ApprovalListener>;
  nextId: number;
  /** The chat turn currently running, opened by runner.ts; null when idle. */
  turn: object | null;
}
const STATE_KEY = Symbol.for("motion-mcp.panel-approval");
function state(): ApprovalState {
  const holder = globalThis as unknown as Record<symbol, ApprovalState | undefined>;
  let found = holder[STATE_KEY];
  if (found === undefined) {
    found = { queue: [], listeners: new Set(), nextId: 1, turn: null };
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
 * aborted). Requests wait in order; only the head is shown. The request
 * belongs to the given chat turn (default: the one open now), so closing
 * that turn settles it as false.
 */
export function requestApproval(
  request: ApprovalRequest,
  signal: AbortSignal,
  turn: object | null = state().turn
): Promise<boolean> {
  const s = state();
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const entry: ApprovalEntry = {
      id: "ask-" + s.nextId++,
      request,
      resolve,
      onAbort: () => settle(s, entry, false),
      turn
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

/** The chat turn currently open, or null when no chat turn is running. */
export function currentApprovalTurn(): object | null {
  return state().turn;
}

/**
 * Opens a new chat turn and makes it current, settling anything still queued
 * from an older turn as false (a new chat never inherits an old Apply bar).
 * Returns an idempotent close function: closing the CURRENT turn clears it and
 * settles every request that belongs to it as false; closing an old turn never
 * touches a newer one. runner.ts opens the turn when a message is sent and
 * closes it when the turn ends in any way (result, error, cancel, dispose,
 * client exit), for both backends.
 */
export function openApprovalTurn(): () => void {
  const s = state();
  const turn = {};
  for (const entry of [...s.queue]) settle(s, entry, false);
  s.turn = turn;
  notify(s);
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    if (s.turn !== turn) return; // an old turn never touches a newer one
    s.turn = null;
    for (const entry of [...s.queue]) if (entry.turn === turn) settle(s, entry, false);
    notify(s);
  };
}

/**
 * The provider the panel's own backends hand to the MCP server: asking is on
 * exactly while the owner's switch is on, read from settings.json at each plan
 * so a change counts at once and never restarts the agent. begin() captures
 * the turn open when the tool call starts; the question is put up only while
 * that turn is still current, so a stopped or dead chat never leaves an Apply
 * bar behind, and a call from a chat that is not running declines at once.
 */
export const panelApproval: ApproveProvider = {
  begin: () => {
    if (!askBeforeApplying()) return null;
    const turn = state().turn;
    return (request, signal) => {
      if (turn === null || state().turn !== turn) return Promise.resolve(false);
      return requestApproval(request, signal, turn);
    };
  }
};
