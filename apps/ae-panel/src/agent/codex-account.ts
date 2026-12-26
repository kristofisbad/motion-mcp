// The Codex account page (Stage 2): sign-in state, model list, ChatGPT login
// and logout, each against a short-lived `codex app-server` started through
// the given spawnServer and ended when the call is done. Every function
// returns plain data with a short readable `error` instead of throwing, and
// none of them ever reads, returns or logs a token or the account email.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { codexRpc, type CodexRpc } from "./codex-rpc";

const DEFAULT_TIMEOUT_MS = 20_000;
const LOGIN_TIMEOUT_MS = 10 * 60_000;
const MAX_ERROR_CHARS = 160;
const MAX_MODELS = 50;
// A server that keeps handing out fresh cursors must not paginate forever.
const MAX_MODEL_PAGES = 25;
// The effort levels the panel offers; anything else is dropped.
const KEPT_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

export interface CodexAccount {
  signedIn: boolean;
  plan: string | null;
  error?: string;
}

export interface CodexModelInfo {
  id: string;
  name: string;
  efforts: string[];
  defaultEffort: string | null;
  isDefault: boolean;
}

export interface CodexModelList {
  models: CodexModelInfo[];
  error?: string;
}

export interface CodexLoginResult {
  ok: boolean;
  error?: string;
}

export interface CodexLogin {
  done: Promise<CodexLoginResult>;
  cancel: () => void;
}

export interface CodexAccountOptions {
  /** Test hook; defaults to 20 s, or 10 min for the login wait. */
  timeoutMs?: number;
}

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const flat = message.replace(/\s+/g, " ").trim();
  return flat.length > MAX_ERROR_CHARS ? flat.slice(0, MAX_ERROR_CHARS) : flat;
}

// An invalid or expired sign-in is not something retrying fixes: the account
// page shows the sign-in button instead of an error.
const AUTH_FAILURE = /auth|token|credential|sign.?in|log.?in|unauthori|forbidden|401|403|expired/i;

function isAuthFailure(error: unknown): boolean {
  return error instanceof Error && AUTH_FAILURE.test(error.message);
}

/** Runs one call against a freshly spawned app-server, with a timeout and cleanup. */
async function withCodexServer<T>(
  spawnServer: () => ChildProcessWithoutNullStreams,
  version: string,
  timeoutMs: number,
  run: (rpc: CodexRpc) => Promise<T>,
  onError: (error: unknown) => T,
  onTimeout: () => T
): Promise<T> {
  let child: ChildProcessWithoutNullStreams | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    child = spawnServer();
    const rpc = codexRpc(child);
    const work = (async () => {
      await rpc.initialize(version);
      return run(rpc);
    })();
    const expired = new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(onTimeout()), timeoutMs);
    });
    return await Promise.race([work, expired]);
  } catch (error) {
    return onError(error);
  } finally {
    if (timer !== null) clearTimeout(timer);
    child?.kill();
  }
}

function parseAccount(result: Record<string, unknown>): CodexAccount {
  const account = result.account;
  if (typeof account !== "object" || account === null) return { signedIn: false, plan: null };
  if ((account as { type?: unknown }).type === "chatgpt") {
    // The email is deliberately never read out of the response.
    const planType = (account as { planType?: unknown }).planType;
    return { signedIn: true, plan: typeof planType === "string" ? planType : null };
  }
  return { signedIn: true, plan: null };
}

/** The sign-in state and plan name; an invalid or expired sign-in is simply signed out. */
export async function readCodexAccount(
  spawnServer: () => ChildProcessWithoutNullStreams,
  version: string,
  options: CodexAccountOptions = {}
): Promise<CodexAccount> {
  return withCodexServer<CodexAccount>(
    spawnServer,
    version,
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    async (rpc) => parseAccount(await rpc.request("account/read", { refreshToken: true })),
    (error) =>
      isAuthFailure(error)
        ? { signedIn: false, plan: null }
        : { signedIn: false, plan: null, error: shortError(error) },
    () => ({ signedIn: false, plan: null, error: "Codex did not answer in time." })
  );
}

function parseModel(raw: unknown): CodexModelInfo | null {
  if (typeof raw !== "object" || raw === null) return null;
  const model = raw as Record<string, unknown>;
  if (model.hidden === true) return null;
  const id = typeof model.id === "string" && model.id !== "" ? model.id : null;
  if (id === null) return null;
  const name =
    typeof model.displayName === "string" && model.displayName !== "" ? model.displayName : id;
  const efforts: string[] = [];
  const rawEfforts = model.supportedReasoningEfforts;
  if (Array.isArray(rawEfforts)) {
    for (const entry of rawEfforts) {
      const effort =
        typeof entry === "object" && entry !== null
          ? (entry as { reasoningEffort?: unknown }).reasoningEffort
          : undefined;
      if (typeof effort === "string" && KEPT_EFFORTS.has(effort) && !efforts.includes(effort)) {
        efforts.push(effort);
      }
    }
  }
  const rawDefault = model.defaultReasoningEffort;
  const defaultEffort =
    typeof rawDefault === "string" && KEPT_EFFORTS.has(rawDefault) ? rawDefault : null;
  return { id, name, efforts, defaultEffort, isDefault: model.isDefault === true };
}

/** The models Codex offers, following cursors, without hidden ones, capped at 50. */
export async function listCodexModels(
  spawnServer: () => ChildProcessWithoutNullStreams,
  version: string,
  options: CodexAccountOptions = {}
): Promise<CodexModelList> {
  return withCodexServer<CodexModelList>(
    spawnServer,
    version,
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    async (rpc) => {
      const models: CodexModelInfo[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_MODEL_PAGES && models.length < MAX_MODELS; page++) {
        const result = await rpc.request("model/list", cursor === null ? {} : { cursor });
        const data = result.data;
        if (!Array.isArray(data)) break;
        for (const raw of data) {
          const model = parseModel(raw);
          if (model !== null) {
            models.push(model);
            if (models.length >= MAX_MODELS) break;
          }
        }
        const next = result.nextCursor;
        if (typeof next !== "string" || next === "" || next === cursor) break;
        cursor = next;
      }
      return { models };
    },
    (error) => ({ models: [], error: shortError(error) }),
    () => ({ models: [], error: "Codex did not answer in time." })
  );
}

/** Only OpenAI's own https sign-in page may be opened, never an arbitrary URL. */
function isAllowedAuthUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "https:" && url.hostname === "auth.openai.com";
}

/**
 * Starts a ChatGPT sign-in: opens the auth URL (only when it is https on
 * auth.openai.com) and waits for the matching account/login/completed
 * notification. cancel() sends account/login/cancel and settles done without
 * an error, because a deliberate cancel is not a failure.
 */
export function startCodexLogin(
  spawnServer: () => ChildProcessWithoutNullStreams,
  version: string,
  openUrl: (url: string) => void | Promise<void>,
  options: CodexAccountOptions = {}
): CodexLogin {
  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawnServer();
  } catch (error) {
    return {
      done: Promise.resolve({ ok: false, error: shortError(error) }),
      cancel: () => undefined
    };
  }
  const rpc = codexRpc(child);
  let settled = false;
  let loginId: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resolveDone: (result: CodexLoginResult) => void = () => undefined;
  const done = new Promise<CodexLoginResult>((resolve) => {
    resolveDone = resolve;
  });
  const settle = (result: CodexLoginResult): void => {
    if (settled) return;
    settled = true;
    if (timer !== null) clearTimeout(timer);
    resolveDone(result);
    child.kill();
  };
  const cancelRemote = (): void => {
    if (loginId === null) return;
    // Best effort: the server may already be gone.
    rpc.request("account/login/cancel", { loginId }).catch(() => undefined);
  };
  // The timeout covers the whole flow, including initialize and login/start.
  timer = setTimeout(() => {
    cancelRemote();
    settle({ ok: false, error: "Sign-in took too long. Try again." });
  }, options.timeoutMs ?? LOGIN_TIMEOUT_MS);
  child.on("close", () => settle({ ok: false, error: "Codex stopped." }));
  child.on("error", () => settle({ ok: false, error: "Codex stopped." }));
  rpc.onNotification((event) => {
    if (event.method !== "account/login/completed" || loginId === null) return;
    if (event.params.loginId !== loginId) return;
    if (event.params.success === true) {
      settle({ ok: true });
      return;
    }
    const reason = event.params.error;
    settle({
      ok: false,
      error: typeof reason === "string" && reason !== "" ? shortError(reason) : "Sign-in failed."
    });
  });
  void (async () => {
    try {
      await rpc.initialize(version);
      const start = await rpc.request("account/login/start", { type: "chatgpt" });
      const id = start.loginId;
      const authUrl = start.authUrl;
      if (
        start.type !== "chatgpt" ||
        typeof id !== "string" ||
        id === "" ||
        typeof authUrl !== "string" ||
        authUrl === ""
      ) {
        settle({ ok: false, error: "Codex did not start a ChatGPT sign-in." });
        return;
      }
      loginId = id;
      if (!isAllowedAuthUrl(authUrl)) {
        cancelRemote();
        settle({ ok: false, error: "Codex gave an unexpected sign-in address." });
        return;
      }
      await openUrl(authUrl);
    } catch (error) {
      cancelRemote();
      settle({ ok: false, error: shortError(error) });
    }
  })();
  return {
    done,
    cancel: () => {
      if (settled) return;
      cancelRemote();
      settle({ ok: false });
    }
  };
}

/** Signs the panel's Codex out of ChatGPT. */
export async function logoutCodex(
  spawnServer: () => ChildProcessWithoutNullStreams,
  version: string,
  options: CodexAccountOptions = {}
): Promise<CodexLoginResult> {
  return withCodexServer<CodexLoginResult>(
    spawnServer,
    version,
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    async (rpc) => {
      await rpc.request("account/logout");
      return { ok: true };
    },
    (error) => ({ ok: false, error: shortError(error) }),
    () => ({ ok: false, error: "Codex did not answer in time." })
  );
}
