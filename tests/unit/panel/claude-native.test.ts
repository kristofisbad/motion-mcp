import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { MCP_HTTP_PORT } from "@motion-mcp/contracts";
import { wslExe, readClaudePathSetting } from "@motion-mcp/core";
import {
  CLAUDE_MD_EXCLUDES,
  buildNativeMcpConfig,
  detectNativeClaude,
  isValidNativeClaudePath,
  prepareNativeClaudeFiles,
  type DetectFs,
  type NativePrepFs
} from "../../../apps/ae-panel/src/agent/claude-detect";
import {
  PANEL_PROMPT,
  TOOL_PREFIX,
  claudeArgs,
  createAgent,
  hasSubscriptionBackend,
  nativeClaudeArgs,
  readAgentConfig,
  subscriptionMode,
  type AgentConfig,
  type ApiSpawn,
  type Spawn
} from "../../../apps/ae-panel/src/agent/runner";

const FAKE_TOKEN = "FAKE_PAIRING_TOKEN_0123456789abcdef0123456789abcdef";

class FakeChild extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  kill() {
    this.killed = true;
    setImmediate(() => this.emit("close", null));
    return true;
  }
}

function fakeDetectFs(files: string[], settings: Record<string, string> = {}): DetectFs {
  const fileSet = new Set(files);
  return {
    isFile: (p) => fileSet.has(p),
    readFile: (p) => settings[p] ?? null
  };
}

test("detectNativeClaude finds Windows native installs in priority order and ignores .cmd/.bat", () => {
  const env = {
    USERPROFILE: "C:\\Users\\alice",
    LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local",
    APPDATA: "C:\\Users\\alice\\AppData\\Roaming"
  };
  const localBin = "C:\\Users\\alice\\.local\\bin\\claude.exe";
  const programsBin = "C:\\Users\\alice\\AppData\\Local\\Programs\\claude\\claude.exe";

  assert.equal(
    detectNativeClaude({
      platform: "win32",
      env,
      home: "C:\\Users\\alice",
      fs: fakeDetectFs([localBin, programsBin])
    }),
    localBin
  );
  assert.equal(
    detectNativeClaude({
      platform: "win32",
      env,
      home: "C:\\Users\\alice",
      fs: fakeDetectFs([programsBin])
    }),
    programsBin
  );
  // .cmd / .bat shims are never returned.
  assert.equal(
    detectNativeClaude({
      platform: "win32",
      env,
      home: "C:\\Users\\alice",
      fs: fakeDetectFs([
        "C:\\Users\\alice\\.local\\bin\\claude.cmd",
        "C:\\Users\\alice\\AppData\\Local\\Programs\\claude\\claude.bat"
      ])
    }),
    null
  );
});

test("detectNativeClaude finds macOS native installs in priority order and returns null on linux", () => {
  const env = { HOME: "/Users/alice" };
  const localBin = "/Users/alice/.local/bin/claude";
  const brewBin = "/opt/homebrew/bin/claude";
  const usrBin = "/usr/local/bin/claude";

  assert.equal(
    detectNativeClaude({
      platform: "darwin",
      env,
      home: "/Users/alice",
      fs: fakeDetectFs([localBin, brewBin, usrBin])
    }),
    localBin
  );
  assert.equal(
    detectNativeClaude({
      platform: "darwin",
      env,
      home: "/Users/alice",
      fs: fakeDetectFs([brewBin, usrBin])
    }),
    brewBin
  );
  assert.equal(
    detectNativeClaude({
      platform: "darwin",
      env,
      home: "/Users/alice",
      fs: fakeDetectFs([usrBin])
    }),
    usrBin
  );
  assert.equal(
    detectNativeClaude({
      platform: "darwin",
      env,
      home: "/Users/alice",
      fs: fakeDetectFs([])
    }),
    null
  );
  assert.equal(
    detectNativeClaude({
      platform: "linux",
      env: { HOME: "/home/alice" },
      home: "/home/alice",
      fs: fakeDetectFs(["/home/alice/.local/bin/claude"])
    }),
    null
  );
});

test("settings.json claudePath overrides detection and rejects invalid paths", () => {
  const winEnv = {
    USERPROFILE: "C:\\Users\\alice",
    APPDATA: "C:\\Users\\alice\\AppData\\Roaming"
  };
  const winSettings = "C:\\Users\\alice\\AppData\\Roaming\\ae-motion-agent\\settings.json";
  const defaultWin = "C:\\Users\\alice\\.local\\bin\\claude.exe";
  const customWin = "D:\\Tools\\Claude\\Claude.EXE";

  assert.equal(
    detectNativeClaude({
      platform: "win32",
      env: winEnv,
      home: "C:\\Users\\alice",
      fs: fakeDetectFs([defaultWin, customWin], {
        [winSettings]: JSON.stringify({ claudePath: customWin })
      })
    }),
    customWin
  );
  // A BOM (Notepad, PowerShell 5) does not hide the override.
  assert.equal(
    detectNativeClaude({
      platform: "win32",
      env: winEnv,
      home: "C:\\Users\\alice",
      fs: fakeDetectFs([defaultWin, customWin], {
        [winSettings]: "\uFEFF" + JSON.stringify({ claudePath: customWin })
      })
    }),
    customWin
  );

  // Invalid overrides return null rather than falling back to the default binary.
  for (const bad of [
    "claude.exe",
    "C:\\Tools\\claude.cmd",
    "C:\\Tools\\claude.bat",
    "C:\\Windows\\System32\\cmd.exe",
    "C:\\Tools\\claude.exe\\",
    "C:\\Tools\\claude.exe\n",
    "\\\\server\\share\\claude.exe",
    "D:\\Missing\\claude.exe",
    123
  ]) {
    assert.equal(
      detectNativeClaude({
        platform: "win32",
        env: winEnv,
        home: "C:\\Users\\alice",
        fs: fakeDetectFs([defaultWin, "C:\\Tools\\claude.cmd", "C:\\Windows\\System32\\cmd.exe"], {
          [winSettings]: JSON.stringify({ claudePath: bad })
        })
      }),
      null,
      `expected rejection for ${String(bad)}`
    );
  }

  // Empty string or null falls through to standard detection.
  assert.equal(
    detectNativeClaude({
      platform: "win32",
      env: winEnv,
      home: "C:\\Users\\alice",
      fs: fakeDetectFs([defaultWin], {
        [winSettings]: JSON.stringify({ claudePath: "" })
      })
    }),
    defaultWin
  );

  // macOS override validation.
  const macSettings = "/Users/alice/Library/Application Support/ae-motion-agent/settings.json";
  assert.equal(
    detectNativeClaude({
      platform: "darwin",
      env: { HOME: "/Users/alice" },
      home: "/Users/alice",
      fs: fakeDetectFs(["/custom/bin/claude"], {
        [macSettings]: JSON.stringify({ claudePath: "/custom/bin/claude" })
      })
    }),
    "/custom/bin/claude"
  );
  assert.equal(isValidNativeClaudePath("/custom/bin/other", "darwin"), false);
  assert.equal(isValidNativeClaudePath("relative/claude", "darwin"), false);
  assert.equal(isValidNativeClaudePath("/custom/bin/claude/", "darwin"), false);

  // readClaudePathSetting reads from disk.
  const dir = mkdtempSync(join(tmpdir(), "claude-setting-"));
  try {
    const file = join(dir, "settings.json");
    assert.equal(readClaudePathSetting(file), null);
    writeFileSync(file, JSON.stringify({ expressions: true, claudePath: "/opt/bin/claude" }));
    assert.equal(readClaudePathSetting(file), "/opt/bin/claude");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nativeClaudeArgs omits --cd and -e, never includes the token, and keeps motion-mcp flags", () => {
  const nativeConfig: AgentConfig = {
    schemaVersion: 1,
    nativeClaude: "C:\\Users\\alice\\.local\\bin\\claude.exe",
    model: "claude-opus-5-5",
    effort: "high"
  };
  const mcpPath = "C:\\Users\\alice\\AppData\\Roaming\\ae-motion-agent\\mcp.json";
  const args = nativeClaudeArgs(nativeConfig, mcpPath, "sess-1", "Keep it snappy.");

  assert.equal(args[0], "-p");
  assert.equal(args.includes("--cd"), false);
  assert.equal(args.includes("-e"), false);
  assert.equal(args[args.indexOf("--mcp-config") + 1], mcpPath);
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(args[args.indexOf("--allowedTools") + 1], TOOL_PREFIX + "*");
  assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk");
  assert.equal(args[args.indexOf("--setting-sources") + 1], "project");
  assert.ok(args.includes("--strict-mcp-config"));
  assert.ok(args.includes("--disable-slash-commands"));
  assert.equal(args[args.indexOf("--system-prompt") + 1], PANEL_PROMPT);
  assert.ok(args.includes("--append-system-prompt"));
  assert.deepEqual(args.slice(-6), [
    "--model",
    "claude-opus-5-5",
    "--effort",
    "high",
    "--resume",
    "sess-1"
  ]);
  assert.equal(args.join(" ").includes(FAKE_TOKEN), false);
});

test("prepareNativeClaudeFiles writes claudeMdExcludes and atomic 0600 mcp.json", () => {
  const ops: {
    mkdirs: { path: string; mode?: number }[];
    writes: { path: string; data: string; mode?: number }[];
    chmods: { path: string; mode: number }[];
    renames: { from: string; to: string }[];
  } = { mkdirs: [], writes: [], chmods: [], renames: [] };

  const fakeFs: NativePrepFs = {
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

  const result = prepareNativeClaudeFiles({
    userDataDir: "C:\\Users\\alice\\AppData\\Roaming\\ae-motion-agent",
    token: FAKE_TOKEN,
    fs: fakeFs
  });

  assert.equal(
    result.workdir,
    "C:\\Users\\alice\\AppData\\Roaming\\ae-motion-agent\\claude-workdir"
  );
  assert.equal(result.mcpConfig, "C:\\Users\\alice\\AppData\\Roaming\\ae-motion-agent\\mcp.json");

  // userDataDir must be created with 0o700 before claude-workdir/.claude creates it with default umask.
  const dirMkdirIdx = ops.mkdirs.findIndex(
    (m) => m.path === "C:\\Users\\alice\\AppData\\Roaming\\ae-motion-agent"
  );
  const claudeDirMkdirIdx = ops.mkdirs.findIndex((m) => m.path.endsWith("\\.claude"));
  assert.ok(dirMkdirIdx >= 0 && claudeDirMkdirIdx >= 0);
  assert.ok(dirMkdirIdx < claudeDirMkdirIdx);
  assert.equal(ops.mkdirs[dirMkdirIdx]!.mode, 0o700);

  const settingsWrite = ops.writes.find((w) => w.path.endsWith("\\.claude\\settings.json"));
  assert.ok(settingsWrite);
  assert.deepEqual(JSON.parse(settingsWrite.data), { claudeMdExcludes: [...CLAUDE_MD_EXCLUDES] });

  const tmpWrite = ops.writes.find((w) => w.path === result.mcpConfig + ".tmp");
  assert.ok(tmpWrite);
  assert.equal(tmpWrite.mode, 0o600);
  assert.deepEqual(JSON.parse(tmpWrite.data), {
    mcpServers: {
      "motion-mcp": {
        type: "http",
        url: `http://127.0.0.1:${MCP_HTTP_PORT}/mcp`,
        headers: {
          Authorization: `Bearer ${FAKE_TOKEN}`,
          // The panel's own chat marker (option 2B); the contract changed.
          "X-Motion-MCP-Panel": "chat"
        }
      }
    }
  });
  assert.equal(buildNativeMcpConfig(FAKE_TOKEN), tmpWrite.data);

  assert.deepEqual(ops.renames, [{ from: result.mcpConfig + ".tmp", to: result.mcpConfig }]);
  assert.deepEqual(ops.chmods, [
    { path: result.mcpConfig + ".tmp", mode: 0o600 },
    { path: result.mcpConfig, mode: 0o600 }
  ]);

  // Also verify real filesystem write and permissions on POSIX.
  const dir = mkdtempSync(join(tmpdir(), "claude-native-prep-"));
  try {
    const real = prepareNativeClaudeFiles({ userDataDir: dir, token: FAKE_TOKEN });
    const parsedMcp = JSON.parse(readFileSync(real.mcpConfig, "utf8"));
    assert.equal(parsedMcp.mcpServers["motion-mcp"].url, `http://127.0.0.1:${MCP_HTTP_PORT}/mcp`);
    assert.equal(parsedMcp.mcpServers["motion-mcp"].headers.Authorization, `Bearer ${FAKE_TOKEN}`);
    const parsedSettings = JSON.parse(
      readFileSync(join(real.workdir, ".claude", "settings.json"), "utf8")
    );
    assert.deepEqual(parsedSettings.claudeMdExcludes, [...CLAUDE_MD_EXCLUDES]);
    if (process.platform !== "win32") {
      assert.equal(statSync(real.mcpConfig).mode & 0o777, 0o600);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("subscription fallback order: native > WSL > API-only, and agent.json rejects nativeClaude", () => {
  const wslFields = {
    claude: "/home/u/.local/bin/claude",
    mcpConfig: "/home/u/.cache/ae-motion-agent/agent/mcp.json",
    workdir: "/home/u/.cache/ae-motion-agent/agent"
  };
  const nativePath = "C:\\Users\\alice\\.local\\bin\\claude.exe";

  const both: AgentConfig = {
    schemaVersion: 1,
    nativeClaude: nativePath,
    ...wslFields,
    model: null
  };
  const nativeOnly: AgentConfig = { schemaVersion: 1, nativeClaude: nativePath, model: null };
  const wslOnly: AgentConfig = { schemaVersion: 1, ...wslFields, model: null };
  const apiOnly: AgentConfig = { schemaVersion: 1, model: null };

  assert.equal(subscriptionMode(both), "native");
  assert.equal(hasSubscriptionBackend(both), true);
  assert.equal(subscriptionMode(nativeOnly), "native");
  assert.equal(hasSubscriptionBackend(nativeOnly), true);
  assert.equal(subscriptionMode(wslOnly), "wsl");
  assert.equal(hasSubscriptionBackend(wslOnly), true);
  assert.equal(subscriptionMode(apiOnly), null);
  assert.equal(hasSubscriptionBackend(apiOnly), false);

  // Native wins over WSL when both are present.
  const calls: {
    command: string;
    args: string[];
    options: { windowsHide: boolean; cwd?: string };
  }[] = [];
  const spawn: Spawn = (command, args, options) => {
    calls.push({ command, args, options });
    return new FakeChild() as never;
  };
  const dir = mkdtempSync(join(tmpdir(), "claude-native-run-"));
  try {
    const agent = createAgent(both, () => undefined, spawn, undefined, {
      isMcpHttpReady: () => true,
      readToken: () => FAKE_TOKEN,
      userDataDir: dir
    });
    assert.equal(agent.backend, "subscription");
    agent.send("fade in");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.command, nativePath);
    assert.equal(calls[0]!.options.windowsHide, true);
    assert.equal(calls[0]!.options.cwd, join(dir, "claude-workdir"));
    assert.equal(calls[0]!.args.includes("--cd"), false);
    assert.equal(calls[0]!.args.join(" ").includes(FAKE_TOKEN), false);
    assert.equal(calls[0]!.args[calls[0]!.args.indexOf("--mcp-config") + 1], join(dir, "mcp.json"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // WSL fallback keeps wsl.exe and byte-identical args.
  const wslCalls: { command: string; args: string[] }[] = [];
  const wslSpawn: Spawn = (command, args) => {
    wslCalls.push({ command, args });
    return new FakeChild() as never;
  };
  const wslAgent = createAgent(wslOnly, () => undefined, wslSpawn);
  wslAgent.send("fade in");
  assert.equal(wslCalls[0]!.command, wslExe());
  assert.deepEqual(wslCalls[0]!.args, claudeArgs(wslOnly, null));

  // agent.json must reject stored nativeClaude.
  const cfgDir = mkdtempSync(join(tmpdir(), "agent-cfg-native-"));
  try {
    writeFileSync(join(cfgDir, "agent.json"), JSON.stringify(both));
    assert.throws(() => readAgentConfig(cfgDir), /not configured/);
  } finally {
    rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("native subscription fails cleanly when MCP HTTP endpoint is not running, while API backend works", () => {
  const spawnCalls: string[] = [];
  const apiCalls: string[] = [];
  const spawn: Spawn = (command) => {
    spawnCalls.push(command);
    return new FakeChild() as never;
  };
  const apiSpawn: ApiSpawn = (opts) => {
    apiCalls.push(opts.extensionPath);
    return new FakeChild() as never;
  };
  const nativeOnly: AgentConfig = {
    schemaVersion: 1,
    extensionPath: "C:/ext",
    nativeClaude: "C:\\Users\\alice\\.local\\bin\\claude.exe",
    model: null
  };

  const agent = createAgent(nativeOnly, () => undefined, spawn, apiSpawn, {
    isMcpHttpReady: () => false,
    readToken: () => FAKE_TOKEN
  });

  let caught: Error | null = null;
  try {
    agent.send("animate the title");
  } catch (err) {
    caught = err as Error;
  }
  assert.ok(caught, "expected error when MCP HTTP is down");
  assert.match(caught.message, /MCP endpoint is not running/i);
  assert.equal(caught.message.includes(FAKE_TOKEN), false);
  assert.equal(agent.busy, false);
  assert.equal(spawnCalls.length, 0);

  // API backend still works without the HTTP endpoint.
  agent.setBackend("api");
  agent.send("animate the title");
  assert.deepEqual(apiCalls, ["C:/ext"]);
  assert.equal(spawnCalls.length, 0);
});
