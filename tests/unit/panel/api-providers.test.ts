import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PROVIDERS,
  fetchModels,
  filterModels,
  normalizeBaseUrl,
  parseKeyFile,
  sameServer,
  serializeKeyFile,
  validKey,
  validModelId
} from "../../../scripts/lib/api-providers.mjs";

const FAKE_ANTHROPIC_KEY = "sk-ant-FAKEKEY0123456789abcdef012345";
const FAKE_OPENAI_KEY = "sk-FAKEOPENAIKEY0123456789abcdef";

test("parseKeyFile handles legacy plain Anthropic key", () => {
  const cfg = parseKeyFile("  " + FAKE_ANTHROPIC_KEY + "\n");
  assert.equal(cfg.provider, "anthropic");
  assert.equal(cfg.label, "Anthropic");
  assert.equal(cfg.api, "anthropic");
  assert.equal(cfg.baseUrl, "https://api.anthropic.com");
  assert.equal(cfg.key, FAKE_ANTHROPIC_KEY);
  assert.equal(cfg.model, null);
  assert.equal(cfg.images, true);
});

test("parseKeyFile parses JSON per provider and ignores stored baseUrl for known providers", () => {
  const mistral = parseKeyFile(
    JSON.stringify({
      schemaVersion: 1,
      provider: "mistral",
      baseUrl: "https://evil.example.com/v1",
      key: FAKE_OPENAI_KEY,
      model: "mistral-large-latest"
    })
  );
  assert.equal(mistral.provider, "mistral");
  assert.equal(mistral.api, "openai");
  assert.equal(mistral.baseUrl, PROVIDERS.mistral.baseUrl);
  assert.equal(mistral.model, "mistral-large-latest");
  assert.equal(mistral.images, true);

  const ollama = parseKeyFile(
    JSON.stringify({
      schemaVersion: 1,
      provider: "ollama",
      key: "",
      model: "qwen2.5:14b"
    })
  );
  assert.equal(ollama.provider, "ollama");
  assert.equal(ollama.baseUrl, "http://127.0.0.1:11434/v1");
  assert.equal(ollama.key, "");
  assert.equal(ollama.images, false);
});

test("parseKeyFile handles custom provider, images override, and rejects invalid inputs without leaking keys", () => {
  const custom = parseKeyFile(
    JSON.stringify({
      schemaVersion: 1,
      provider: "custom",
      baseUrl: "http://127.0.0.1:8080/v1/",
      key: "",
      model: "local/model@v1",
      images: true
    })
  );
  assert.equal(custom.baseUrl, "http://127.0.0.1:8080/v1");
  assert.equal(custom.images, true);

  assert.throws(
    () =>
      parseKeyFile(
        JSON.stringify({
          schemaVersion: 1,
          provider: "custom",
          baseUrl: "http://example.com/v1",
          key: FAKE_OPENAI_KEY,
          model: "m1"
        })
      ),
    /Plain http is allowed only/
  );

  for (const bad of [
    JSON.stringify({ schemaVersion: 1, provider: "unknown", key: FAKE_OPENAI_KEY, model: "m1" }),
    JSON.stringify({ schemaVersion: 2, provider: "openai", key: FAKE_OPENAI_KEY, model: "gpt-4o" }),
    JSON.stringify({
      schemaVersion: 1,
      provider: "openai",
      key: FAKE_OPENAI_KEY,
      model: "bad model!"
    }),
    JSON.stringify({
      schemaVersion: 1,
      provider: "openai",
      key: FAKE_OPENAI_KEY,
      model: "gpt-4o",
      images: "yes"
    }),
    "not-an-anthropic-key-" + FAKE_OPENAI_KEY
  ]) {
    assert.throws(
      () => parseKeyFile(bad),
      (err: Error) => !err.message.includes(FAKE_OPENAI_KEY)
    );
  }
});

test("normalizeBaseUrl validates protocol, loopback, credentials, query, fragment, and trailing slash", () => {
  assert.equal(normalizeBaseUrl("https://api.example.com/v1///"), "https://api.example.com/v1");
  assert.equal(normalizeBaseUrl("http://127.0.0.1:11434/v1/"), "http://127.0.0.1:11434/v1");
  assert.equal(normalizeBaseUrl("http://localhost:1234/v1"), "http://localhost:1234/v1");
  assert.equal(normalizeBaseUrl("http://[::1]:8000/v1/"), "http://[::1]:8000/v1");

  assert.throws(() => normalizeBaseUrl("not a url"), /not a valid URL/);
  assert.throws(() => normalizeBaseUrl("http://example.com/v1"), /Plain http is allowed only/);
  assert.throws(
    () => normalizeBaseUrl("http://192.168.1.20:8000/v1"),
    /Plain http is allowed only/
  );
  assert.throws(() => normalizeBaseUrl("ftp://127.0.0.1/v1"), /must use https/);
  assert.throws(() => normalizeBaseUrl("https://user:pass@api.example.com/v1"), /credentials/);
  assert.throws(() => normalizeBaseUrl("https://api.example.com/v1?x=1"), /query/);
  assert.throws(() => normalizeBaseUrl("https://api.example.com/v1#frag"), /fragment/);
});

test("validKey and validModelId enforce provider and model id rules", () => {
  assert.equal(validKey("anthropic", FAKE_ANTHROPIC_KEY), true);
  assert.equal(validKey("anthropic", "sk-ant-short"), false);
  assert.equal(validKey("anthropic", FAKE_OPENAI_KEY), false);
  assert.equal(validKey("anthropic", ""), false);

  assert.equal(validKey("openai", FAKE_OPENAI_KEY), true);
  assert.equal(validKey("openai", ""), false);
  assert.equal(validKey("openai", "short"), false);

  assert.equal(validKey("ollama", ""), true);
  assert.equal(validKey("lmstudio", ""), true);
  assert.equal(validKey("custom", ""), true);
  assert.equal(validKey("unknown", FAKE_OPENAI_KEY), false);

  assert.equal(validModelId("openai/gpt-4o:free@2026"), true);
  assert.equal(validModelId("bad model"), false);
  assert.equal(validModelId(""), false);
});

test("serializeKeyFile round-trips through parseKeyFile", () => {
  const json = serializeKeyFile({
    provider: "ollama",
    key: "",
    model: "qwen2.5:14b",
    images: true
  });
  const parsed = parseKeyFile(json);
  assert.equal(parsed.provider, "ollama");
  assert.equal(parsed.model, "qwen2.5:14b");
  assert.equal(parsed.images, true);
  assert.equal(parsed.baseUrl, PROVIDERS.ollama.baseUrl);

  const withoutOverride = serializeKeyFile({
    provider: "mistral",
    key: FAKE_OPENAI_KEY,
    model: "mistral-large-latest"
  });
  assert.equal("images" in JSON.parse(withoutOverride), false);
  assert.equal(parseKeyFile(withoutOverride).images, true);
});

test("filterModels handles OpenAI, Mistral, OpenRouter, Gemini shapes and drops non-chat models", () => {
  const openai = filterModels({
    data: [
      { id: "gpt-4o" },
      { id: "gpt-4o" },
      { id: "text-embedding-3-large" },
      { id: "tts-1" },
      { id: "whisper-1" },
      { id: "gpt-4o-mini" }
    ]
  });
  assert.deepEqual(openai, ["gpt-4o", "gpt-4o-mini"]);

  const mistral = filterModels({
    data: [
      {
        id: "mistral-large-latest",
        capabilities: { function_calling: true, completion_chat: true }
      },
      { id: "mistral-no-tools", capabilities: { function_calling: false, completion_chat: true } },
      { id: "mistral-no-chat", capabilities: { function_calling: true, completion_chat: false } }
    ]
  });
  assert.deepEqual(mistral, ["mistral-large-latest"]);

  const openrouter = filterModels({
    data: [
      { id: "anthropic/claude-sonnet-4", supported_parameters: ["temperature", "tools"] },
      { id: "some/no-tools-model", supported_parameters: ["temperature"] }
    ]
  });
  assert.deepEqual(openrouter, ["anthropic/claude-sonnet-4"]);

  const gemini = filterModels({
    models: [
      { name: "models/gemini-2.5-pro" },
      { name: "models/gemini-2.5-flash" },
      { name: "models/text-embedding-004" }
    ]
  });
  assert.deepEqual(gemini, ["gemini-2.5-flash", "gemini-2.5-pro"]);
});

test("fetchModels sends Bearer header only when key is set and never leaks key in errors", async () => {
  const calls: Array<{
    url: string;
    headers: Record<string, string>;
    redirect: string | undefined;
  }> = [];
  const okFetch: typeof globalThis.fetch = (async (
    url: string | URL | Request,
    init?: RequestInit
  ) => {
    calls.push({
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      redirect: init?.redirect
    });
    return new Response(JSON.stringify({ data: [{ id: "mistral-large-latest" }] }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  }) as typeof globalThis.fetch;

  const withKey = await fetchModels({
    fetch: okFetch,
    baseUrl: "https://api.mistral.ai/v1",
    key: FAKE_OPENAI_KEY,
    provider: "mistral"
  });
  assert.deepEqual(withKey, ["mistral-large-latest"]);
  assert.equal(calls[0]?.headers.authorization, "Bearer " + FAKE_OPENAI_KEY);

  await fetchModels({
    fetch: okFetch,
    baseUrl: "http://127.0.0.1:11434/v1",
    key: "",
    provider: "ollama"
  });
  assert.equal(calls[1]?.headers.authorization, undefined);
  // A redirect is never followed: that could carry the key to another server.
  assert.deepEqual(
    calls.map((call) => call.redirect),
    ["manual", "manual"]
  );

  const authFailFetch: typeof globalThis.fetch = (async () =>
    new Response("unauthorized", { status: 401 })) as typeof globalThis.fetch;
  await assert.rejects(
    () =>
      fetchModels({
        fetch: authFailFetch,
        baseUrl: "https://api.mistral.ai/v1",
        key: FAKE_OPENAI_KEY,
        provider: "mistral"
      }),
    (err: Error) =>
      err.message.includes("HTTP 401") &&
      err.message.includes("check the key") &&
      !err.message.includes(FAKE_OPENAI_KEY)
  );

  const netFailFetch: typeof globalThis.fetch = (async () => {
    throw new Error("ECONNREFUSED " + FAKE_OPENAI_KEY);
  }) as typeof globalThis.fetch;
  await assert.rejects(
    () =>
      fetchModels({
        fetch: netFailFetch,
        baseUrl: "https://api.mistral.ai/v1",
        key: FAKE_OPENAI_KEY,
        provider: "mistral"
      }),
    (err: Error) =>
      err.message.includes("Could not reach Mistral") && !err.message.includes(FAKE_OPENAI_KEY)
  );
});

test("sameServer compares scheme, host and port, not the path", () => {
  const base = "https://llm.example.com/v1";
  for (const same of [
    "https://llm.example.com/v2/",
    " https://LLM.example.com:443/v1 ",
    "https://llm.example.com"
  ])
    assert.equal(sameServer(base, same), true, same);
  for (const other of [
    "https://llm.example.org/v1",
    "https://llm.example.com.evil.example/v1",
    "https://api.llm.example.com/v1",
    "https://llm.example.com:8443/v1",
    "",
    "https://",
    "https://user:pass@llm.example.com/v1"
  ])
    assert.equal(sameServer(base, other), false, other);
  assert.equal(sameServer("http://localhost:1234/v1", "https://localhost:1234/v1"), false);
  assert.equal(sameServer("http://127.0.0.1:1234/v1", "http://127.0.0.1:8080/v1"), false);
  assert.equal(sameServer("", ""), false, "two unusable URLs never match");
});

test("a key file naming an earlier Claude model still parses to that model", () => {
  const text = serializeKeyFile({
    provider: "anthropic",
    key: FAKE_ANTHROPIC_KEY,
    model: "claude-opus-5-5"
  });
  assert.equal(parseKeyFile(text).model, "claude-opus-5-5");
});
