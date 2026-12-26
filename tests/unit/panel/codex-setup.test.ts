import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { MCP_HTTP_PORT } from "@motion-mcp/contracts";
import {
  listCodexModels,
  logoutCodex,
  readCodexAccount,
  startCodexLogin
} from "../../../apps/ae-panel/src/agent/codex-account";
import {
  CODEX_TOKEN_ENV,
  detectNativeCodex,
  isValidNativeCodexPath,
  prepareNativeCodexFiles,
  type CodexDetectFs,
  type CodexPrepFs
} from "../../../apps/ae-panel/src/agent/codex-detect";
import {
  buildPanelAgentConfig,
  codexConfigToml,
  panelAgentMessage
} from "../../../scripts/lib/codex-config.mjs";

function fakeDetectFs(files: string[], settings: Record<string, string> = {}): CodexDetectFs {
  const fileSet = new Set(files);
  return {
    isFile: (p) => fileSet.has(p),
    readFile: (p) => settings[p] ?? null
  };
}

const WIN_ENV = {
  USERPROFILE: "C:\\Users\\me",
  LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
  APPDATA: "C:\\Users\\me\\AppData\\Roaming"
};
const WIN_PROGRAMS = "C:\\Users\\me\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe";
const WIN_LOCALBIN = "C:\\Users\\me\\.local\\bin\\codex.exe";
const WIN_SETTINGS = "C:\\Users\\me\\AppData\\Roaming\\ae-motion-agent\\settings.json";

test("detectNativeCodex finds Windows installs in priority order and ignores .cmd/.bat", () => {
  // The OpenAI installer's own location wins over the older .local bin.
  assert.equal(
    detectNativeCodex({
      platform: "win32",
      env: WIN_ENV,
      home: "C:\\Users\\me",
      fs: fakeDetectFs([WIN_LOCALBIN, WIN_PROGRAMS])
    }),
    WIN_PROGRAMS
  );
  assert.equal(
    detectNativeCodex({
      platform: "win32",
      env: WIN_ENV,
      home: "C:\\Users\\me",
      fs: fakeDetectFs([WIN_LOCALBIN])
    }),
    WIN_LOCALBIN
  );
  assert.equal(
    detectNativeCodex({
      platform: "win32",
      env: WIN_ENV,
      home: "C:\\Users\\me",
      fs: fakeDetectFs([
        "C:\\Users\\me\\.local\\bin\\codex.cmd",
        "C:\\Users\\me\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.bat"
      ])
    }),
    null
  );
});

test("detectNativeCodex finds macOS installs in priority order and returns null on linux", () => {
  const env = { HOME: "/Users/me" };
  const localBin = "/Users/me/.local/bin/codex";
  const brewBin = "/opt/homebrew/bin/codex";
  const usrBin = "/usr/local/bin/codex";
  assert.equal(
    detectNativeCodex({
      platform: "darwin",
      env,
      home: "/Users/me",
      fs: fakeDetectFs([localBin, brewBin, usrBin])
    }),
    localBin
  );
  assert.equal(
    detectNativeCodex({
      platform: "darwin",
      env,
      home: "/Users/me",
      fs: fakeDetectFs([brewBin, usrBin])
    }),
    brewBin
  );
  assert.equal(
    detectNativeCodex({
      platform: "darwin",
      env,
      home: "/Users/me",
      fs: fakeDetectFs([usrBin])
    }),
    usrBin
  );
  assert.equal(
    detectNativeCodex({
      platform: "darwin",
      env,
      home: "/Users/me",
      fs: fakeDetectFs([])
    }),
    null
  );
  assert.equal(
    detectNativeCodex({
      platform: "linux",
      env: { HOME: "/home/me" },
      home: "/home/me",
      fs: fakeDetectFs(["/home/me/.local/bin/codex"])
    }),
    null
  );
});

test("settings.json codexPath overrides detection and rejects invalid paths", () => {
  const customWin = "D:\\Tools\\Codex\\Codex.EXE";
  assert.equal(
    detectNativeCodex({
      platform: "win32",
      env: WIN_ENV,
      home: "C:\\Users\\me",
      fs: fakeDetectFs([WIN_LOCALBIN, customWin], {
        [WIN_SETTINGS]: JSON.stringify({ codexPath: customWin })
      })
    }),
    customWin
  );
  // A BOM (Notepad, PowerShell 5) does not hide the override.
  assert.equal(
    detectNativeCodex({
      platform: "win32",
      env: WIN_ENV,
      home: "C:\\Users\\me",
      fs: fakeDetectFs([WIN_LOCALBIN, customWin], {
        [WIN_SETTINGS]: "\uFEFF" + JSON.stringify({ codexPath: customWin })
      })
    }),
    customWin
  );

  // Invalid overrides return null rather than falling back to the default binary.
  for (const bad of [
    "codex.exe",
    "C:\\Tools\\codex.cmd",
    "C:\\Tools\\codex.bat",
    "C:\\Windows\\System32\\cmd.exe",
    "C:\\Tools\\codex.exe\\",
    "C:\\Tools\\codex.exe\n",
    "\\\\server\\share\\codex.exe",
    "D:\\Missing\\codex.exe",
    123
  ]) {
    assert.equal(
      detectNativeCodex({
        platform: "win32",
        env: WIN_ENV,
        home: "C:\\Users\\me",
        fs: fakeDetectFs([WIN_LOCALBIN, "C:\\Tools\\codex.cmd"], {
          [WIN_SETTINGS]: JSON.stringify({ codexPath: bad })
        })
      }),
      null,
      `expected rejection for ${String(bad)}`
    );
  }

  // Empty string falls through to standard detection.
  assert.equal(
    detectNativeCodex({
      platform: "win32",
      env: WIN_ENV,
      home: "C:\\Users\\me",
      fs: fakeDetectFs([WIN_LOCALBIN], {
        [WIN_SETTINGS]: JSON.stringify({ codexPath: "" })
      })
    }),
    WIN_LOCALBIN
  );

  // macOS override validation.
  const macSettings = "/Users/me/Library/Application Support/ae-motion-agent/settings.json";
  assert.equal(
    detectNativeCodex({
      platform: "darwin",
      env: { HOME: "/Users/me" },
      home: "/Users/me",
      fs: fakeDetectFs(["/custom/bin/codex"], {
        [macSettings]: JSON.stringify({ codexPath: "/custom/bin/codex" })
      })
    }),
    "/custom/bin/codex"
  );
  assert.equal(isValidNativeCodexPath("/custom/bin/other", "darwin"), false);
  assert.equal(isValidNativeCodexPath("relative/codex", "darwin"), false);
  assert.equal(isValidNativeCodexPath("/custom/bin/codex/", "darwin"), false);
  assert.equal(isValidNativeCodexPath("C:\\Tools\\codex", "win32"), false);
  assert.equal(isValidNativeCodexPath("C:\\Tools\\Codex.EXE", "win32"), true);
});

test("codexConfigToml writes the full panel config for the loopback HTTP server", () => {
  assert.equal(CODEX_TOKEN_ENV, "MOTION_MCP_TOKEN");
  const toml = codexConfigToml({
    url: `http://127.0.0.1:${MCP_HTTP_PORT}/mcp`,
    tokenEnvVar: CODEX_TOKEN_ENV,
    headers: { "X-Motion-MCP-Panel": "chat" }
  });
  for (const line of [
    'forced_login_method = "chatgpt"',
    'approval_policy = "never"',
    'sandbox_mode = "read-only"',
    'web_search = "disabled"',
    "project_doc_max_bytes = 0",
    "check_for_update_on_startup = false",
    "include_permissions_instructions = false",
    "include_environment_context = false",
    "include_collaboration_mode_instructions = false",
    "include_apps_instructions = false",
    "mcp_optional_startup_grace_ms = 10000",
    "[agents]",
    "[analytics]",
    "[skills]",
    "include_instructions = false",
    "[skills.bundled]",
    "[tools.experimental_request_user_input]",
    "[features]",
    "[features.code_mode]",
    'direct_only_tool_namespaces = ["mcp__motion_mcp"]',
    "[mcp_servers.motion-mcp]",
    'default_tools_approval_mode = "approve"',
    "tool_timeout_sec = 7200",
    "tool_input_schema_max_bytes = 200000",
    `url = "http://127.0.0.1:${MCP_HTTP_PORT}/mcp"`,
    'bearer_token_env_var = "MOTION_MCP_TOKEN"',
    "[mcp_servers.motion-mcp.http_headers]",
    'X-Motion-MCP-Panel = "chat"'
  ]) {
    assert.ok(toml.includes(line + "\n"), `missing TOML line: ${line}`);
  }
  for (const feature of [
    "shell_tool",
    "unified_exec",
    "apps",
    "plugins",
    "browser_use",
    "browser_use_external",
    "computer_use",
    "in_app_browser",
    "image_generation",
    "multi_agent",
    "goals",
    "hooks",
    "code_mode_host",
    "memories",
    "skill_search",
    "tool_suggest",
    "view_image",
    "sleep_tool"
  ]) {
    assert.ok(toml.includes(`${feature} = false\n`), `feature not disabled: ${feature}`);
  }
  // The two reasons are recorded in the file itself.
  assert.ok(toml.includes("never see the motion-mcp tools"));
  assert.ok(toml.includes("shortens tool input schemas"));
  // Every line is a comment, a table header or a key = value pair, and the
  // connection keys sit inside the motion-mcp table before its sub-table.
  for (const line of toml.split("\n")) {
    if (line === "" || line.startsWith("#") || line.startsWith("[")) continue;
    assert.match(line, /^[A-Za-z0-9_.-]+ = /, `malformed TOML line: ${line}`);
  }
  const serverTable = toml.indexOf("[mcp_servers.motion-mcp]");
  const headersTable = toml.indexOf("[mcp_servers.motion-mcp.http_headers]");
  assert.ok(serverTable > toml.indexOf("[features.code_mode]"));
  assert.ok(toml.indexOf("url = ") > serverTable);
  assert.ok(headersTable > toml.indexOf("bearer_token_env_var"));
});

test("codexConfigToml writes the command form for the WSL installer", () => {
  const toml = codexConfigToml({
    command: "/usr/bin/node",
    args: ["/home/me/app/scripts/mcp-server.mjs"]
  });
  assert.ok(toml.includes('command = "/usr/bin/node"\n'));
  assert.ok(toml.includes('args = ["/home/me/app/scripts/mcp-server.mjs"]\n'));
  assert.equal(toml.includes("url = "), false);
  assert.equal(toml.includes("bearer_token_env_var"), false);
  assert.equal(toml.includes("http_headers"), false);
  // The same restrictions as the panel's own config.
  assert.ok(toml.includes('forced_login_method = "chatgpt"\n'));
  assert.ok(toml.includes('direct_only_tool_namespaces = ["mcp__motion_mcp"]\n'));
});

test("codexConfigToml escapes TOML strings and quotes odd keys", () => {
  const command = 'C:\\Program Files\\OpenAI\\"Codex"\\codex.exe';
  const args = [
    "line\nbreak",
    "tab\there",
    'quote"inside',
    "back\\slash",
    "ctrl\u0001char",
    "x\u007fchar"
  ];
  const toml = codexConfigToml({ command, args });
  const commandLine = toml.split("\n").find((l) => l.startsWith("command = "))!;
  const argsLine = toml.split("\n").find((l) => l.startsWith("args = "))!;
  // The escapes written here are a subset of JSON string escapes, so JSON.parse
  // decodes them back to the exact input.
  assert.equal(JSON.parse(commandLine.slice("command = ".length)), command);
  assert.deepEqual(JSON.parse(argsLine.slice("args = ".length)), args);
  // Control characters never appear literally, only as escapes.
  assert.equal(argsLine.includes("\u0001"), false);
  assert.equal(argsLine.includes("\u007f"), false);
  assert.ok(argsLine.includes(String.raw`\u0001`));
  assert.ok(argsLine.includes(String.raw`\u007f`));
  assert.ok(argsLine.includes(String.raw`\n`));
  assert.ok(argsLine.includes(String.raw`\t`));
  assert.ok(commandLine.includes(String.raw`\"`));
  // Header names that are not bare TOML keys are quoted.
  const headers = codexConfigToml({
    url: "http://127.0.0.1:1/mcp",
    tokenEnvVar: "T",
    headers: { "X-Odd Key": "v" }
  });
  assert.ok(headers.includes(String.raw`"X-Odd Key" = "v"` + "\n"));
});

test("codexConfigToml refuses incomplete server descriptions", () => {
  assert.throws(() => codexConfigToml(null as never), /needs an MCP server/);
  assert.throws(() => codexConfigToml({} as never), /needs a command/);
  assert.throws(() => codexConfigToml({ command: "x" } as never), /string array of args/);
  assert.throws(
    () => codexConfigToml({ command: "x", args: [1] } as never),
    /string array of args/
  );
  assert.throws(
    () => codexConfigToml({ url: "http://127.0.0.1:1/mcp", tokenEnvVar: "" }),
    /token environment variable/
  );
  assert.throws(
    () =>
      codexConfigToml({
        url: "http://127.0.0.1:1/mcp",
        tokenEnvVar: "T",
        headers: { "X-A": 1 }
      } as never),
    /header values must be strings/
  );
});

test("prepareNativeCodexFiles writes an atomic 0600 config.toml that holds no token", () => {
  const ops: {
    mkdirs: { path: string; mode?: number }[];
    writes: { path: string; data: string; mode?: number }[];
    chmods: { path: string; mode: number }[];
    renames: { from: string; to: string }[];
  } = { mkdirs: [], writes: [], chmods: [], renames: [] };
  const fakeFs: CodexPrepFs = {
    mkdirSync(path, options) {
      ops.mkdirs.push({ path, ...(options.mode !== undefined ? { mode: options.mode } : {}) });
    },
    writeFileSync(path, data, options) {
      ops.writes.push({
        path,
        data,
        ...(options?.mode !== undefined ? { mode: options.mode } : {})
      });
    },
    chmodSync(path, mode) {
      ops.chmods.push({ path, mode });
    },
    renameSync(oldPath, newPath) {
      ops.renames.push({ from: oldPath, to: newPath });
    }
  };
  const dir = "C:\\Users\\me\\AppData\\Roaming\\ae-motion-agent";
  const result = prepareNativeCodexFiles({ userDataDir: dir, fs: fakeFs });
  assert.equal(result.codexHome, dir + "\\codex");
  assert.equal(result.workdir, dir + "\\codex-workdir");
  const configFile = result.codexHome + "\\config.toml";

  assert.deepEqual(ops.mkdirs, [
    { path: dir, mode: 0o700 },
    { path: result.codexHome, mode: 0o700 },
    { path: result.workdir }
  ]);
  assert.equal(ops.writes.length, 1);
  const write = ops.writes[0]!;
  assert.equal(write.path, configFile + ".tmp");
  assert.equal(write.mode, 0o600);
  assert.equal(
    write.data,
    codexConfigToml({
      url: `http://127.0.0.1:${MCP_HTTP_PORT}/mcp`,
      tokenEnvVar: CODEX_TOKEN_ENV,
      headers: { "X-Motion-MCP-Panel": "chat" }
    })
  );
  assert.deepEqual(ops.renames, [{ from: configFile + ".tmp", to: configFile }]);
  assert.deepEqual(ops.chmods, [
    { path: configFile + ".tmp", mode: 0o600 },
    { path: configFile, mode: 0o600 }
  ]);

  // The token itself is never written: only the environment variable name.
  assert.ok(write.data.includes('bearer_token_env_var = "MOTION_MCP_TOKEN"'));
  assert.equal(/[a-f0-9]{64}/.test(write.data), false);
  assert.equal(write.data.includes("Authorization"), false);

  // A custom port reaches the URL.
  prepareNativeCodexFiles({ userDataDir: dir, port: 9999, fs: fakeFs });
  const lastWrite = ops.writes[ops.writes.length - 1]!;
  assert.ok(lastWrite.data.includes('url = "http://127.0.0.1:9999/mcp"'));
});

test("prepareNativeCodexFiles creates the private folders on a real filesystem", () => {
  const dir = mkdtempSync(join(tmpdir(), "codex-prep-"));
  try {
    const real = prepareNativeCodexFiles({ userDataDir: dir });
    assert.equal(real.codexHome, join(dir, "codex"));
    assert.equal(real.workdir, join(dir, "codex-workdir"));
    const config = readFileSync(join(real.codexHome, "config.toml"), "utf8");
    assert.ok(config.includes(`url = "http://127.0.0.1:${MCP_HTTP_PORT}/mcp"`));
    assert.ok(config.includes('bearer_token_env_var = "MOTION_MCP_TOKEN"'));
    if (process.platform !== "win32") {
      assert.equal(statSync(join(real.codexHome, "config.toml")).mode & 0o777, 0o600);
      assert.equal(statSync(real.codexHome).mode & 0o777, 0o700);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildPanelAgentConfig keeps Claude and Codex independent", () => {
  const workdir = "/home/me/.cache/ae-motion-agent/agent";
  assert.deepEqual(
    buildPanelAgentConfig({
      claude: "/home/me/.local/bin/claude",
      mcpConfig: workdir + "/mcp.json",
      codex: "/home/me/.local/bin/codex",
      codexHome: "/home/me/.config/ae-motion-agent/codex",
      workdir
    }),
    {
      workdir,
      claude: "/home/me/.local/bin/claude",
      mcpConfig: workdir + "/mcp.json",
      codex: "/home/me/.local/bin/codex",
      codexHome: "/home/me/.config/ae-motion-agent/codex"
    }
  );
  // Claude alone: no codex keys; Codex alone: no claude keys; workdir always.
  assert.deepEqual(
    buildPanelAgentConfig({
      claude: "/home/me/.local/bin/claude",
      mcpConfig: workdir + "/mcp.json",
      codex: null,
      codexHome: null,
      workdir
    }),
    { workdir, claude: "/home/me/.local/bin/claude", mcpConfig: workdir + "/mcp.json" }
  );
  assert.deepEqual(
    buildPanelAgentConfig({
      claude: null,
      mcpConfig: null,
      codex: "/home/me/.local/bin/codex",
      codexHome: "/home/me/.config/ae-motion-agent/codex",
      workdir
    }),
    {
      workdir,
      codex: "/home/me/.local/bin/codex",
      codexHome: "/home/me/.config/ae-motion-agent/codex"
    }
  );
  assert.equal(
    buildPanelAgentConfig({
      claude: null,
      mcpConfig: null,
      codex: null,
      codexHome: null,
      workdir
    }),
    null
  );
  assert.throws(
    () =>
      buildPanelAgentConfig({
        claude: "/home/me/.local/bin/claude",
        mcpConfig: null,
        codex: null,
        codexHome: null,
        workdir
      }),
    /mcpConfig/
  );
  assert.throws(
    () =>
      buildPanelAgentConfig({
        claude: null,
        mcpConfig: null,
        codex: "/home/me/.local/bin/codex",
        codexHome: null,
        workdir
      }),
    /codexHome/
  );
});

test("panelAgentMessage names what the installer found", () => {
  assert.match(panelAgentMessage(null), /Neither Claude Code nor Codex was found in WSL/);
  assert.match(panelAgentMessage(null), /API-key backend only/);
  assert.match(
    panelAgentMessage({
      workdir: "/w",
      claude: "/w/claude",
      mcpConfig: "/w/mcp.json",
      codex: "/w/codex",
      codexHome: "/w/codex-home"
    }),
    /Found Claude Code and Codex in WSL\./
  );
  assert.match(
    panelAgentMessage({ workdir: "/w", claude: "/w/claude", mcpConfig: "/w/mcp.json" }),
    /Found Claude Code in WSL; Codex was not found\./
  );
  assert.match(
    panelAgentMessage({ workdir: "/w", codex: "/w/codex", codexHome: "/w/codex-home" }),
    /Found Codex in WSL; Claude Code was not found\./
  );
});

interface RecordedRequest {
  id: number;
  method: string;
  params: unknown;
}

class FakeCodexChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;
  kill(): boolean {
    if (this.killed) return false;
    this.killed = true;
    setImmediate(() => this.emit("close", null));
    return true;
  }
}

/** A fake `codex app-server`: reads JSON-RPC lines from stdin, answers on stdout. */
class FakeCodexServer {
  readonly child = new FakeCodexChild();
  readonly requests: RecordedRequest[] = [];
  private buffer = "";
  constructor(
    private readonly handler: (request: RecordedRequest, server: FakeCodexServer) => void
  ) {
    this.child.stdin.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString("utf8");
      for (;;) {
        const newline = this.buffer.indexOf("\n");
        if (newline < 0) break;
        const line = this.buffer.slice(0, newline).trim();
        this.buffer = this.buffer.slice(newline + 1);
        if (line === "") continue;
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof message !== "object" || message === null) continue;
        const envelope = message as { id?: unknown; method?: unknown; params?: unknown };
        if (typeof envelope.id !== "number" || typeof envelope.method !== "string") continue;
        const request: RecordedRequest = {
          id: envelope.id,
          method: envelope.method,
          params: envelope.params
        };
        this.requests.push(request);
        this.handler(request, this);
      }
    });
  }
  respond(id: number, result: unknown): void {
    this.child.stdout.write(JSON.stringify({ id, result }) + "\n");
  }
  respondError(id: number, message: string): void {
    this.child.stdout.write(JSON.stringify({ id, error: { code: -32000, message } }) + "\n");
  }
  notify(method: string, params: Record<string, unknown>): void {
    this.child.stdout.write(JSON.stringify({ method, params }) + "\n");
  }
  readonly spawnServer = (): ChildProcessWithoutNullStreams =>
    this.child as unknown as ChildProcessWithoutNullStreams;
  methods(): string[] {
    return this.requests.map((request) => request.method);
  }
}

async function waitFor(condition: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Timed out waiting for " + what);
}

function fakeModel(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    model: id,
    displayName: "Model " + id,
    hidden: false,
    supportedReasoningEfforts: [
      { reasoningEffort: "low", description: "" },
      { reasoningEffort: "medium", description: "" },
      { reasoningEffort: "high", description: "" }
    ],
    defaultReasoningEffort: "medium",
    isDefault: false,
    ...over
  };
}

test("readCodexAccount reports the plan, never the email, and ends the server", async () => {
  const server = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "account/read") {
      return s.respond(req.id, {
        account: { type: "chatgpt", email: "me@example.com", planType: "plus" },
        requiresOpenaiAuth: false
      });
    }
    s.respondError(req.id, "unexpected method");
  });
  const result = await readCodexAccount(server.spawnServer, "test");
  assert.deepEqual(result, { signedIn: true, plan: "plus" });
  assert.equal(JSON.stringify(result).includes("example.com"), false);
  assert.deepEqual(server.requests.find((r) => r.method === "account/read")?.params, {
    refreshToken: true
  });
  assert.equal(server.child.killed, true);
});

test("readCodexAccount treats a missing or invalid sign-in as signed out, not an error", async () => {
  const signedOut = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "account/read") {
      return s.respond(req.id, { account: null, requiresOpenaiAuth: true });
    }
    s.respondError(req.id, "unexpected method");
  });
  assert.deepEqual(await readCodexAccount(signedOut.spawnServer, "test"), {
    signedIn: false,
    plan: null
  });

  const expired = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "account/read") {
      return s.respondError(req.id, "Your credentials have expired; please sign in again.");
    }
    s.respondError(req.id, "unexpected method");
  });
  assert.deepEqual(await readCodexAccount(expired.spawnServer, "test"), {
    signedIn: false,
    plan: null
  });

  // An API-key account is signed in but has no ChatGPT plan name.
  const apiKey = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "account/read") {
      return s.respond(req.id, { account: { type: "apiKey" }, requiresOpenaiAuth: false });
    }
    s.respondError(req.id, "unexpected method");
  });
  assert.deepEqual(await readCodexAccount(apiKey.spawnServer, "test"), {
    signedIn: true,
    plan: null
  });
});

test("readCodexAccount returns a short error for transport failures and timeouts", async () => {
  const broken = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "account/read") return s.respondError(req.id, "internal storage failure");
    s.respondError(req.id, "unexpected method");
  });
  assert.deepEqual(await readCodexAccount(broken.spawnServer, "test"), {
    signedIn: false,
    plan: null,
    error: "internal storage failure"
  });

  assert.deepEqual(
    await readCodexAccount(() => {
      throw new Error("spawn codex ENOENT");
    }, "test"),
    { signedIn: false, plan: null, error: "spawn codex ENOENT" }
  );

  const silent = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
  });
  assert.deepEqual(await readCodexAccount(silent.spawnServer, "test", { timeoutMs: 30 }), {
    signedIn: false,
    plan: null,
    error: "Codex did not answer in time."
  });
  assert.equal(silent.child.killed, true);
});

test("listCodexModels follows cursors, drops hidden models and filters efforts", async () => {
  const server = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "model/list") {
      const params = req.params as { cursor?: string };
      if (params.cursor === undefined) {
        return s.respond(req.id, {
          data: [fakeModel("hidden-one", { hidden: true }), fakeModel("a")],
          nextCursor: "page-2"
        });
      }
      if (params.cursor === "page-2") {
        return s.respond(req.id, {
          data: [
            fakeModel("b", {
              supportedReasoningEfforts: [
                { reasoningEffort: "none" },
                { reasoningEffort: "low" },
                { reasoningEffort: "max" },
                { reasoningEffort: "low" },
                { reasoningEffort: "ultra" }
              ],
              defaultReasoningEffort: "none",
              isDefault: true
            }),
            fakeModel("c", { displayName: "" })
          ],
          nextCursor: null
        });
      }
      return s.respondError(req.id, "bad cursor");
    }
    s.respondError(req.id, "unexpected method");
  });
  const result = await listCodexModels(server.spawnServer, "test");
  assert.equal(result.error, undefined);
  assert.deepEqual(result.models, [
    {
      id: "a",
      name: "Model a",
      efforts: ["low", "medium", "high"],
      defaultEffort: "medium",
      isDefault: false
    },
    { id: "b", name: "Model b", efforts: ["low", "max"], defaultEffort: null, isDefault: true },
    {
      id: "c",
      name: "c",
      efforts: ["low", "medium", "high"],
      defaultEffort: "medium",
      isDefault: false
    }
  ]);
  const pages = server.requests.filter((r) => r.method === "model/list");
  assert.deepEqual(
    pages.map((r) => (r.params as { cursor?: string }).cursor),
    [undefined, "page-2"]
  );
});

test("listCodexModels caps at 50 models and stops on a repeating cursor", async () => {
  let page = 0;
  const many = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "model/list") {
      page += 1;
      return s.respond(req.id, {
        data: Array.from({ length: 40 }, (_, i) => fakeModel(`m${page}-${i}`)),
        nextCursor: "c" + page
      });
    }
    s.respondError(req.id, "unexpected method");
  });
  const result = await listCodexModels(many.spawnServer, "test");
  assert.equal(result.models.length, 50);
  assert.equal(many.requests.filter((r) => r.method === "model/list").length, 2);

  const looping = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "model/list") {
      return s.respond(req.id, { data: [fakeModel("a")], nextCursor: "same" });
    }
    s.respondError(req.id, "unexpected method");
  });
  await listCodexModels(looping.spawnServer, "test");
  assert.equal(looping.requests.filter((r) => r.method === "model/list").length, 2);
});

test("listCodexModels returns a short error instead of throwing", async () => {
  const broken = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "model/list") return s.respondError(req.id, "model backend unavailable");
    s.respondError(req.id, "unexpected method");
  });
  assert.deepEqual(await listCodexModels(broken.spawnServer, "test"), {
    models: [],
    error: "model backend unavailable"
  });

  // A malformed page ends pagination quietly with what was collected.
  const malformed = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "model/list") {
      return s.respond(req.id, { data: "not-an-array", nextCursor: null });
    }
    s.respondError(req.id, "unexpected method");
  });
  assert.deepEqual(await listCodexModels(malformed.spawnServer, "test"), { models: [] });
});

function loginServer(authUrl: string, loginId = "login-1"): FakeCodexServer {
  return new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "account/login/start") {
      return s.respond(req.id, { type: "chatgpt", loginId, authUrl });
    }
    if (req.method === "account/login/cancel") return s.respond(req.id, {});
    s.respondError(req.id, "unexpected method");
  });
}

test("startCodexLogin opens the OpenAI https URL and completes on the matching notification", async () => {
  const server = loginServer("https://auth.openai.com/oauth/authorize?client_id=abc");
  const opened: string[] = [];
  const login = startCodexLogin(server.spawnServer, "test", (url) => {
    opened.push(url);
    setImmediate(() =>
      server.notify("account/login/completed", { loginId: "login-1", success: true, error: null })
    );
  });
  assert.deepEqual(await login.done, { ok: true });
  assert.deepEqual(opened, ["https://auth.openai.com/oauth/authorize?client_id=abc"]);
  assert.deepEqual(server.requests.find((r) => r.method === "account/login/start")?.params, {
    type: "chatgpt"
  });
  assert.equal(server.child.killed, true);
});

test("startCodexLogin refuses any auth URL that is not https on auth.openai.com", async () => {
  for (const badUrl of [
    "http://auth.openai.com/oauth/authorize",
    "https://evil.example.com/login",
    "https://auth.openai.com.evil.example.com/login",
    "not a url"
  ]) {
    const server = loginServer(badUrl);
    const opened: string[] = [];
    const login = startCodexLogin(server.spawnServer, "test", (url) => {
      opened.push(url);
    });
    assert.deepEqual(await login.done, {
      ok: false,
      error: "Codex gave an unexpected sign-in address."
    });
    assert.deepEqual(opened, [], `openUrl must not be called for ${badUrl}`);
    await waitFor(
      () => server.methods().includes("account/login/cancel"),
      "login cancel for " + badUrl
    );
    assert.deepEqual(server.requests.find((r) => r.method === "account/login/cancel")?.params, {
      loginId: "login-1"
    });
  }
});

test("startCodexLogin reports a failed sign-in and ignores other login ids", async () => {
  const failed = loginServer("https://auth.openai.com/oauth/authorize");
  const failedLogin = startCodexLogin(failed.spawnServer, "test", () => {
    setImmediate(() =>
      failed.notify("account/login/completed", {
        loginId: "login-1",
        success: false,
        error: "User denied the request"
      })
    );
  });
  assert.deepEqual(await failedLogin.done, { ok: false, error: "User denied the request" });

  const other = loginServer("https://auth.openai.com/oauth/authorize");
  const otherLogin = startCodexLogin(other.spawnServer, "test", () => {
    setImmediate(() =>
      other.notify("account/login/completed", {
        loginId: "someone-else",
        success: false,
        error: "wrong login"
      })
    );
    setTimeout(() => {
      other.notify("account/login/completed", { loginId: "login-1", success: true, error: null });
    }, 20);
  });
  assert.deepEqual(await otherLogin.done, { ok: true });
});

test("startCodexLogin cancel sends account/login/cancel and settles without an error", async () => {
  const server = loginServer("https://auth.openai.com/oauth/authorize");
  let opened = false;
  const login = startCodexLogin(server.spawnServer, "test", () => {
    opened = true;
  });
  await waitFor(() => opened, "openUrl");
  login.cancel();
  assert.deepEqual(await login.done, { ok: false });
  await waitFor(() => server.methods().includes("account/login/cancel"), "cancel request");
  assert.deepEqual(server.requests.find((r) => r.method === "account/login/cancel")?.params, {
    loginId: "login-1"
  });
  // A second cancel is a no-op.
  login.cancel();
  assert.equal(server.requests.filter((r) => r.method === "account/login/cancel").length, 1);
  assert.equal(server.child.killed, true);
});

test("startCodexLogin times out, cancels and ends the server", async () => {
  const server = loginServer("https://auth.openai.com/oauth/authorize");
  const login = startCodexLogin(server.spawnServer, "test", () => undefined, { timeoutMs: 30 });
  assert.deepEqual(await login.done, { ok: false, error: "Sign-in took too long. Try again." });
  await waitFor(() => server.methods().includes("account/login/cancel"), "cancel on timeout");
  assert.equal(server.child.killed, true);

  // The timeout also covers a server that never answers initialize.
  const silent = new FakeCodexServer(() => undefined);
  const silentLogin = startCodexLogin(silent.spawnServer, "test", () => undefined, {
    timeoutMs: 30
  });
  assert.deepEqual(await silentLogin.done, {
    ok: false,
    error: "Sign-in took too long. Try again."
  });
  assert.equal(silent.child.killed, true);
});

test("startCodexLogin surfaces request failures, openUrl errors and server exit", async () => {
  const refused = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "account/login/start") return s.respondError(req.id, "login is disabled");
    s.respondError(req.id, "unexpected method");
  });
  const refusedLogin = startCodexLogin(refused.spawnServer, "test", () => undefined);
  assert.deepEqual(await refusedLogin.done, { ok: false, error: "login is disabled" });

  const noBrowser = loginServer("https://auth.openai.com/oauth/authorize");
  const noBrowserLogin = startCodexLogin(noBrowser.spawnServer, "test", () => {
    throw new Error("no browser available");
  });
  assert.deepEqual(await noBrowserLogin.done, { ok: false, error: "no browser available" });

  const exiting = loginServer("https://auth.openai.com/oauth/authorize");
  let opened = false;
  const exitingLogin = startCodexLogin(exiting.spawnServer, "test", () => {
    opened = true;
  });
  await waitFor(() => opened, "openUrl");
  exiting.child.emit("close", null);
  assert.deepEqual(await exitingLogin.done, { ok: false, error: "Codex stopped." });
});

test("logoutCodex signs out, reports errors and ends the server", async () => {
  const server = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "account/logout") return s.respond(req.id, {});
    s.respondError(req.id, "unexpected method");
  });
  assert.deepEqual(await logoutCodex(server.spawnServer, "test"), { ok: true });
  const logout = server.requests.find((r) => r.method === "account/logout");
  assert.ok(logout);
  assert.equal(logout.params, undefined);
  assert.equal(server.child.killed, true);

  const broken = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
    if (req.method === "account/logout") return s.respondError(req.id, "logout failed");
    s.respondError(req.id, "unexpected method");
  });
  assert.deepEqual(await logoutCodex(broken.spawnServer, "test"), {
    ok: false,
    error: "logout failed"
  });

  const silent = new FakeCodexServer((req, s) => {
    if (req.method === "initialize") return s.respond(req.id, {});
  });
  assert.deepEqual(await logoutCodex(silent.spawnServer, "test", { timeoutMs: 30 }), {
    ok: false,
    error: "Codex did not answer in time."
  });
  assert.equal(silent.child.killed, true);
});
