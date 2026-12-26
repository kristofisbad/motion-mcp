import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  cleanupOldWslKeyFiles,
  currentKeyFile,
  resolveKeyFile,
  writeKeyFileAtomically
} from "../../../scripts/lib/api-key-path.mjs";
import { setupApiKey } from "../../../scripts/lib/api-key-setup.mjs";
import { parseKeyFile, PROVIDERS, serializeKeyFile } from "../../../scripts/lib/api-providers.mjs";

const FAKE_ANTHROPIC_KEY = "sk-ant-FAKEKEY0123456789abcdef012345";
const FAKE_OTHER_KEY = "sk-FAKEOTHERKEY0123456789abcdef";

function providerNumber(id: string): string {
  const idx = Object.keys(PROVIDERS).indexOf(id);
  assert.ok(idx >= 0, "unknown provider " + id);
  return String(idx + 1);
}

function runScripted({
  answers,
  hiddenAnswers,
  fetchImpl
}: {
  answers: string[];
  hiddenAnswers: string[];
  fetchImpl?: typeof globalThis.fetch;
}) {
  const printed: string[] = [];
  const asked: string[] = [];
  let written: string | null = null;
  const next = (list: string[]) => async (q: string) => {
    asked.push(q);
    const val = list.shift();
    if (val === undefined) throw new Error("Ran out of scripted answers at: " + q);
    return val;
  };
  const promise = setupApiKey({
    ask: next(answers),
    askHidden: next(hiddenAnswers),
    print: (text) => printed.push(text),
    fetch:
      fetchImpl ??
      ((async () => {
        throw new Error("unexpected fetch");
      }) as typeof globalThis.fetch),
    writeKeyFile: (text) => {
      written = text;
      return "/tmp/test-api-key.json";
    }
  });
  return {
    promise,
    getPrinted: () => printed.join(""),
    getAsked: () => asked,
    getWritten: () => written
  };
}

test("setupApiKey configures Mistral from a fetched model list and never prints the key", async () => {
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: "mistral-small-latest", capabilities: { function_calling: true } },
          { id: "mistral-large-latest", capabilities: { function_calling: true } }
        ]
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    )) as typeof globalThis.fetch;

  const run = runScripted({
    answers: [providerNumber("mistral"), "1"],
    hiddenAnswers: [FAKE_OTHER_KEY],
    fetchImpl
  });
  await run.promise;
  const saved = JSON.parse(run.getWritten()!);
  assert.deepEqual(saved, {
    schemaVersion: 1,
    provider: "mistral",
    baseUrl: PROVIDERS.mistral.baseUrl,
    key: FAKE_OTHER_KEY,
    model: "mistral-large-latest"
  });
  const out = run.getPrinted();
  assert.ok(out.includes("Mistral"));
  assert.ok(out.includes("mistral-large-latest"));
  assert.ok(out.includes("/tmp/test-api-key.json"));
  assert.equal(out.includes(FAKE_OTHER_KEY), false);
});

test("setupApiKey configures Anthropic with default model on Enter", async () => {
  const run = runScripted({
    answers: [providerNumber("anthropic"), ""],
    hiddenAnswers: [FAKE_ANTHROPIC_KEY]
  });
  await run.promise;
  const saved = JSON.parse(run.getWritten()!);
  assert.deepEqual(saved, {
    schemaVersion: 1,
    provider: "anthropic",
    baseUrl: PROVIDERS.anthropic.baseUrl,
    key: FAKE_ANTHROPIC_KEY,
    model: "claude-opus-5-6"
  });
  const out = run.getPrinted();
  assert.ok(out.includes("Anthropic"));
  assert.ok(out.includes("claude-opus-5-6"));
  // The menu: the four current models, largest first, no earlier ones.
  assert.deepEqual(out.match(/^\d+\. claude-.*$/gm), [
    "1. claude-fable-5-2",
    "2. claude-opus-5-6",
    "3. claude-sonnet-5-6",
    "4. claude-haiku-5-5"
  ]);
  assert.equal(out.includes(FAKE_ANTHROPIC_KEY), false);
});

test("setupApiKey re-asks custom base URL on error and stores images override only when changed", async () => {
  const fetchImpl = (async () =>
    new Response(JSON.stringify({ data: [{ id: "local-vision-model" }] }), {
      status: 200,
      headers: { "content-type": "application/json" }
    })) as typeof globalThis.fetch;

  const run = runScripted({
    answers: [
      providerNumber("custom"),
      "http://example.com/v1",
      "http://127.0.0.1:8080/v1/",
      "1",
      "y"
    ],
    hiddenAnswers: [FAKE_OTHER_KEY],
    fetchImpl
  });
  await run.promise;
  const saved = JSON.parse(run.getWritten()!);
  assert.deepEqual(saved, {
    schemaVersion: 1,
    provider: "custom",
    baseUrl: "http://127.0.0.1:8080/v1",
    key: FAKE_OTHER_KEY,
    model: "local-vision-model",
    images: true
  });
  assert.ok(run.getPrinted().includes("Plain http is allowed only"));
  assert.equal(run.getPrinted().includes(FAKE_OTHER_KEY), false);
});

test("setupApiKey configures Ollama with no key and omits images when matching preset", async () => {
  const fetchImpl = (async () =>
    new Response(JSON.stringify({ data: [{ id: "qwen2.5:14b" }] }), {
      status: 200,
      headers: { "content-type": "application/json" }
    })) as typeof globalThis.fetch;

  const run = runScripted({
    answers: [providerNumber("ollama"), "1", ""],
    hiddenAnswers: [""],
    fetchImpl
  });
  await run.promise;
  const saved = JSON.parse(run.getWritten()!);
  assert.deepEqual(saved, {
    schemaVersion: 1,
    provider: "ollama",
    baseUrl: PROVIDERS.ollama.baseUrl,
    key: "",
    model: "qwen2.5:14b"
  });
  assert.equal("images" in saved, false);
  assert.ok(run.getAsked().some((q) => q.includes("Enter for none")));
});

test("setupApiKey falls back to typed model id when fetching models fails", async () => {
  const fetchImpl = (async () => new Response("nope", { status: 401 })) as typeof globalThis.fetch;
  const run = runScripted({
    answers: [providerNumber("openai"), "gpt-4o"],
    hiddenAnswers: [FAKE_OTHER_KEY],
    fetchImpl
  });
  await run.promise;
  const saved = JSON.parse(run.getWritten()!);
  assert.equal(saved.model, "gpt-4o");
  const out = run.getPrinted();
  assert.ok(out.includes("HTTP 401"));
  assert.equal(out.includes(FAKE_OTHER_KEY), false);
});

test("setupApiKey fails without writing after three bad provider answers", async () => {
  const run = runScripted({
    answers: ["0", "abc", "999"],
    hiddenAnswers: []
  });
  await assert.rejects(() => run.promise, /Too many invalid provider choices/);
  assert.equal(run.getWritten(), null);
});

test("currentKeyFile prefers api-key.json over legacy anthropic-api-key", () => {
  const home = mkdtempSync(join(tmpdir(), "ae-key-home-"));
  const dir = join(home, ".config/ae-motion-agent");
  const nextPath = join(dir, "api-key.json");
  const legacyPath = join(dir, "anthropic-api-key");

  assert.equal(currentKeyFile(home), nextPath);

  mkdirSync(dir, { recursive: true });
  writeFileSync(legacyPath, FAKE_ANTHROPIC_KEY);
  assert.equal(currentKeyFile(home), legacyPath);

  writeFileSync(nextPath, "{}");
  assert.equal(currentKeyFile(home), nextPath);
});

test("setupApiKey re-asks out-of-range numeric model choices and fails after three tries", async () => {
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        data: [{ id: "gpt-4o" }, { id: "gpt-4o-mini" }]
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    )) as typeof globalThis.fetch;

  // Fetched menu: out-of-range "9" re-asks, then "2" succeeds.
  const okRun = runScripted({
    answers: [providerNumber("openai"), "9", "2"],
    hiddenAnswers: [FAKE_OTHER_KEY],
    fetchImpl
  });
  await okRun.promise;
  assert.equal(JSON.parse(okRun.getWritten()!).model, "gpt-4o-mini");
  assert.ok(okRun.getPrinted().includes("Enter a number from 1 to 2."));

  // Fetched menu: three out-of-range numbers fail without writing.
  const failFetched = runScripted({
    answers: [providerNumber("openai"), "0", "9", "99"],
    hiddenAnswers: [FAKE_OTHER_KEY],
    fetchImpl
  });
  await assert.rejects(() => failFetched.promise, /Too many invalid model choices/);
  assert.equal(failFetched.getWritten(), null);

  // Anthropic menu: three out-of-range numbers fail without writing; valid non-digit id works.
  const failAnt = runScripted({
    answers: [providerNumber("anthropic"), "0", "99", "5"],
    hiddenAnswers: [FAKE_ANTHROPIC_KEY]
  });
  await assert.rejects(() => failAnt.promise, /Too many invalid model choices/);
  assert.equal(failAnt.getWritten(), null);

  const customAnt = runScripted({
    answers: [providerNumber("anthropic"), "claude-sonnet-5-5"],
    hiddenAnswers: [FAKE_ANTHROPIC_KEY]
  });
  await customAnt.promise;
  assert.equal(JSON.parse(customAnt.getWritten()!).model, "claude-sonnet-5-5");
});

test("writeKeyFileAtomically writes 0600, leaves no tmp file, and removes legacy file", () => {
  const home = mkdtempSync(join(tmpdir(), "ae-key-atomic-"));
  const dir = join(home, ".config/ae-motion-agent");
  const keyFile = join(dir, "api-key.json");
  const legacyFile = join(dir, "anthropic-api-key");

  mkdirSync(dir, { recursive: true });
  writeFileSync(legacyFile, FAKE_ANTHROPIC_KEY);

  const out = writeKeyFileAtomically('{"provider":"openai"}', keyFile, legacyFile);
  assert.equal(out, keyFile);
  assert.equal(existsSync(keyFile), true);
  assert.equal(existsSync(keyFile + ".tmp"), false);
  assert.equal(existsSync(legacyFile), false);
  if (process.platform !== "win32") {
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);
  }
});

test("resolveKeyFile targets the per-user folder using injected APPDATA on Windows/WSL and Application Support on macOS", () => {
  assert.equal(
    resolveKeyFile({
      platform: "win32",
      env: { APPDATA: "C:\\Users\\alice\\AppData\\Roaming" }
    }),
    "C:\\Users\\alice\\AppData\\Roaming\\ae-motion-agent\\api-key.json"
  );
  assert.equal(
    resolveKeyFile({
      platform: "linux",
      env: {},
      appData: "C:\\Users\\alice\\AppData\\Roaming",
      toLocalPath: (p) => "/mnt/c" + p.slice(2).replace(/\\/g, "/")
    }),
    "/mnt/c/Users/alice/AppData/Roaming/ae-motion-agent/api-key.json"
  );
  assert.equal(
    resolveKeyFile({
      platform: "linux",
      env: { APPDATA: "/mnt/c/Users/alice/AppData/Roaming" }
    }),
    "/mnt/c/Users/alice/AppData/Roaming/ae-motion-agent/api-key.json"
  );
  assert.equal(
    resolveKeyFile({
      platform: "darwin",
      home: "/Users/alice"
    }),
    "/Users/alice/Library/Application Support/ae-motion-agent/api-key.json"
  );
});

test("setupApiKey offers to keep an existing WSL fallback key and never prints it", async () => {
  const fallbackKeyConfig = parseKeyFile(
    serializeKeyFile({
      provider: "mistral",
      key: FAKE_OTHER_KEY,
      model: "mistral-large-latest"
    })
  );
  const printed: string[] = [];
  let written: string | null = null;
  const keepResult = await setupApiKey({
    ask: async () => "",
    askHidden: async () => {
      throw new Error("should not ask for key");
    },
    print: (text) => printed.push(text),
    fetch: (async () => {
      throw new Error("should not fetch");
    }) as typeof globalThis.fetch,
    writeKeyFile: (text) => {
      written = text;
      return "/mnt/c/Users/alice/AppData/Roaming/ae-motion-agent/api-key.json";
    },
    fallbackKeyConfig
  });
  assert.equal(keepResult.provider, "mistral");
  assert.equal(keepResult.model, "mistral-large-latest");
  assert.equal(JSON.parse(written!).key, FAKE_OTHER_KEY);
  assert.equal(printed.join("").includes(FAKE_OTHER_KEY), false);

  // Declining the fallback proceeds through the normal setup flow.
  let writtenNew: string | null = null;
  const answers = ["n", providerNumber("anthropic"), ""];
  await setupApiKey({
    ask: async () => answers.shift()!,
    askHidden: async () => FAKE_ANTHROPIC_KEY,
    print: () => undefined,
    fetch: (async () => {
      throw new Error("unexpected fetch");
    }) as typeof globalThis.fetch,
    writeKeyFile: (text) => {
      writtenNew = text;
      return "/tmp/new-key.json";
    },
    fallbackKeyConfig
  });
  assert.equal(JSON.parse(writtenNew!).provider, "anthropic");
});

test("cleanupOldWslKeyFiles deletes old WSL and legacy key files after migration", () => {
  const dir = mkdtempSync(join(tmpdir(), "ae-key-cleanup-"));
  const target = join(dir, "win", "api-key.json");
  const oldWsl = join(dir, "wsl-api-key.json");
  const legacy = join(dir, "anthropic-api-key");
  writeKeyFileAtomically('{"ok":true}\n', target, null);
  writeFileSync(oldWsl, "old-secret");
  writeFileSync(legacy, "legacy-secret");

  assert.equal(cleanupOldWslKeyFiles(target, [oldWsl, legacy]), true);
  assert.equal(existsSync(target), true);
  assert.equal(existsSync(oldWsl), false);
  assert.equal(existsSync(legacy), false);
  assert.equal(cleanupOldWslKeyFiles(target, [oldWsl, legacy]), false);
});

test("resolveKeyFile throws a readable error when Windows %APPDATA% is unavailable", () => {
  assert.throws(
    () =>
      resolveKeyFile({
        platform: "linux",
        env: {},
        readAppData: () => ""
      }),
    /Windows %APPDATA% is unavailable/
  );
});
