import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { AgentEvent, ModelList } from "../../apps/ae-panel/src/agent/runner";
import type { ChatHost, CompEntry, PanelContext } from "../../apps/ae-panel/src/ui/chat";

// Minimal DOM: enough for chat.ts (elements, text, classes, attributes, events).
class Node {
  children: Node[] = [];
  parentNode: Node | null = null;
  ownText = "";
  html: string[] = [];
  className = "";
  hidden = false;
  disabled = false;
  value = "";
  type = "";
  src = "";
  alt = "";
  title = "";
  scrollTop = 0;
  scrollHeight = 100;
  focused = 0;
  attributes = new Map<string, string>();
  listeners = new Map<string, (event: unknown) => void>();
  constructor(public tag: string) {}
  get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }
  set textContent(text: string) {
    this.ownText = text;
    this.children = [];
  }
  classList = {
    add: (name: string) => {
      if (!this.classList.contains(name)) this.className = (this.className + " " + name).trim();
    },
    remove: (name: string) => {
      this.className = this.className
        .split(" ")
        .filter((part) => part !== name)
        .join(" ");
    },
    contains: (name: string) => this.className.split(" ").includes(name)
  };
  get firstElementChild(): Node | null {
    return null;
  }
  remove() {
    if (this.parentNode)
      this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
  appendChild(node: Node) {
    node.remove();
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes: Node[]) {
    this.children = [];
    this.ownText = "";
    nodes.forEach((node) => this.appendChild(node));
  }
  insertAdjacentHTML(_where: string, html: string) {
    this.html.push(html);
  }
  contains(node: Node | null): boolean {
    return node === this || this.children.some((child) => child.contains(node));
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  addEventListener(name: string, listener: (event: unknown) => void) {
    this.listeners.set(name, listener);
  }
  focus() {
    this.focused++;
  }
  setSelectionRange() {}
  click() {
    this.listeners.get("click")!({ stopPropagation() {}, target: this });
  }
}
const IDS = [
  "comp-button",
  "comp-label",
  "comp-menu",
  "new-chat",
  "start",
  "headline",
  "thread",
  "composer",
  "popup",
  "chat-note",
  "attachments",
  "prompt",
  "plus-button",
  "settings-button",
  "settings-label",
  "settings-key",
  "stop",
  "send"
];
function setup() {
  const elements: Record<string, Node> = {};
  for (const id of IDS) elements[id] = new Node(id);
  elements.stop!.hidden = true;
  elements.thread!.hidden = true;
  elements.popup!.hidden = true;
  elements["settings-key"]!.hidden = true;
  const body = new Node("body");
  const unload: (() => void)[] = [];
  const documentListeners = new Map<string, (event: unknown) => void>();
  Object.assign(globalThis, {
    document: {
      body,
      querySelector: (selector: string) => elements[selector.slice(1)] ?? null,
      createElement: (tag: string) => new Node(tag),
      addEventListener: (name: string, listener: (event: unknown) => void) =>
        documentListeners.set(name, listener)
    },
    window: { addEventListener: (_: string, listener: () => void) => unload.push(listener) }
  });
  return { elements, body, unload, documentListeners };
}
const DEFAULT_LIST: ModelList = {
  provider: "mistral",
  label: "Mistral",
  models: ["mistral-large-latest"],
  defaultModel: "mistral-large-latest",
  effort: false,
  images: true
};
function fakeRunner(subscription = true, models?: ModelList | (() => Promise<ModelList>)) {
  const state = {
    backends: [] as string[],
    subscription,
    sent: [] as string[],
    configs: [] as {
      model: string | null;
      effort?: string | null;
      backend?: string;
      apiModel?: string | null;
    }[],
    models: [] as (string | null)[],
    efforts: [] as (string | null)[],
    listModelsCalls: 0,
    cancelled: 0,
    disposed: 0,
    busy: false,
    emit: (_event: AgentEvent) => {}
  };
  const module = {
    readAgentConfig: () => {
      if (!state.subscription) {
        const err = Object.assign(new Error("ENOENT: no such file or directory"), {
          code: "ENOENT"
        });
        throw err;
      }
      return {
        schemaVersion: 1,
        claude: "/home/u/.local/bin/claude",
        mcpConfig: "/home/u/.cache/ae-motion-agent/agent/mcp.json",
        workdir: "/home/u/.cache/ae-motion-agent/agent",
        model: null
      };
    },
    hasSubscriptionBackend: (cfg: { claude?: string }) => typeof cfg.claude === "string",
    listModels: () => {
      state.listModelsCalls++;
      return typeof models === "function" ? models() : Promise.resolve(models ?? DEFAULT_LIST);
    },
    createAgent: (
      config: {
        model: string | null;
        effort?: string | null;
        backend?: string;
        apiModel?: string | null;
      },
      onEvent: (event: AgentEvent) => void
    ) => {
      state.configs.push(config);
      state.emit = onEvent;
      let model = config.model,
        apiModel = config.apiModel ?? null,
        effort = config.effort ?? null,
        backend = config.backend ?? (state.subscription ? "subscription" : "api");
      return {
        get backend() {
          return backend;
        },
        setBackend(next: string) {
          backend = next;
          state.backends.push(next);
        },
        get busy() {
          return state.busy;
        },
        get model() {
          return backend === "api" ? apiModel : model;
        },
        get effort() {
          return effort;
        },
        setEffort(next: string | null) {
          effort = next;
          state.efforts.push(next);
        },
        send(text: string) {
          state.sent.push(text);
          state.busy = true;
        },
        setModel(next: string | null) {
          if (backend === "api") apiModel = next;
          else model = next;
          state.models.push(next);
        },
        cancel() {
          state.cancelled++;
        },
        dispose() {
          state.disposed++;
        }
      };
    }
  };
  return { module, state };
}
const INTRO: CompEntry = {
  id: 12,
  name: "Intro",
  width: 1920,
  height: 1080,
  frameRate: 30,
  durationFrames: 180,
  layerCount: 5,
  active: true
};
function fakeHost(context: PanelContext | null = null) {
  const calls: string[] = [];
  const host: ChatHost = {
    listComps: async () => {
      calls.push("listComps");
      return [INTRO, { ...INTRO, id: 40, name: "Outro", active: false }];
    },
    panelContext: async (compId) => {
      calls.push("panelContext:" + compId);
      return context;
    },
    pickImage: () => "C:\\Users\\me\\frame.png",
    layerNames: async (compId, layerIds) => {
      calls.push("layerNames:" + compId + ":" + layerIds.join(","));
      return Object.fromEntries(layerIds.map((id) => [id, "Layer " + id]));
    },
    selectLayers: async (compId, layerIds) => {
      calls.push("select:" + compId + ":" + layerIds.join(","));
      return true;
    },
    saveImage: () => "C:\\Temp\\ae-motion-agent-refs\\ref-1.png"
  };
  return { host, calls };
}
const texts = (node: Node) =>
  node.children.map((child) => child.className + ": " + child.textContent);
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("chat sends requests and renders one activity line, the reply and one footer", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { host, calls: hostCalls } = fakeHost();
  startChat(() => module, "C:/ext", { host });
  const prompt = elements.prompt!;
  prompt.value = "  <b>fade in</b> the title ";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  assert.deepEqual(state.sent, ["<b>fade in</b> the title"]);
  assert.equal(prompt.value, "");
  assert.equal(elements.start!.hidden, true);
  assert.equal(elements.thread!.hidden, false);
  assert.equal(elements.send!.hidden, true);
  assert.equal(elements.stop!.hidden, false);
  state.emit({ type: "text-delta", text: "Fading " });
  state.emit({ type: "text-delta", text: "in." });
  state.emit({ type: "assistant-text", text: "Fading in." });
  state.emit({ type: "tool-start", id: "a", name: "ae_inspect_comp", intent: null });
  state.emit({
    type: "tool-result",
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    id: "a",
    name: "ae_inspect_comp",
    isError: false,
    status: null,
    warnings: [],
    images: []
  });
  state.emit({ type: "tool-start", id: "b", name: "ae_apply_plan", intent: "Fade in the title" });
  state.emit({
    type: "tool-result",
    compId: 12,
    createdLayerIds: [5],
    changedLayerIds: [5],
    undoSteps: 1,
    id: "b",
    name: "ae_apply_plan",
    isError: false,
    status: "ok",
    warnings: [
      "Assumed frame 0",
      'Check: layer "T" (5) is mostly off-screen',
      "One Ctrl+Z in After Effects reverts this plan."
    ],
    images: []
  });
  state.emit({ type: "tool-start", id: "c", name: "ae_render_frame", intent: null });
  state.emit({
    type: "tool-result",
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    id: "c",
    name: "ae_render_frame",
    isError: false,
    status: null,
    warnings: [],
    images: ["iVBOR"]
  });
  state.emit({ type: "assistant-text", text: "The title fades in." });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  const thread = elements.thread!;
  assert.deepEqual(texts(thread), [
    "me: <b>fade in</b> the title",
    "ai: Inspected, applied 1 plan, checked 1 frame" +
      'Inspected the compFading in.Applied · Fade in the titlelayer "T" (5) is mostly off-screen' +
      "Rendered framesThe title fades in.Changed 1 layer · Ctrl+Z to undo"
  ]);
  const body = thread.children[1]!.children[0]!;
  assert.deepEqual(
    body.children.map((node) => node.className),
    ["activity", "reply", "foot"]
  );
  // Collapsed: the summary button and a hidden step list.
  const [row, steps] = body.children[0]!.children;
  assert.equal(row!.className, "act done");
  const toggle = row!.children[0]!;
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(steps!.hidden, true);
  toggle.click();
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(steps!.hidden, false);
  assert.deepEqual(
    steps!.children.map((step) => step.className + ": " + step.textContent),
    [
      // Text written before the call is the step's note, not the reply.
      "step done: Inspected the compFading in.",
      'step done: Applied · Fade in the titlelayer "T" (5) is mostly off-screen',
      "step done: Rendered frames"
    ]
  );
  // Warnings and renders live under their step; "Check:" notes only.
  assert.deepEqual(
    steps!.children[1]!.children.map((node) => node.className),
    ["s", "w"]
  );
  assert.equal(steps!.children[2]!.children[1]!.src, "data:image/png;base64,iVBOR");
  toggle.click();
  assert.equal(steps!.hidden, true);
  // Once AE is idle the count becomes names that select the layer in AE.
  await tick();
  await tick();
  const foot = body.children[2]!;
  assert.equal(foot.textContent, "Changed Layer 5 (new) · Ctrl+Z to undo");
  foot.children[1]!.click();
  await tick();
  assert.ok(hostCalls.includes("select:12:5"));
  assert.equal(elements.send!.hidden, false);
  assert.equal(elements.stop!.hidden, true);
  // Enter sends, Shift+Enter does not.
  prompt.value = "next";
  prompt.listeners.get("keydown")!({ key: "Enter", shiftKey: true, preventDefault() {} });
  assert.equal(state.sent.length, 1);
  prompt.listeners.get("keydown")!({ key: "Enter", shiftKey: false, preventDefault() {} });
  assert.equal(state.sent.length, 2);
  elements.stop!.click();
  assert.equal(state.cancelled, 1);
  state.emit({ type: "tool-start", id: "d", name: "ae_apply_plan", intent: "Bad plan" });
  state.emit({
    type: "tool-result",
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    id: "d",
    name: "ae_apply_plan",
    isError: true,
    status: "error",
    warnings: [],
    images: []
  });
  state.busy = false;
  state.emit({ type: "turn-end", ok: false, error: "The assistant stopped before finishing." });
  const last = thread.children.at(-1)!.children[0]!;
  // A failed step: red collapsed line naming it, starting expanded.
  assert.equal(last.children[0]!.children[0]!.className, "act failed");
  assert.equal(last.children[0]!.children[0]!.textContent, "Not applied (error) · Bad plan");
  assert.equal(last.children[0]!.children[0]!.children[0]!.getAttribute("aria-expanded"), "true");
  assert.equal(last.children[0]!.children[1]!.hidden, false);
  assert.equal(last.children[0]!.children[1]!.children[0]!.className, "step failed");
  assert.deepEqual(
    last.children.slice(1).map((node) => node.className + ": " + node.textContent),
    [
      "stopped: Stopped. A plan already sent to After Effects still completes there.",
      "error: The assistant stopped before finishing."
    ]
  );
  unload.forEach((listener) => listener());
  assert.equal(state.disposed, 1);
});

test("comp pill, start screen and target comp context come from listComps", async () => {
  const { module, state } = fakeRunner();
  const { elements, body } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { host, calls } = fakeHost();
  const chat = startChat(() => module, "C:/ext", { host });
  assert.equal(elements.headline!.textContent, "What should move?");
  assert.equal(body.className, "");
  chat.connection("idle");
  chat.connection("ok");
  await tick();
  assert.deepEqual(calls, ["listComps"]);
  assert.equal(elements["comp-label"]!.textContent, "Intro");
  assert.equal(elements.headline!.textContent, "What should move in Intro?");
  elements["comp-button"]!.click();
  const menu = elements["comp-menu"]!;
  assert.equal(menu.hidden, false);
  assert.deepEqual(
    menu.children.map((item) => item.className + ": " + item.textContent),
    ["item on: Active compIntro", "item: Intro1920×1080", "item: Outro1920×1080"]
  );
  menu.children[2]!.click();
  assert.equal(menu.hidden, true);
  assert.equal(elements.headline!.textContent, "What should move in Outro?");
  elements.prompt!.value = "fade out";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  assert.deepEqual(state.sent, ['fade out\n\nTarget comp: "Outro" (id 40).']);
  assert.equal(elements.thread!.children[0]!.textContent, "fade out");
});

function storageOf(initial: [string, string][] = []) {
  const map = new Map<string, string>(initial);
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value)
    }
  };
}

test("+ holds the attach actions and the starters; a starter inserts its phrase", async () => {
  const { module } = fakeRunner();
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements.prompt!.value = "the logo";
  elements["plus-button"]!.click();
  const popup = elements.popup!;
  assert.deepEqual(
    popup.children.map((item) => item.className + ": " + item.textContent),
    [
      "item: Reference image",
      "item: Current frame",
      "item: Selected layers",
      "hr: ",
      "item: Animate in",
      "item: Add an effect",
      "item: Build a scene",
      "item: Recreate an image",
      "item: Render a frame"
    ]
  );
  popup.children[4]!.click();
  assert.equal(elements.prompt!.value, "Animate in the logo");
  assert.equal(popup.hidden, true);
});

test("the settings pill shows Model · Level and its menu switches model and level", async () => {
  const { module, state } = fakeRunner();
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { map, storage } = storageOf([["ae-motion-agent.model", "claude-sonnet-5-5"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  assert.equal(state.configs[0]!.model, "claude-sonnet-5-5");
  const label = elements["settings-label"]!;
  assert.equal(label.textContent, "Sonnet");
  assert.equal(elements["settings-key"]!.hidden, true);
  elements["settings-button"]!.click();
  const popup = elements.popup!;
  assert.equal(popup.hidden, false);
  assert.equal(elements["settings-button"]!.getAttribute("aria-expanded"), "true");
  // [backend segments, hairline, four models, hairline, level row]
  assert.deepEqual(
    popup.children.map((item) => item.className),
    ["seg", "hr", "item", "item on", "item", "item dim", "hr", "lv"]
  );
  assert.deepEqual(
    popup.children.slice(2, 6).map((item) => item.textContent),
    ["Haiku 5.5", "Sonnet 5.5", "Opus 5.5", "Fable 5.1"]
  );
  popup.children[4]!.click();
  assert.deepEqual(state.models, ["claude-opus-5-5"]);
  assert.equal(map.get("ae-motion-agent.model"), "claude-opus-5-5");
  assert.equal(popup.hidden, true);
  assert.equal(label.textContent, "Opus");
  // Levels: five real buttons with aria-pressed; High, then High again for the default.
  elements["settings-button"]!.click();
  const levels = popup.children[7]!;
  assert.deepEqual(
    levels.children.map((button) => button.textContent),
    ["Low", "Med", "High", "XHigh", "Max"]
  );
  assert.deepEqual(
    levels.children.map((button) => button.tag),
    ["button", "button", "button", "button", "button"]
  );
  assert.equal(levels.children[2]!.getAttribute("aria-pressed"), "false");
  levels.children[2]!.click();
  assert.deepEqual(state.efforts, ["high"]);
  assert.equal(map.get("ae-motion-agent.effort"), "high");
  assert.equal(label.textContent, "Opus · High");
  elements["settings-button"]!.click();
  assert.equal(popup.children[7]!.children[2]!.className, "on");
  assert.equal(popup.children[7]!.children[2]!.getAttribute("aria-pressed"), "true");
  popup.children[7]!.children[2]!.click();
  assert.deepEqual(state.efforts, ["high", null]);
  assert.equal(label.textContent, "Opus");
  // Extra high keeps its full name on the pill.
  elements["settings-button"]!.click();
  popup.children[7]!.children[3]!.click();
  assert.equal(label.textContent, "Opus · Extra high");
  // While a reply is running every control is disabled.
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  elements["settings-button"]!.click();
  assert.equal(popup.children[3]!.disabled, true);
  assert.ok(popup.children[0]!.children.every((button) => button.disabled));
  assert.ok(popup.children[7]!.children.every((button) => button.disabled));
});

test("Escape and outside clicks close the settings menu", async () => {
  const { module } = fakeRunner();
  const { elements, documentListeners } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements["settings-button"]!.click();
  assert.equal(elements.popup!.hidden, false);
  documentListeners.get("keydown")!({ key: "Escape" });
  assert.equal(elements.popup!.hidden, true);
  assert.equal(elements["settings-button"]!.getAttribute("aria-expanded"), "false");
  elements["settings-button"]!.click();
  documentListeners.get("click")!({ target: new Node("body") });
  assert.equal(elements.popup!.hidden, true);
});

test("without agent.json the panel runs on the API key backend with subscription disabled; with agent.json both work", async () => {
  const standalone = fakeRunner(false);
  let page = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => standalone.module, "C:/ext", { host: fakeHost().host });
  await tick();
  assert.equal(
    page.elements["chat-note"]!.textContent,
    "",
    "chat stays enabled without agent.json"
  );
  assert.equal(page.elements.send!.disabled, false);
  assert.equal(page.elements["settings-key"]!.hidden, false);
  assert.equal(standalone.state.configs[0]!.backend, "api");
  page.elements["settings-button"]!.click();
  const segments = () => page.elements.popup!.children[0]!;
  assert.deepEqual(
    segments().children.map((button) => button.textContent + ":" + button.disabled),
    ["Subscription:true", "API key:false"]
  );
  assert.equal(segments().children[1]!.getAttribute("aria-pressed"), "true");
  segments().children[0]!.click();
  assert.deepEqual(standalone.state.backends, []);

  const { module, state } = fakeRunner(true);
  const { map, storage } = storageOf();
  page = setup();
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  const { elements } = page;
  elements.prompt!.value = "hello";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  assert.equal(elements.thread!.children.length, 2);
  elements["settings-button"]!.click();
  assert.equal(segments().children[1]!.disabled, false);
  segments().children[1]!.click();
  assert.deepEqual(state.backends, ["api"]);
  assert.equal(map.get("ae-motion-agent.backend"), "api");
  assert.equal(elements.thread!.children.length, 0);
  assert.equal(elements.start!.hidden, false);
  // The same agent continues (setBackend starts its own new conversation).
  assert.equal(state.disposed, 0);
  assert.equal(elements["settings-key"]!.hidden, false);
  assert.ok(elements["settings-key"]!.html[0]!.includes("<svg"));
  elements["settings-button"]!.click();
  assert.equal(segments().children[1]!.getAttribute("aria-pressed"), "true");
  // Switching back with an empty thread still switches and persists.
  segments().children[0]!.click();
  assert.deepEqual(state.backends, ["api", "subscription"]);
  assert.equal(map.get("ae-motion-agent.backend"), "subscription");
  assert.equal(elements["settings-key"]!.hidden, true);
});

test("the remembered backend is restored when available and falls back to api without agent.json", async () => {
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  for (const subscription of [true, false]) {
    const { module, state } = fakeRunner(subscription);
    setup();
    const { storage } = storageOf([["ae-motion-agent.backend", "subscription"]]);
    startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
    assert.equal(state.configs[0]!.backend, subscription ? undefined : "api");
  }
});

test("the settings pill is a named control and the old tool, model and thinking pills are gone", () => {
  const html = readFileSync("apps/ae-panel/src/ui/index.html", "utf8");
  assert.match(html, /id="settings-button"[^>]*aria-haspopup="true"/);
  assert.doesNotMatch(
    html,
    /tools-button|model-button|think-button|chat-size|long-note|id="details"/
  );
  assert.match(html, /id="status"[^>]*role="status"[^>]*aria-live="polite"/);
});

test("without a chosen model the pill names the model Claude Code reports", async () => {
  const { module, state } = fakeRunner();
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  assert.equal(elements["settings-label"]!.textContent, "Default");
  state.emit({ type: "started", sessionId: "s1", model: "claude-opus-5-5[1m]", provider: null });
  assert.equal(elements["settings-label"]!.textContent, "Opus");
  state.emit({ type: "started", sessionId: "s1", model: "some-new-model", provider: null });
  assert.equal(elements["settings-label"]!.textContent, "some-new-model");
});

test("+ attaches a reference, the current frame and selected layers as context", async () => {
  const { module, state } = fakeRunner();
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { host, calls } = fakeHost({
    comp: {
      id: 12,
      name: "Intro",
      currentFrame: 42,
      selectedLayers: [
        { id: 431, name: "Logo" },
        { id: 432, name: 'Title "A"' }
      ],
      selectedCount: 2
    }
  });
  startChat(() => module, "C:/ext", { host });
  const popup = elements.popup!;
  const plus = (index: number) => {
    elements["plus-button"]!.click();
    popup.children[index]!.click();
  };
  plus(0);
  plus(1);
  plus(2);
  await tick();
  assert.deepEqual(calls, ["panelContext:null", "panelContext:null"]);
  const chips = elements.attachments!;
  assert.equal(chips.hidden, false);
  assert.deepEqual(
    chips.children.map((chip) => chip.textContent),
    ["Reference · frame.png", "Frame 42", "2 layers"]
  );
  chips.children[1]!.children[1]!.click();
  assert.deepEqual(
    chips.children.map((chip) => chip.textContent),
    ["Reference · frame.png", "2 layers"]
  );
  elements.prompt!.value = "match this";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  assert.deepEqual(state.sent, [
    "match this\n\n" +
      "Reference image (Windows path for ae_compare_frames): C:\\Users\\me\\frame.png\n" +
      'Selected layers in comp "Intro" (id 12), in click order: "Logo" (id 431), "Title \\"A\\"" (id 432).'
  ]);
  assert.equal(chips.hidden, true);
  assert.equal(
    elements.thread!.children[0]!.textContent,
    "match thisReference · frame.png2 layers"
  );
});

test("+ explains when AE is busy or has no comp, and new conversation starts over", async () => {
  const { module, state } = fakeRunner();
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost(null).host });
  elements["plus-button"]!.click();
  elements.popup!.children[1]!.click();
  await tick();
  assert.equal(elements["chat-note"]!.hidden, false);
  assert.match(elements["chat-note"]!.textContent, /busy/);
  elements.prompt!.value = "hello";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  assert.equal(elements.start!.hidden, true);
  const stale = state.emit;
  elements["new-chat"]!.click();
  assert.equal(state.disposed, 1);
  assert.equal(state.configs.length, 2);
  assert.equal(elements.start!.hidden, false);
  assert.equal(elements.thread!.hidden, true);
  assert.equal(elements.thread!.children.length, 0);
  // Events from the old conversation no longer render.
  stale({ type: "assistant-text", text: "late" });
  assert.equal(elements.thread!.children.length, 0);
});

test("chat stays off with a clear note when the agent is not configured", async () => {
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(
    () => {
      throw new Error("The panel agent is not configured. Reinstall the panel from WSL.");
    },
    "C:/ext",
    { host: fakeHost().host }
  );
  assert.equal(elements["chat-note"]!.hidden, false);
  assert.match(
    elements["chat-note"]!.textContent,
    /Chat is off: The panel agent is not configured/
  );
  assert.equal(elements.send!.disabled, true);
  assert.equal(elements.prompt!.disabled, true);
  assert.equal(elements["settings-button"]!.disabled, true);
});

test("one activity line says what the assistant is doing, then becomes a summary", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements.prompt!.value = "pop the logo";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  const body = () => elements.thread!.children.at(-1)!.children[0]!;
  const status = () => body().children[0]?.children[0]?.textContent;
  assert.equal(status(), "Starting…");
  state.emit({ type: "activity", kind: "thinking", tool: null });
  assert.equal(status(), "Thinking…");
  state.emit({ type: "activity", kind: "tool", tool: "ae_apply_plan" });
  assert.equal(status(), "Writing the plan…");
  state.emit({ type: "tool-start", id: "a", name: "ae_apply_plan", intent: "Pop the logo" });
  assert.equal(status(), "Applying in After Effects…");
  state.emit({
    type: "tool-result",
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    id: "a",
    name: "ae_apply_plan",
    isError: false,
    status: "ok",
    warnings: ['Check: layer "Logo" (3) is mostly off-screen'],
    images: []
  });
  assert.equal(status(), "Thinking…");
  // Warnings and renders show only in the expanded list, never as their own lines.
  assert.deepEqual(
    body().children.map((node) => node.className),
    ["activity"]
  );
  state.emit({ type: "text-delta", text: "Done." });
  assert.equal(status(), "Writing…");
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  assert.equal(body().children[0]!.children[0]!.textContent, "Applied 1 plan");
  unload.forEach((listener) => listener());
});

test("the summary names inspections, plans, scenes and frames; no tools means no line", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  const result = (
    id: string,
    name: string,
    status: string | null,
    images: string[] = []
  ): AgentEvent => ({
    type: "tool-result",
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    id,
    name,
    isError: false,
    status,
    warnings: [],
    images
  });
  const run = (tools: [string, string | null, string[]?][]) => {
    elements.prompt!.value = "go";
    elements.composer!.listeners.get("submit")!({ preventDefault() {} });
    tools.forEach(([name, status, images], index) => {
      state.emit({ type: "tool-start", id: "t" + index, name, intent: "x" });
      state.emit(result("t" + index, name, status, images));
    });
    state.busy = false;
    state.emit({ type: "turn-end", ok: true, error: null });
    return elements.thread!.children.at(-1)!.children[0]!.children[0];
  };
  const first = run([
    ["ae_inspect_comp", null],
    ["ae_inspect_layers", null],
    ["ae_apply_plan", "ok"],
    ["ae_apply_plan", "partial"],
    ["ae_render_frame", null, ["a", "b"]],
    ["ae_compare_frames", null, ["c"]]
  ]);
  assert.equal(first!.children[0]!.textContent, "Inspected, applied 2 plans, checked 3 frames");
  assert.equal(
    run([
      ["ae_build_scene", "ok"],
      ["ae_undo_last", null]
    ])!.children[0]!.textContent,
    "Built a scene, looked up undo"
  );
  assert.equal(run([])?.className, undefined);
  unload.forEach((listener) => listener());
});

test("a long conversation puts an amber dot on New chat and says why", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  const button = elements["new-chat"]!;
  elements.prompt!.value = "hello";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "usage", context: 12000 });
  assert.equal(button.classList.contains("long-chat"), false);
  assert.equal(button.getAttribute("aria-label"), "New chat");
  state.emit({ type: "usage", context: 40000 });
  assert.equal(button.classList.contains("long-chat"), true);
  assert.equal(button.getAttribute("aria-label"), "New chat (long chat: each message costs more)");
  assert.equal(button.title, "New chat (long chat: each message costs more)");
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  button.click();
  assert.equal(state.disposed, 1);
  assert.equal(button.classList.contains("long-chat"), false);
  assert.equal(button.getAttribute("aria-label"), "New chat");
  unload.forEach((listener) => listener());
});

test("a stopped turn shows its unfinished step as failed, expanded and red", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "tool-start", id: "a", name: "ae_apply_plan", intent: "Slide in" });
  state.busy = false;
  state.emit({ type: "turn-end", ok: false, error: "The assistant stopped before finishing." });
  const activity = elements.thread!.children.at(-1)!.children[0]!.children[0]!;
  assert.equal(activity.children[0]!.className, "act failed");
  // The plan may still have finished in AE: "not finished", never "Applying".
  assert.equal(activity.children[0]!.textContent, "Not finished · Slide in");
  assert.equal(activity.children[0]!.children[0]!.getAttribute("aria-expanded"), "true");
  assert.equal(activity.children[1]!.children[0]!.className, "step failed");
  unload.forEach((listener) => listener());
});

test("the exit note says the assistant exited", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "exit", code: 1, detail: "boom" } as AgentEvent);
  assert.match(
    texts(elements.thread!.children.at(-1)!.children[0]!).join("|"),
    /error: The assistant exited: boom/
  );
  unload.forEach((listener) => listener());
});

test("layer names that AE could not give are retried at the next turn end", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { host } = fakeHost();
  let busy = true;
  host.layerNames = async (_compId, layerIds) =>
    busy ? null : Object.fromEntries(layerIds.map((id) => [id, "Layer " + id]));
  startChat(() => module, "C:/ext", { host });
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "tool-start", id: "b", name: "ae_apply_plan", intent: "Add" });
  state.emit({
    type: "tool-result",
    compId: 12,
    createdLayerIds: [5],
    changedLayerIds: [],
    undoSteps: 1,
    id: "b",
    name: "ae_apply_plan",
    isError: false,
    status: "ok",
    warnings: [],
    images: []
  });
  const body = elements.thread!.children.at(-1)!.children[0]!;
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  await tick();
  await tick();
  assert.equal(
    body.children.find((n) => n.className === "foot")!.textContent,
    "Changed 1 layer · Ctrl+Z to undo"
  );
  busy = false;
  elements.prompt!.value = "again";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  await tick();
  await tick();
  assert.equal(
    body.children.find((n) => n.className === "foot")!.textContent,
    "Changed Layer 5 (new) · Ctrl+Z to undo"
  );
  unload.forEach((listener) => listener());
});

test("a failed read step is named as failed, not with its success label", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "tool-start", id: "a", name: "ae_inspect_layers", intent: null });
  state.emit({
    type: "tool-result",
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    id: "a",
    name: "ae_inspect_layers",
    isError: true,
    status: "error",
    warnings: [],
    images: []
  });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  const activity = elements.thread!.children.at(-1)!.children[0]!.children[0]!;
  assert.equal(activity.children[0]!.className, "act failed");
  assert.match(activity.children[0]!.textContent!, /^Failed · /);
  unload.forEach((listener) => listener());
});

test("a name lookup still running when New chat is clicked does not reach the new chat", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { host } = fakeHost();
  let release: (value: null) => void = () => undefined;
  let lookups = 0;
  host.layerNames = () => {
    lookups++;
    return new Promise((resolve) => (release = resolve));
  };
  startChat(() => module, "C:/ext", { host });
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "tool-start", id: "b", name: "ae_apply_plan", intent: "Add" });
  state.emit({
    type: "tool-result",
    compId: 12,
    createdLayerIds: [5],
    changedLayerIds: [],
    undoSteps: 1,
    id: "b",
    name: "ae_apply_plan",
    isError: false,
    status: "ok",
    warnings: [],
    images: []
  });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  await tick();
  await tick();
  assert.equal(lookups, 1);
  elements["new-chat"]!.click();
  // AE answers "busy" for the old chat's lookup after the reset.
  release(null);
  await tick();
  // A turn in the new chat with no changes must not retry the old footer.
  elements.prompt!.value = "again";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  await tick();
  await tick();
  assert.equal(lookups, 1);
  unload.forEach((listener) => listener());
});

test("text written right before a tool call becomes that step's note, not the reply", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "text-delta", text: "Checking the " });
  state.emit({ type: "text-delta", text: "comp." });
  state.emit({ type: "assistant-text", text: "Checking the comp." });
  state.emit({ type: "tool-start", id: "a", name: "ae_inspect_comp", intent: null });
  state.emit({
    type: "tool-result",
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    id: "a",
    name: "ae_inspect_comp",
    isError: false,
    status: null,
    warnings: [],
    images: []
  });
  state.emit({ type: "assistant-text", text: "The comp has two layers." });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  const body = elements.thread!.children.at(-1)!.children[0]!;
  const replies = body.children.filter((node) => node.className === "reply");
  assert.deepEqual(
    replies.map((node) => node.textContent),
    ["The comp has two layers."]
  );
  const steps = body.children[0]!.children[1]!;
  assert.equal(steps.children[0]!.children[1]!.className, "n");
  assert.equal(steps.children[0]!.children[1]!.textContent, "Checking the comp.");
  unload.forEach((listener) => listener());
});

test("replies drop Markdown bold and list markers", async () => {
  const { plain } = await import("../../apps/ae-panel/src/ui/chat");
  assert.equal(
    plain("Done.\n\n- **Fade in:** 0 to 100.\n* item\nKeep 2 * 3 and a-b."),
    "Done.\n\nFade in: 0 to 100.\nitem\nKeep 2 * 3 and a-b."
  );
});

const ANTHROPIC_LIST: ModelList = {
  provider: "anthropic",
  label: "Anthropic",
  models: ["claude-fable-5-1", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  defaultModel: "claude-opus-5-5",
  effort: true,
  images: true
};
const MISTRAL_LIST: ModelList = {
  provider: "mistral",
  label: "Mistral",
  models: ["mistral-large-latest", "ministral-8b-latest"],
  defaultModel: "ministral-8b-latest",
  effort: false,
  images: true
};
function menuItems(popup: Node) {
  return popup.children.filter((child) => child.className.startsWith("item"));
}

test("an Anthropic key keeps the four Claude models and the level row enabled", async () => {
  const { module, state } = fakeRunner(true, ANTHROPIC_LIST);
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { storage } = storageOf([["ae-motion-agent.backend", "api"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  assert.equal(state.listModelsCalls, 1, "the list is fetched once per session");
  // The key-file default applies to the agent.
  assert.deepEqual(state.models, ["claude-opus-5-5"]);
  elements["settings-button"]!.click();
  const popup = elements.popup!;
  assert.deepEqual(
    popup.children.map((item) => item.className),
    ["seg", "hr", "item", "item", "item on", "item dim", "hr", "lv"]
  );
  assert.deepEqual(
    menuItems(popup).map((item) => item.textContent),
    ["Haiku 5.5", "Sonnet 5.5", "Opus 5.5", "Fable 5.1"]
  );
  assert.ok(popup.children[7]!.children.every((button) => !button.disabled));
  assert.equal(elements["settings-label"]!.textContent, "Opus");
});

test("a Mistral list shows its models with the default first, restores the stored choice and disables the level row", async () => {
  const { module, state } = fakeRunner(true, MISTRAL_LIST);
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { map, storage } = storageOf([
    ["ae-motion-agent.backend", "api"],
    ["ae-motion-agent.apiModel.mistral", "mistral-large-latest"]
  ]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  // The stored choice is in the list, so it is restored.
  assert.deepEqual(state.models, ["mistral-large-latest"]);
  elements["settings-button"]!.click();
  const popup = elements.popup!;
  const items = menuItems(popup);
  assert.deepEqual(
    items.map((item) => item.textContent),
    ["ministral-8b-latest", "mistral-large-latest"]
  );
  assert.equal(items[0]!.className, "item");
  assert.equal(items[1]!.className, "item on");
  assert.equal(items[0]!.disabled, false);
  // No effort setting on Mistral: the row is disabled, the pill has no level.
  const levels = popup.children[popup.children.length - 1]!;
  assert.equal(levels.className, "lv");
  assert.ok(levels.children.every((button) => button.disabled));
  assert.equal(elements["settings-label"]!.textContent, "mistral-large-latest");
  // Choosing another model stores it under the provider's key.
  items[0]!.click();
  assert.equal(map.get("ae-motion-agent.apiModel.mistral"), "ministral-8b-latest");
  assert.equal(elements["settings-label"]!.textContent, "ministral-8b-latest");
  // A stored choice the provider no longer lists falls back to its default.
  const gone = fakeRunner(true, MISTRAL_LIST);
  setup();
  const { map: map2, storage: storage2 } = storageOf([
    ["ae-motion-agent.backend", "api"],
    ["ae-motion-agent.apiModel.mistral", "gone-model"]
  ]);
  startChat(() => gone.module, "C:/ext", { host: fakeHost().host, storage: storage2 });
  await tick();
  assert.deepEqual(gone.state.models, ["ministral-8b-latest"]);
  assert.equal(map2.get("ae-motion-agent.apiModel.mistral"), "gone-model", "kept for later");
});

test("a list error adds one disabled item after the models it returned", async () => {
  const { module } = fakeRunner(true, {
    provider: "openrouter",
    label: "OpenRouter",
    models: ["openrouter/auto"],
    defaultModel: "openrouter/auto",
    effort: false,
    images: true,
    error: "OpenRouter refused the model list (HTTP 401: check the key)."
  });
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { storage } = storageOf([["ae-motion-agent.backend", "api"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  elements["settings-button"]!.click();
  const items = menuItems(elements.popup!);
  assert.deepEqual(
    items.map((item) => item.textContent + ":" + item.disabled),
    [
      "openrouter/auto:false",
      "Could not list models: OpenRouter refused the model list (HTTP 401: check the key).:true"
    ]
  );
  assert.equal(items[0]!.className, "item on");
});

test("an empty model list shows one disabled item naming panel:api-key", async () => {
  const { module } = fakeRunner(true, {
    provider: "groq",
    label: "Groq",
    models: [],
    defaultModel: null,
    effort: false,
    images: false
  });
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { storage } = storageOf([["ae-motion-agent.backend", "api"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  elements["settings-button"]!.click();
  const items = menuItems(elements.popup!);
  assert.deepEqual(
    items.map((item) => item.textContent + ":" + item.disabled),
    ["No model configured:true"]
  );
});

test("while the list loads the menu shows one disabled Loading models item", async () => {
  const { module, state } = fakeRunner(true, () => new Promise<ModelList>(() => {}));
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { storage } = storageOf([["ae-motion-agent.backend", "api"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  assert.equal(state.listModelsCalls, 1);
  elements["settings-button"]!.click();
  const items = menuItems(elements.popup!);
  assert.deepEqual(
    items.map((item) => item.textContent + ":" + item.disabled),
    ["Loading models…:true"]
  );
});

test("the pill cuts a long provider model id after the last slash and adds the level only when the provider takes effort", async () => {
  const longId = "openrouter/qwen/qwen3-235b-a22b-thinking-2507";
  const { module } = fakeRunner(true, {
    provider: "openrouter",
    label: "OpenRouter",
    models: [longId],
    defaultModel: longId,
    effort: true,
    images: true
  });
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  const { storage } = storageOf([
    ["ae-motion-agent.backend", "api"],
    ["ae-motion-agent.effort", "high"]
  ]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  assert.equal(elements["settings-label"]!.textContent, "qwen3-235b-a22b-thinking… · High");
  // A provider without an effort setting never shows the level.
  const noEffort = fakeRunner(true, MISTRAL_LIST);
  const page2 = setup();
  const { storage: storage2 } = storageOf([
    ["ae-motion-agent.backend", "api"],
    ["ae-motion-agent.effort", "high"]
  ]);
  startChat(() => noEffort.module, "C:/ext", { host: fakeHost().host, storage: storage2 });
  await tick();
  assert.equal(page2.elements["settings-label"]!.textContent, "ministral-8b-latest");
});

test("switching to the API key backend fetches the model list on each switch to it, then caches it", async () => {
  const { module, state } = fakeRunner(true, MISTRAL_LIST);
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  assert.equal(state.listModelsCalls, 0, "no fetch on the subscription backend");
  elements["settings-button"]!.click();
  elements.popup!.children[0]!.children[1]!.click();
  await tick();
  assert.equal(state.listModelsCalls, 1);
  elements["settings-button"]!.click();
  assert.equal(state.listModelsCalls, 1, "the cached list is reused");
  assert.deepEqual(
    menuItems(elements.popup!).map((item) => item.textContent),
    ["ministral-8b-latest", "mistral-large-latest"]
  );
  // Back to the subscription and to API key again: the key file may have
  // changed meanwhile, so the list is fetched afresh.
  elements.popup!.children[0]!.children[0]!.click();
  elements["settings-button"]!.click();
  elements.popup!.children[0]!.children[1]!.click();
  await tick();
  assert.equal(state.listModelsCalls, 2);
});

test("corrupt or unreadable agent.json falls back to API-key-only mode", async () => {
  const { module, state } = fakeRunner(true, MISTRAL_LIST);
  const corruptRunner = {
    ...module,
    readAgentConfig() {
      throw new SyntaxError("Unexpected token } in JSON");
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../apps/ae-panel/src/ui/chat");
  startChat(() => corruptRunner, "C:/ext", { host: fakeHost().host });
  await tick();
  assert.equal(elements["chat-note"]!.textContent, "", "chat stays enabled on corrupt agent.json");
  assert.equal(elements.send!.disabled, false);
  assert.equal(state.configs[0]!.backend, "api");
  elements["settings-button"]!.click();
  const segs = elements.popup!.children[0]!;
  assert.deepEqual(
    segs.children.map((button) => button.textContent + ":" + button.disabled),
    ["Subscription:true", "API key:false"]
  );
});
