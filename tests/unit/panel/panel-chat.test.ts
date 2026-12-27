import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import type { AgentEvent, ModelList } from "../../../apps/ae-panel/src/agent/runner";
import type { ChatHost, CompEntry, PanelContext } from "../../../apps/ae-panel/src/ui/chat";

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
  placeholder = "";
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
  scrollIntoView() {}
  style: Record<string, string> = {};
  getBoundingClientRect() {
    return { top: 400, bottom: 520 };
  }
  // Only what chat.ts asks for: ".class", ".class .class" and "tag, tag".
  querySelectorAll(selector: string): Node[] {
    const all = this.children.flatMap((child): Node[] => [child, ...child.querySelectorAll("*")]);
    if (selector === "*") return all;
    if (!selector.startsWith(".")) {
      const tags = selector.split(", ");
      return all.filter((node) => tags.includes(node.tag));
    }
    const [first, ...rest] = selector.split(" ");
    const hits = all.filter((node) => node.classList.contains(first!.slice(1)));
    return rest.length === 0 ? hits : hits.flatMap((node) => node.querySelectorAll(rest.join(" ")));
  }
  querySelector(selector: string): Node | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  click() {
    this.listeners.get("click")!({ stopPropagation() {}, target: this });
  }
}
const IDS = [
  "comp-button",
  "comp-label",
  "comp-menu",
  "more-button",
  "more-menu",
  "new-chat",
  "start",
  "headline",
  "thread",
  "composer",
  "approval",
  "approval-text",
  "approval-skip",
  "approval-apply",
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
  elements["more-menu"]!.hidden = true;
  elements.approval!.hidden = true;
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
  images: true
};
interface CodexFakeModel {
  id: string;
  name: string;
  efforts: string[];
  defaultEffort: string | null;
  isDefault: boolean;
}
interface CodexFake {
  // "native" detects a binary at startup; "wsl" reads the WSL fields of agent.json.
  mode?: "native" | "wsl";
  account?: () => Promise<{ signedIn: boolean; plan: string | null; error?: string }>;
  models?: () => Promise<{ models: CodexFakeModel[]; error?: string }>;
  login?: (openUrl: (url: string) => void) => {
    done: Promise<{ ok: boolean; error?: string }>;
    cancel: () => void;
  };
  logout?: () => Promise<{ ok: boolean; error?: string }>;
  // What Check again finds; defaults to the startup detection answer.
  detect?: () => string | null;
}
function fakeRunner(
  subscription = true,
  models?: ModelList | (() => Promise<ModelList>),
  codex?: CodexFake
) {
  const state = {
    backends: [] as string[],
    subscription,
    sent: [] as string[],
    configs: [] as {
      model: string | null;
      effort?: string | null;
      backend?: string;
      apiModel?: string | null;
      codexModel?: string | null;
    }[],
    models: [] as (string | null)[],
    efforts: [] as (string | null)[],
    listModelsCalls: 0,
    accountCalls: 0,
    codexModelCalls: 0,
    logins: [] as { openUrl: (url: string) => void; cancelled: boolean }[],
    logouts: 0,
    detected: [] as { nativeClaude?: string; nativeCodex?: string }[],
    cancelled: 0,
    disposed: 0,
    busy: false,
    emit: (_event: AgentEvent) => {},
    // "Ask before applying" (option 2B): the switch and the approval queue.
    ask: {
      on: false,
      saved: [] as boolean[],
      listener: null as ((pending: unknown) => void) | null,
      answered: [] as [string, boolean][]
    }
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
        model: null,
        ...(codex?.mode === "wsl"
          ? {
              codex: "/home/u/.local/bin/codex",
              codexHome: "/home/u/.cache/ae-motion-agent/codex"
            }
          : {})
      };
    },
    hasSubscriptionBackend: (cfg: { claude?: string }) => typeof cfg.claude === "string",
    readAskBeforeApplying: () => state.ask.on,
    saveAskBeforeApplying: (on: boolean) => {
      state.ask.on = on;
      state.ask.saved.push(on);
      return on;
    },
    onApproval: (listener: (pending: unknown) => void) => {
      state.ask.listener = listener;
      listener(null);
    },
    answerApproval: (id: string, apply: boolean) => {
      state.ask.answered.push([id, apply]);
      state.ask.listener?.(null);
    },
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
        codexModel?: string | null;
      },
      onEvent: (event: AgentEvent) => void
    ) => {
      state.configs.push(config);
      state.emit = onEvent;
      let model = config.model,
        apiModel = config.apiModel ?? null,
        codexModel = config.codexModel ?? null,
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
          return backend === "api" ? apiModel : backend === "chatgpt" ? codexModel : model;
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
          else if (backend === "chatgpt") codexModel = next;
          else model = next;
          state.models.push(next);
        },
        addDetected(found: { nativeClaude?: string; nativeCodex?: string }) {
          state.detected.push(found);
        },
        cancel() {
          state.cancelled++;
        },
        dispose() {
          state.disposed++;
        }
      };
    },
    ...(codex
      ? {
          codexMode: (cfg: { nativeCodex?: string; codex?: string }) =>
            typeof cfg.nativeCodex === "string" && cfg.nativeCodex
              ? "native"
              : codex.mode === "wsl" && typeof cfg.codex === "string"
                ? "wsl"
                : null,
          detectNativeCodex: () =>
            codex.detect?.() ??
            (codex.mode === "native" ? "C:\\Users\\me\\.local\\bin\\codex.exe" : null),
          codexAccount: () => {
            state.accountCalls++;
            return codex.account?.() ?? Promise.resolve({ signedIn: false, plan: null });
          },
          codexModels: () => {
            state.codexModelCalls++;
            return codex.models?.() ?? Promise.resolve({ models: [] });
          },
          codexLogin: (_cfg: unknown, openUrl: (url: string) => void) => {
            const entry = { openUrl, cancelled: false };
            state.logins.push(entry);
            const login = codex.login?.(openUrl) ?? {
              done: Promise.resolve({ ok: true }),
              cancel: () => {}
            };
            return {
              done: login.done,
              cancel: () => {
                entry.cancelled = true;
                login.cancel();
              }
            };
          },
          codexLogout: () => {
            state.logouts++;
            return codex.logout?.() ?? Promise.resolve({ ok: true });
          }
        }
      : {})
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
function fakeHost(
  context: PanelContext | null = null,
  options: {
    pickTemplate?: () => string | null;
    pickTemplateTarget?: (name: string) => string | null;
    previewTemplate?: (id: string) => Promise<{ compId: number; plans: number }>;
  } = {}
) {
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
    pickImage: (done) => done("C:\\Users\\me\\frame.png"),
    pickTemplate: (done) => {
      const path = options.pickTemplate?.() ?? null;
      if (path !== null) done(path);
    },
    pickTemplateTarget: options.pickTemplateTarget ?? (() => null),
    previewTemplate: options.previewTemplate ?? (() => Promise.resolve({ compId: 99, plans: 1 })),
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
// The row of an open menu whose text starts with `label`.
function rowOf(menu: Node, label: string): Node {
  const found = menu
    .querySelectorAll("button")
    .find((node) => node.classList.contains("item") && node.textContent.startsWith(label));
  assert.ok(found, "no row " + label + " in " + menu.textContent);
  return found;
}
type Elements = Record<string, Node>;
// Opens "⋯" and follows the named rows into its pages.
function openMore(elements: Elements, ...rows: string[]): Node {
  const menu = elements["more-menu"]!;
  if (menu.hidden) elements["more-button"]!.click();
  for (const row of rows) rowOf(menu, row).click();
  return menu;
}
const openKeyForm = (elements: Elements) => openMore(elements, "Account", "API key").children[2]!;
const back = (menu: Node) => menu.children[0]!.children[0]!.click();
// Opens the model pill's menu; its model rows.
function openModels(elements: Elements): Node[] {
  if (elements.popup!.hidden) elements["settings-button"]!.click();
  return menuItems(elements.popup!);
}
const levelsOf = (elements: Elements) => {
  const group = elements
    .popup!.querySelectorAll("div")
    .find((node) => node.getAttribute("aria-label") === "Thinking level");
  return group?.children ?? [];
};
const texts = (node: Node) =>
  node.children.map((child) => child.className + ": " + child.textContent);
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("chat sends requests and renders one activity line, the reply and one footer", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
    ["stopped: Stopped. A plan already sent to After Effects still completes there."]
  );
  unload.forEach((listener) => listener());
  assert.equal(state.disposed, 1);
});

test("comp pill, start screen and target comp context come from listComps", async () => {
  const { module, state } = fakeRunner();
  const { elements, body } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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

test("+ holds only the three attach actions", async () => {
  const { module } = fakeRunner();
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements.prompt!.value = "the logo";
  elements["plus-button"]!.click();
  const popup = elements.popup!;
  assert.deepEqual(
    popup.children.map((item) => item.className + ": " + item.textContent),
    ["item: Reference image", "item: Current frame", "item: Selected layers"]
  );
  popup.children[2]!.click();
  assert.equal(popup.hidden, true);
  assert.equal(elements.prompt!.value, "the logo", "attaching leaves the typed text alone");
});

test("the settings pill shows Model · Level and its menu switches model and level", async () => {
  const { module, state } = fakeRunner();
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { map, storage } = storageOf([["ae-motion-agent.model", "claude-sonnet-5-6"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  assert.equal(state.configs[0]!.model, "claude-sonnet-5-6");
  const label = elements["settings-label"]!;
  assert.equal(label.textContent, "Sonnet");
  assert.equal(elements["settings-key"]!.hidden, true);
  elements["settings-button"]!.click();
  const popup = elements.popup!;
  assert.equal(popup.hidden, false);
  assert.equal(elements["settings-button"]!.getAttribute("aria-expanded"), "true");
  // The models open at once, with thinking below them.
  const names = () => openModels(elements).map((item) => item.textContent);
  assert.deepEqual(names(), ["Haiku 5.5", "Sonnet 5.6", "Opus 5.6", "Fable 5.2Uses credits"]);
  assert.equal(openModels(elements)[1]!.className, "item on");
  assert.equal(openModels(elements)[3]!.className, "item dim");
  openModels(elements)[2]!.click();
  assert.deepEqual(state.models, ["claude-opus-5-6"]);
  assert.equal(map.get("ae-motion-agent.model"), "claude-opus-5-6");
  assert.equal(label.textContent, "Opus");
  // Choosing keeps the menu open, so thinking can follow.
  assert.equal(popup.hidden, false);
  assert.equal(openModels(elements)[2]!.className, "item on");
  assert.deepEqual(
    levelsOf(elements).map((button) => button.getAttribute("aria-label")),
    ["Low", "Medium", "High", "Extra high", "Max"]
  );
  const head = () => popup.querySelector(".think-head")!;
  const reset = () => head().children[2]!;
  assert.match(head().textContent, /Default/);
  assert.equal(reset().hidden, true);
  levelsOf(elements)[2]!.click();
  assert.deepEqual(state.efforts, ["high"]);
  assert.equal(map.get("ae-motion-agent.effort"), "high");
  assert.equal(label.textContent, "Opus · High");
  assert.match(head().textContent, /High/);
  // The bar fills up to the level; only the level itself is checked.
  assert.deepEqual(
    levelsOf(elements).map((button) => button.className + button.getAttribute("aria-checked")),
    ["onfalse", "onfalse", "ontrue", "false", "false"]
  );
  // Reset goes back to the model's default.
  assert.equal(reset().hidden, false);
  reset().click();
  assert.deepEqual(state.efforts, ["high", null]);
  assert.equal(map.get("ae-motion-agent.effort"), "");
  assert.equal(label.textContent, "Opus");
  assert.equal(reset().hidden, true);
  // Extra high keeps its full name on the pill.
  levelsOf(elements)[3]!.click();
  assert.equal(label.textContent, "Opus · Extra high");
  assert.equal(
    elements["settings-button"]!.title,
    "Model: Opus, thinking: Extra high",
    "a narrow panel hides the level, the tooltip keeps it"
  );
  // While a reply is running models, levels, Reset and the account are disabled.
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  assert.ok(openModels(elements).every((item) => item.disabled));
  assert.ok(levelsOf(elements).every((button) => button.disabled));
  assert.equal(reset().disabled, true);
  const account = openMore(elements, "Account");
  assert.equal(popup.hidden, true, "one menu at a time");
  assert.equal(rowOf(account, "Claude plan").disabled, true);
  assert.equal(rowOf(account, "API key").disabled, true);
});

test("the ⋯ menu holds two switches, instructions, skills, templates and the account", async () => {
  const { module } = fakeRunner(false);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements["more-button"]!.click();
  const menu = elements["more-menu"]!;
  assert.equal(menu.hidden, false);
  assert.equal(elements["more-button"]!.getAttribute("aria-expanded"), "true");
  assert.deepEqual(
    menu.children.map((node) => node.className + ": " + node.textContent),
    [
      "item switch-row: Ask before applying",
      "item switch-row: Allow expressions",
      "hr: ",
      "item drill: InstructionsOff",
      "item drill: SkillsOff",
      "item drill: TemplatesNone",
      "hr: ",
      "item drill: AccountAPI key"
    ]
  );
  elements["more-button"]!.click();
  assert.equal(menu.hidden, true);
  assert.equal(elements["more-button"]!.getAttribute("aria-expanded"), "false");
});

test("Escape and outside clicks close the settings menu", async () => {
  const { module } = fakeRunner();
  const { elements, documentListeners } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements["settings-button"]!.click();
  assert.equal(elements.popup!.hidden, false);
  documentListeners.get("keydown")!({ key: "Escape" });
  assert.equal(elements.popup!.hidden, true);
  assert.equal(elements["settings-button"]!.getAttribute("aria-expanded"), "false");
  elements["settings-button"]!.click();
  documentListeners.get("click")!({ target: new Node("body") });
  assert.equal(elements.popup!.hidden, true);
  // The same for "⋯", also from one of its pages.
  openMore(elements, "Skills");
  documentListeners.get("keydown")!({ key: "Escape" });
  assert.equal(elements["more-menu"]!.hidden, true);
  assert.equal(elements["more-button"]!.focused, 1);
  openMore(elements);
  documentListeners.get("click")!({ target: new Node("body") });
  assert.equal(elements["more-menu"]!.hidden, true);
});

test("without agent.json the panel runs on the API key backend with subscription disabled; with agent.json both work", async () => {
  const standalone = fakeRunner(false);
  let page = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const account = () => page.elements["more-menu"]!;
  openMore(page.elements, "Account");
  assert.deepEqual(
    menuItems(account()).map((button) => button.textContent + ":" + button.disabled),
    ["Claude planNot installed:false", "ChatGPT planNot installed:false", "API keyMistral:false"]
  );
  assert.equal(rowOf(account(), "API key").getAttribute("aria-checked"), "true");
  // Not installed opens the install page instead of switching.
  rowOf(account(), "Claude plan").click();
  assert.deepEqual(standalone.state.backends, []);
  assert.match(account().textContent, /Needs Claude Code\. Paste this in PowerShell/);
  assert.match(account().textContent, /irm https:\/\/claude\.ai\/install\.ps1 \| iex/);
  back(account());
  assert.match(account().textContent, /Switching starts a new chat/);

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
  openMore(elements, "Account");
  assert.match(account().textContent, /Switching starts a new chat/);
  assert.equal(rowOf(account(), "API key").disabled, false);
  rowOf(account(), "API key").click();
  assert.deepEqual(state.backends, ["api"]);
  assert.equal(map.get("ae-motion-agent.backend"), "api");
  assert.equal(elements.thread!.children.length, 0);
  assert.equal(elements.start!.hidden, false);
  // The same agent continues (setBackend starts its own new conversation).
  assert.equal(state.disposed, 0);
  assert.equal(elements["settings-key"]!.hidden, false);
  assert.ok(elements["settings-key"]!.html[0]!.includes("<svg"));
  // The switch goes on to the key form; Back shows the account.
  assert.match(account().children[0]!.textContent, /API key/);
  back(account());
  assert.equal(rowOf(account(), "API key").getAttribute("aria-checked"), "true");
  // Switching back with an empty thread still switches and persists.
  rowOf(account(), "Claude plan").click();
  assert.equal(rowOf(account(), "Claude plan").getAttribute("aria-checked"), "true");
  assert.deepEqual(state.backends, ["api", "subscription"]);
  assert.equal(map.get("ae-motion-agent.backend"), "subscription");
  assert.equal(elements["settings-key"]!.hidden, true);
});

test("the remembered backend is restored when available and falls back to api without agent.json", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  assert.match(html, /id="more-button"[^>]*aria-label="Settings"[^>]*aria-haspopup="true"/);
  assert.doesNotMatch(
    html,
    /tools-button|model-button|think-button|chat-size|long-note|id="details"/
  );
  assert.match(html, /id="status"[^>]*role="status"[^>]*aria-live="polite"/);
});

test("without a chosen model the pill names the model Claude Code reports", async () => {
  const { module, state } = fakeRunner();
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  assert.equal(elements["settings-label"]!.textContent, "Default");
  state.emit({ type: "started", sessionId: "s1", model: "claude-opus-5-6[1m]", provider: null });
  assert.equal(elements["settings-label"]!.textContent, "Opus");
  state.emit({ type: "started", sessionId: "s1", model: "some-new-model", provider: null });
  assert.equal(elements["settings-label"]!.textContent, "some-new-model");
});

test("+ attaches a reference, the current frame and selected layers as context", async () => {
  const { module, state } = fakeRunner();
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(
    () => {
      throw new Error(
        "The panel agent is not configured (agent.json is invalid). Reinstall the panel."
      );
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
    isError: status === "partial",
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

test("a partial plan is named as partly applied, and a test run as checked", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  const base = {
    type: "tool-result" as const,
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    warnings: [],
    images: []
  };
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  const run = (id: string, name: string, rest: object) => {
    state.emit({ type: "tool-start", id, name, intent: "Slide in" });
    state.emit({ ...base, id, name, isError: false, status: "ok", undoSteps: 0, ...rest });
  };
  run("dry", "ae_apply_plan", { dryRun: true });
  run("dry-scene", "ae_build_scene", { status: null, dryRun: true });
  // The server marks every result that is not ok as an error.
  run("part", "ae_apply_plan", {
    isError: true,
    status: "partial",
    undoSteps: 1,
    errorCode: "INVALID_VALUE",
    errorMessage: "The second operation failed.",
    partialChanges: true
  });
  run("fixed", "ae_apply_plan", { undoSteps: 1 });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  const activity = elements.thread!.children.at(-1)!.children[0]!.children[0]!;
  assert.equal(activity.children[0]!.textContent, "Checked 2 plans, applied 2 plans");
  const all = texts(activity).join("|");
  assert.match(all, /Checked · Slide in/);
  assert.match(all, /Partly applied · Slide in/);
  assert.match(all, /The second operation failed/);
  assert.doesNotMatch(all, /Not applied/);
  unload.forEach((listener) => listener());
});

test("a long conversation puts an amber dot on New chat and says why", async () => {
  const { module, state } = fakeRunner();
  const { elements, unload } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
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
  const { plain } = await import("../../../apps/ae-panel/src/ui/chat");
  assert.equal(
    plain("Done.\n\n- **Fade in:** 0 to 100.\n* item\nKeep 2 * 3 and a-b."),
    "Done.\n\nFade in: 0 to 100.\nitem\nKeep 2 * 3 and a-b."
  );
});

const ANTHROPIC_LIST: ModelList = {
  provider: "anthropic",
  label: "Anthropic",
  models: ["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6", "claude-fable-5-2"],
  defaultModel: "claude-opus-5-6",
  images: true
};
const MISTRAL_LIST: ModelList = {
  provider: "mistral",
  label: "Mistral",
  models: ["mistral-large-latest", "ministral-8b-latest"],
  defaultModel: "ministral-8b-latest",
  images: true
};
// A menu's rows; the model menu keeps its models in a list of their own.
function menuItems(popup: Node) {
  const list = popup.querySelector(".models") ?? popup;
  return list.children.filter((child) => child.className.startsWith("item"));
}

test("an Anthropic key keeps the four Claude models and the Thinking row enabled", async () => {
  const { module, state } = fakeRunner(true, ANTHROPIC_LIST);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { storage } = storageOf([["ae-motion-agent.backend", "api"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  assert.equal(state.listModelsCalls, 1, "the list is fetched once per session");
  // The key-file default applies to the agent.
  assert.deepEqual(state.models, ["claude-opus-5-6"]);
  // A key pays per use, so no model needs usage credits.
  assert.deepEqual(
    openModels(elements).map((item) => item.className + ": " + item.textContent),
    ["item: Haiku 5.5", "item: Sonnet 5.6", "item on: Opus 5.6", "item: Fable 5.2"]
  );
  assert.equal(levelsOf(elements).length, 5);
  assert.ok(levelsOf(elements).every((button) => !button.disabled));
  assert.equal(elements["settings-label"]!.textContent, "Opus");
});

test("a remembered earlier Claude model still starts, for the subscription and an Anthropic key", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const names = ["Haiku 5.5", "Sonnet 5.6", "Opus 5.6", "Fable 5.2"];

  const sub = fakeRunner();
  const subPage = setup();
  const subStore = storageOf([["ae-motion-agent.model", "claude-opus-5-5"]]);
  startChat(() => sub.module, "C:/ext", { host: fakeHost().host, storage: subStore.storage });
  assert.equal(sub.state.configs[0]!.model, "claude-opus-5-5");
  assert.equal(subPage.elements["settings-label"]!.textContent, "Opus 5.5");
  // The menu offers only the current models, so none of them is marked.
  const subItems = openModels(subPage.elements);
  assert.deepEqual(
    subItems.map((item) => item.children[0]!.textContent),
    names
  );
  assert.ok(subItems.every((item) => item.getAttribute("aria-checked") === "false"));
  assert.deepEqual(sub.state.models, [], "the saved choice is not switched");
  assert.equal(subStore.map.get("ae-motion-agent.model"), "claude-opus-5-5");

  const key = fakeRunner(true, ANTHROPIC_LIST);
  const keyPage = setup();
  const keyStore = storageOf([
    ["ae-motion-agent.backend", "api"],
    ["ae-motion-agent.apiModel.anthropic", "claude-opus-5-5"]
  ]);
  startChat(() => key.module, "C:/ext", { host: fakeHost().host, storage: keyStore.storage });
  await tick();
  assert.deepEqual(key.state.models, ["claude-opus-5-5"]);
  assert.equal(keyPage.elements["settings-label"]!.textContent, "Opus 5.5");
  assert.deepEqual(
    openModels(keyPage.elements).map((item) => item.textContent),
    names
  );
  // New chat starts on the remembered model too, now that the list is loaded.
  keyPage.elements["new-chat"]!.click();
  await tick();
  assert.equal(key.state.configs.at(-1)!.apiModel, "claude-opus-5-5");

  // A key file that names it, with nothing remembered.
  const file = fakeRunner(true, { ...ANTHROPIC_LIST, defaultModel: "claude-opus-5-5" });
  const filePage = setup();
  const fileStore = storageOf([["ae-motion-agent.backend", "api"]]);
  startChat(() => file.module, "C:/ext", { host: fakeHost().host, storage: fileStore.storage });
  await tick();
  assert.deepEqual(file.state.models, ["claude-opus-5-5"]);
  assert.equal(filePage.elements["settings-label"]!.textContent, "Opus 5.5");

  // An id that was never a Claude model falls back to the default.
  const gone = fakeRunner(true, ANTHROPIC_LIST);
  setup();
  const goneStore = storageOf([
    ["ae-motion-agent.backend", "api"],
    ["ae-motion-agent.apiModel.anthropic", "claude-opus-1"]
  ]);
  startChat(() => gone.module, "C:/ext", { host: fakeHost().host, storage: goneStore.storage });
  await tick();
  assert.deepEqual(gone.state.models, ["claude-opus-5-6"]);
});

test("a Mistral list shows its models with the default first, restores the stored choice and disables Thinking for non-thinking models", async () => {
  const { module, state } = fakeRunner(true, MISTRAL_LIST);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { map, storage } = storageOf([
    ["ae-motion-agent.backend", "api"],
    ["ae-motion-agent.apiModel.mistral", "mistral-large-latest"]
  ]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  // The stored choice is in the list, so it is restored.
  assert.deepEqual(state.models, ["mistral-large-latest"]);
  const items = openModels(elements);
  // Thinking says why there is nothing to choose.
  assert.equal(
    elements.popup!.querySelector(".think")!.textContent,
    "ThinkingNot supported by this model"
  );
  assert.deepEqual(levelsOf(elements), []);
  assert.deepEqual(
    items.map((item) => item.textContent),
    ["ministral-8b-latest", "mistral-large-latest"]
  );
  assert.equal(items[0]!.className, "item");
  assert.equal(items[1]!.className, "item on");
  assert.equal(items[0]!.disabled, false);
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
    images: true,
    error: "OpenRouter refused the model list (HTTP 401: check the key)."
  });
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { storage } = storageOf([["ae-motion-agent.backend", "api"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  const items = openModels(elements);
  assert.deepEqual(
    items.map((item) => item.textContent + ":" + item.disabled),
    [
      "openrouter/auto:false",
      "Could not list models: OpenRouter refused the model list (HTTP 401: check the key).:true"
    ]
  );
  assert.equal(items[0]!.className, "item on");
});

test("an empty model list shows one disabled item naming No model configured", async () => {
  const { module } = fakeRunner(true, {
    provider: "groq",
    label: "Groq",
    models: [],
    defaultModel: null,
    images: false
  });
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { storage } = storageOf([["ae-motion-agent.backend", "api"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  const items = openModels(elements);
  assert.deepEqual(
    items.map((item) => item.textContent + ":" + item.disabled),
    ["No model configured:true"]
  );
});

test("while the list loads the menu shows one disabled Loading models item", async () => {
  const { module, state } = fakeRunner(true, () => new Promise<ModelList>(() => {}));
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { storage } = storageOf([["ae-motion-agent.backend", "api"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  assert.equal(state.listModelsCalls, 1);
  const items = openModels(elements);
  assert.deepEqual(
    items.map((item) => item.textContent + ":" + item.disabled),
    ["Loading models…:true"]
  );
});

test("the pill cuts a long provider model id after the last slash and adds the level only when the model supports thinking", async () => {
  const longId = "openrouter/qwen/qwen3-235b-a22b-thinking-2507";
  const { module } = fakeRunner(true, {
    provider: "openrouter",
    label: "OpenRouter",
    models: [longId],
    defaultModel: longId,
    images: true
  });
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { storage } = storageOf([
    ["ae-motion-agent.backend", "api"],
    ["ae-motion-agent.effort", "high"]
  ]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  assert.equal(elements["settings-label"]!.textContent, "qwen3-235b-a22b-thinking… · High");
  // A non-thinking model never shows the level.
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  assert.equal(state.listModelsCalls, 0, "no fetch on the subscription backend");
  openMore(elements, "Account", "API key");
  await tick();
  assert.equal(state.listModelsCalls, 1);
  const items = openModels(elements);
  assert.equal(state.listModelsCalls, 1, "the cached list is reused");
  assert.deepEqual(
    items.map((item) => item.textContent),
    ["ministral-8b-latest", "mistral-large-latest"]
  );
  // Back to the subscription and to API key again: the key file may have
  // changed meanwhile, so the list is fetched afresh.
  openMore(elements, "Account", "Claude plan", "API key");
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
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => corruptRunner, "C:/ext", { host: fakeHost().host });
  await tick();
  assert.equal(elements["chat-note"]!.textContent, "", "chat stays enabled on corrupt agent.json");
  assert.equal(elements.send!.disabled, false);
  assert.equal(state.configs[0]!.backend, "api");
  const account = openMore(elements, "Account");
  // Not installed is offered, not disabled: a click opens the install page.
  assert.equal(rowOf(account, "Claude plan").disabled, false);
  assert.equal(rowOf(account, "API key").disabled, false);
  rowOf(account, "Claude plan").click();
  assert.match(account.textContent, /Needs Claude Code/);
  assert.deepEqual(state.backends, []);
});

test("slash commands filter, navigate with keyboard, open pages/levels, and send unknown text", async () => {
  const { module, state } = fakeRunner(true, ANTHROPIC_LIST);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  const input = elements.prompt!;
  const popup = elements.popup!;
  const fireInput = (val: string) => {
    input.value = val;
    input.listeners.get("input")?.({});
  };
  const fireKey = (key: string) => {
    let prevented = false;
    input.listeners.get("keydown")?.({
      key,
      shiftKey: false,
      preventDefault() {
        prevented = true;
      }
    });
    return prevented;
  };

  // "/" shows the 8 everyday commands, first highlighted.
  fireInput("/");
  assert.equal(popup.hidden, false);
  assert.deepEqual(
    popup.children.map((node) => node.children[0]!.textContent),
    ["/model", "/thinking", "/ask", "/frame", "/layers", "/comp", "/new", "/settings"]
  );
  assert.equal(popup.children[0]!.className, "item cmd on");

  // "/th" filters to /thinking; Enter opens the model menu.
  fireInput("/th");
  assert.equal(popup.children.length, 1);
  assert.match(popup.children[0]!.textContent, /\/thinking/);
  assert.equal(fireKey("Enter"), true);
  assert.equal(input.value, "");
  assert.equal(popup.hidden, false);
  assert.equal(levelsOf(elements).length, 5);

  // Escape closes popup.
  fireInput("/");
  assert.equal(popup.hidden, false);
  assert.equal(fireKey("Escape"), true);
  assert.equal(popup.hidden, true);

  // "/thinking " shows levels; ArrowDown + Tab picks Medium.
  fireInput("/thinking ");
  assert.equal(popup.hidden, false);
  assert.deepEqual(
    popup.children.map((c) => c.textContent),
    ["Low", "Medium", "High", "Extra high", "Max"]
  );
  fireKey("ArrowDown");
  assert.equal(popup.children[1]!.className, "item on");
  fireKey("Tab");
  assert.deepEqual(state.efforts, ["medium"]);
  assert.equal(popup.hidden, true);

  // Unknown slash text closes popup and sends as a normal message on Enter.
  fireInput("/unknown hello");
  assert.equal(popup.hidden, true);
  fireKey("Enter");
  assert.deepEqual(state.sent, ["/unknown hello"]);
});

test("key form saves atomically, handles errors without leaking key, removes via confirm, and locks start screen when missing", async () => {
  const FAKE_SECRET = "sk-FAKE-SECRET-NEVER-LEAK-98765";
  const { module, state } = fakeRunner(false, MISTRAL_LIST);
  let savedKey: string | null = null;
  let verifyShouldFail = true;
  const customRunner = {
    ...module,
    PROVIDERS: {
      mistral: { label: "Mistral", baseUrl: "https://api.mistral.ai/v1", keyOptional: false },
      custom: { label: "Other OpenAI-compatible server", baseUrl: null, keyOptional: true }
    },
    readKeyStatus: () => ({
      hasKey: savedKey !== null,
      provider: savedKey !== null ? ("mistral" as const) : null,
      label: savedKey !== null ? "Mistral" : null,
      baseUrl: savedKey !== null ? "https://api.mistral.ai/v1" : null,
      model: null
    }),
    readKeyFileBytes: () => (savedKey === null ? null : Buffer.from(savedKey, "utf8")),
    restoreKeyFileBytes: (bytes: Buffer | Uint8Array | null) => {
      savedKey = bytes === null ? null : Buffer.from(bytes).toString("utf8");
    },
    saveKeyFile: (input: { provider: string; key?: string | null }) => {
      savedKey = input.key ?? null;
      return {
        hasKey: true,
        provider: "mistral" as const,
        label: "Mistral",
        baseUrl: "https://api.mistral.ai/v1",
        model: null
      };
    },
    removeKeyFile: () => {
      savedKey = null;
    },
    listModels: async () => {
      state.listModelsCalls++;
      if (verifyShouldFail) {
        return {
          ...MISTRAL_LIST,
          error: "Mistral refused the model list (HTTP 401: check the key)."
        };
      }
      return MISTRAL_LIST;
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => customRunner, "C:/ext", { host: fakeHost().host });
  await tick();

  // Standalone with no key shows the start-screen key card and disables sending.
  assert.equal(elements.send!.disabled, true);
  assert.equal(elements.prompt!.disabled, true);
  assert.equal(elements["settings-label"]!.textContent, "No key");
  const card = elements.start!.children[0]!;
  assert.equal(card.className, "start-card");
  assert.equal(card.children[0]!.textContent, "Add an API key");

  // The provider list opens in place of the form inside the card, never in the
  // composer menu over it; picking a provider brings the form back.
  const firstWrap = card.children[1]!;
  firstWrap.children[0]!.click();
  assert.equal(elements.popup!.hidden, true);
  assert.match(card.children[1]!.className, /provider-list/);
  const mistralRow = card.children[1]!.children.find((c) => /Mistral/.test(c.textContent));
  assert.ok(mistralRow);
  mistralRow!.click();
  assert.equal(card.children[1], firstWrap);
  assert.match(firstWrap.children[0]!.textContent, /Mistral/);

  // Type key and click Save -> fails verification, keeps form open, never leaks key.
  const formWrap = card.children[1]!;
  const keyInput = formWrap.children[1]!;
  keyInput.value = FAKE_SECRET;
  keyInput.listeners.get("input")?.({});
  const saveBtn = formWrap.children[2]!.children[1]!;
  saveBtn.click();
  await tick();
  assert.equal(savedKey, null);
  assert.equal(elements.send!.disabled, true);
  const errNode = formWrap.children.find((c) => c.className === "form-error");
  assert.ok(errNode);
  assert.match(errNode!.textContent, /401/);
  assert.equal(errNode!.textContent.includes(FAKE_SECRET), false);

  // Now verification succeeds -> enables sending and restores start headline.
  verifyShouldFail = false;
  formWrap.children[3]!.children[1]!.click();
  await tick();
  assert.equal(elements.send!.disabled, false);
  assert.equal(elements.prompt!.disabled, false);
  assert.ok(
    elements.start!.children.some((c) => c.tag === "h1" && /What should move/.test(c.textContent))
  );

  // Open the key page -> key field shows fixed mask (not real key) and Remove uses inline confirm.
  const menuForm = openKeyForm(elements);
  const menuKeyInput = menuForm.children[1]!;
  assert.equal(menuKeyInput.value.includes(FAKE_SECRET), false);
  assert.equal(menuKeyInput.value, "••••••••••••••••••••");
  // Click Remove -> shows inline confirm row; confirm deletes key and returns to start card.
  menuForm.children[2]!.children[0]!.click();
  assert.equal(menuForm.children[2]!.children[0]!.textContent, "Remove key?");
  menuForm.children[2]!.children[3]!.click();
  assert.equal(savedKey, null);
  assert.equal(elements.send!.disabled, true);
});

test("instructions row shows On/Off and page saves or clears instructions", async () => {
  let savedInstr = "";
  const { module } = fakeRunner(true, ANTHROPIC_LIST);
  const instrRunner = {
    ...module,
    readInstructions: () => savedInstr,
    saveInstructions: (text: string) => {
      savedInstr = text.trim() ? text.slice(0, 4000) : "";
      return savedInstr;
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => instrRunner, "C:/ext", { host: fakeHost().host });

  const menu = openMore(elements);
  assert.match(rowOf(menu, "Instructions").textContent, /Off/);
  openMore(elements, "Instructions");
  const area = menu.children[1]!;
  area.value = "30 fps always.";
  area.listeners.get("input")?.({});
  assert.match(menu.children[0]!.textContent, /14 \/ 4000/);
  // Save
  menu.children[2]!.children[2]!.click();
  assert.equal(savedInstr, "30 fps always.");
  assert.equal(menu.hidden, true);

  // Reopen -> shows On; Clear -> resets to Off
  openMore(elements);
  assert.match(rowOf(menu, "Instructions").textContent, /On/);
  openMore(elements, "Instructions");
  menu.children[2]!.children[0]!.click();
  assert.equal(savedInstr, "");
  assert.match(rowOf(menu, "Instructions").textContent, /Off/);
});

test("Allow expressions switches in place, says when it applies and names the legacy engine", async () => {
  let saved = false;
  const { module } = fakeRunner(true, ANTHROPIC_LIST);
  const exprRunner = {
    ...module,
    readExpressions: () => saved,
    saveExpressions: (on: boolean) => {
      saved = on;
      return saved;
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => exprRunner, "C:/ext", {
    host: fakeHost({ comp: null, expressionEngine: "extendscript" }).host
  });

  const menu = openMore(elements);
  const row = () => rowOf(menu, "Allow expressions");
  assert.equal(row().getAttribute("role"), "menuitemcheckbox");
  assert.equal(row().getAttribute("aria-checked"), "false");
  const notes = () => menu.querySelectorAll(".menu-note").map((node) => node.textContent);
  assert.deepEqual(notes(), []);
  // The legacy-engine warning arrives with the panel context.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(notes().length, 1);
  assert.match(notes()[0]!, /legacy expression engine/);
  assert.equal(menu.querySelector(".menu-note")!.className, "menu-note warn");
  // Switching saves, keeps the menu open and says when it counts.
  row().click();
  assert.equal(saved, true);
  assert.equal(menu.hidden, false);
  assert.equal(row().getAttribute("aria-checked"), "true");
  assert.equal(notes()[0], "Applies from your next message.");
  row().click();
  assert.equal(saved, false);
  // Opened again, the timing note is gone and the warning stays.
  elements["more-button"]!.click();
  openMore(elements);
  assert.equal(notes().length, 1);
  assert.match(notes()[0]!, /legacy expression engine/);
});

test("skills row counts what is on and the page switches skills, shows problems and opens the folder", async () => {
  const skills = [
    { file: "a.md", name: "Lower thirds", description: "Name bars", on: true, problem: null },
    { file: "b.md", name: "Captions", description: "Word by word", on: false, problem: null },
    { file: "c.md", name: "c.md", description: "", on: false, problem: "Name missing" }
  ];
  let list: typeof skills = [];
  let opened = 0;
  const { module, state } = fakeRunner(true, ANTHROPIC_LIST);
  const skillRunner = {
    ...module,
    readSkills: () => list,
    saveSkillOn: (file: string, on: boolean) => {
      list = list.map((skill) => (skill.file === file ? { ...skill, on } : skill));
    },
    openSkillsFolder: () => void opened++
  };
  const { elements, unload } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => skillRunner, "C:/ext", { host: fakeHost().host });
  const popup = openMore(elements);
  assert.match(rowOf(popup, "Skills").textContent, /Off/);
  openMore(elements, "Skills");
  assert.equal(popup.children[1]!.textContent, "No skills yet");
  popup.children[3]!.children[0]!.click();
  assert.equal(opened, 1);

  // Files added in the folder show when the panel gets focus again.
  list = skills;
  for (const listener of unload) listener();
  const row = (index: number) => popup.children[index]!;
  assert.match(row(1).textContent, /Lower thirds.*Name bars/);
  assert.equal(row(1).getAttribute("aria-checked"), "true");
  assert.match(row(3).textContent, /Name missing/);
  row(2).click();
  assert.equal(row(2).getAttribute("aria-checked"), "true");
  row(3).click();
  assert.equal(row(3).getAttribute("aria-checked"), "false", "an unusable file stays off");
  row(0).children[0]!.click();
  assert.match(rowOf(popup, "Skills").textContent, /2 on/);
  assert.ok(state);
});

// One library row as the runner reports it; overrides shape the state under test.
function tpl(overrides: Record<string, unknown> = {}) {
  return {
    file: "pop-in.json",
    id: "pop-in",
    name: "Pop in",
    summary: "Grows past its size and settles back.",
    category: "entrance",
    status: "approved",
    origin: null as unknown,
    usesExpressions: false,
    problem: null as string | null,
    ...overrides
  };
}
// A page button by its label; the back arrow carries no text.
function pageButton(menu: Node, label: string): Node {
  const found = menu.querySelectorAll("button").find((node) => node.textContent === label);
  assert.ok(found, "no button " + label + " in " + menu.textContent);
  return found;
}
const templateRows = (menu: Node) =>
  menu.querySelectorAll("button").filter((node) => node.classList.contains("template"));
const notes = (menu: Node) =>
  menu.querySelectorAll("p").filter((node) => node.className.includes("menu-note"));

test("the templates row counts approved templates and the page lists drafts first, then by name", async () => {
  const entries = [
    tpl({ file: "zeta.json", id: "zeta", name: "Zeta" }),
    tpl({ file: "alpha.json", id: "alpha", name: "Alpha" }),
    tpl({
      file: "draft-b.json",
      id: "draft-b",
      name: "Beta draft",
      status: "draft",
      origin: { kind: "measured", layers: 3, comp: "Pricing" }
    }),
    tpl({ file: "draft-a.json", id: "draft-a", name: "Alpha draft", status: "draft" }),
    tpl({
      file: "broken.json",
      id: "broken",
      name: "broken.json",
      summary: "",
      status: null,
      problem: "Cannot be read"
    })
  ];
  const { module } = fakeRunner();
  const runner = { ...module, readTemplates: () => entries };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => runner, "C:/ext", { host: fakeHost().host });
  const menu = openMore(elements);
  // Two approved templates count; drafts and unusable files add nothing.
  assert.match(rowOf(menu, "Templates").textContent, /Templates2/);
  rowOf(menu, "Templates").click();
  // Drafts first by name, then the rest by name.
  assert.deepEqual(
    templateRows(menu).map((row) => row.getAttribute("data-template")),
    ["draft-a.json", "draft-b.json", "alpha.json", "broken.json", "zeta.json"]
  );
  const [draftA, draftB, alpha, broken] = templateRows(menu);
  // Each row keeps one line per text, with the full text as its tooltip.
  assert.equal(draftA!.className, "item template");
  assert.match(draftA!.textContent, /Alpha draftTo approve/);
  assert.equal(draftA!.title, "Alpha draft\nTo approve");
  assert.match(draftB!.textContent, /Beta draftTo approve/);
  assert.match(alpha!.textContent, /AlphaGrows past its size and settles back\./);
  assert.equal(alpha!.title, "Alpha\nGrows past its size and settles back.");
  assert.match(broken!.textContent, /broken\.jsonCannot be read/);
  // The yellow state lines carry the warn class the narrow layout keeps.
  const about = (row: Node) =>
    row.querySelectorAll("span").find((s) => s.className.includes("about"))!;
  assert.equal(about(draftA!).className, "about warn");
  assert.equal(about(alpha!).className, "about");
  assert.equal(about(broken!).className, "about warn");
  // The empty page says how to make the first template.
  const emptyRunner = { ...module, readTemplates: () => [] };
  const empty = setup();
  startChat(() => emptyRunner, "C:/ext", { host: fakeHost().host });
  const emptyMenu = openMore(empty.elements);
  assert.match(rowOf(emptyMenu, "Templates").textContent, /None/);
  rowOf(emptyMenu, "Templates").click();
  assert.deepEqual(
    emptyMenu.querySelectorAll("p").map((p) => p.className + ": " + p.textContent),
    [
      "skills-empty: No templates yet",
      "skills-empty: Select an animated layer and ask me to save it as a template."
    ]
  );
});

test("a draft approves only after a preview of the same file ran in this session", async () => {
  const draft = tpl({
    status: "draft",
    origin: { kind: "measured", layers: 3, comp: "Pricing" }
  });
  let list = [draft];
  const approved: string[] = [];
  let resolvePreview!: (value: { compId: number; plans: number }) => void;
  const previewPromise = new Promise<{ compId: number; plans: number }>((resolve) => {
    resolvePreview = resolve;
  });
  const { module } = fakeRunner();
  const runner = {
    ...module,
    readTemplates: () => list,
    approveTemplateFile: (id: string) => {
      approved.push(id);
      list = [{ ...draft, status: "approved" }];
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => runner, "C:/ext", {
    host: fakeHost(null, { previewTemplate: () => previewPromise }).host
  });
  const menu = openMore(elements, "Templates");
  rowOf(menu, "Pop in").click();
  // The page shows the name, the summary and the measured line.
  assert.equal(menu.children[0]!.children[1]!.textContent, "Pop in");
  assert.match(menu.textContent, /Grows past its size and settles back\./);
  assert.match(
    menu.textContent,
    /Measured from 3 layers in Pricing\. Preview it, then approve it so the AI can use it\./
  );
  // Approve waits for a preview; Preview is the blue button; no Export on a draft.
  assert.equal(pageButton(menu, "Approve").disabled, true);
  assert.equal(pageButton(menu, "Preview in AE").className, "pill save");
  assert.equal(
    menu.querySelectorAll("button").some((node) => node.textContent === "Export…"),
    false
  );
  pageButton(menu, "Preview in AE").click();
  assert.match(menu.textContent, /Making preview…/);
  assert.equal(pageButton(menu, "Approve").disabled, true);
  assert.equal(pageButton(menu, "Delete").disabled, true);
  resolvePreview({ compId: 99, plans: 2 });
  await tick();
  await tick();
  assert.match(menu.textContent, /Preview comp opened\. Ctrl\+Z ×2 removes it\./);
  // The preview unlockes Approve, which takes the blue button; Preview greys.
  assert.equal(pageButton(menu, "Approve").disabled, false);
  assert.equal(pageButton(menu, "Approve").className, "pill save");
  assert.equal(pageButton(menu, "Preview in AE").className, "pill");
  pageButton(menu, "Approve").click();
  assert.deepEqual(approved, ["pop-in"]);
  // Approved: Export appears, Approve is gone, Preview is blue again.
  assert.equal(pageButton(menu, "Export…").disabled, false);
  assert.equal(
    menu.querySelectorAll("button").some((node) => node.textContent === "Approve"),
    false
  );
  assert.equal(pageButton(menu, "Preview in AE").className, "pill save");
});

test("delete asks on the same page, and cancel keeps the template", async () => {
  let list = [tpl()];
  const deleted: string[] = [];
  const { module } = fakeRunner();
  const runner = {
    ...module,
    readTemplates: () => list,
    deleteTemplateFile: (file: string) => {
      deleted.push(file);
      list = [];
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => runner, "C:/ext", { host: fakeHost().host });
  const menu = openMore(elements, "Templates");
  rowOf(menu, "Pop in").click();
  pageButton(menu, "Delete").click();
  assert.match(menu.textContent, /Delete this template\?/);
  // Delete first, then Cancel.
  const labels = menu
    .querySelectorAll("button")
    .map((node) => node.textContent)
    .filter((text) => text === "Delete" || text === "Cancel");
  assert.deepEqual(labels, ["Delete", "Cancel"]);
  pageButton(menu, "Cancel").click();
  assert.equal(
    menu.textContent.includes("Delete this template?"),
    false,
    "cancel returns to the page"
  );
  assert.deepEqual(deleted, []);
  pageButton(menu, "Delete").click();
  pageButton(menu, "Delete").click();
  assert.deepEqual(deleted, ["pop-in.json"]);
  assert.match(menu.textContent, /No templates yet/);
});

test("import shows the library's refusal, a prefixed reason, or nothing on cancel", async () => {
  const libError = (message: string) => {
    const error = new Error(message);
    error.name = "TemplateLibraryError";
    return error;
  };
  let failure: Error | null = libError("This file is not a template.");
  const imported: string[] = [];
  let picked: string | null = "C:\\Templates\\pop-in.json";
  const { module } = fakeRunner();
  const runner = {
    ...module,
    readTemplates: () => [tpl()],
    importTemplateFile: (path: string) => {
      imported.push(path);
      if (failure !== null) throw failure;
      return tpl({ status: "draft" });
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => runner, "C:/ext", {
    host: fakeHost(null, { pickTemplate: () => picked }).host
  });
  const menu = openMore(elements, "Templates");
  const importBtn = pageButton(menu, "Import…");
  importBtn.click();
  assert.deepEqual(imported, ["C:\\Templates\\pop-in.json"]);
  assert.deepEqual(
    notes(menu).map((node) => node.textContent),
    ["This file is not a template."]
  );
  assert.equal(notes(menu)[0]!.getAttribute("role"), "status");
  failure = libError("You already have a template called Pop in.");
  pageButton(menu, "Import…").click();
  assert.deepEqual(
    notes(menu).map((node) => node.textContent),
    ["You already have a template called Pop in."]
  );
  failure = new Error("disk full");
  pageButton(menu, "Import…").click();
  assert.deepEqual(
    notes(menu).map((node) => node.textContent),
    ["Could not import: disk full."]
  );
  // Cancel picks nothing and changes nothing.
  picked = null;
  const before = imported.length;
  pageButton(menu, "Import…").click();
  assert.equal(imported.length, before);
  assert.deepEqual(
    notes(menu).map((node) => node.textContent),
    ["Could not import: disk full."]
  );
});

test("export writes where the user picked, and cancel exports nothing", async () => {
  const exported: [string, string][] = [];
  let failure: Error | null = null;
  let target: string | null = "C:\\Out\\pop-in.json";
  const { module } = fakeRunner();
  const runner = {
    ...module,
    readTemplates: () => [tpl()],
    exportTemplateFile: (id: string, path: string) => {
      exported.push([id, path]);
      if (failure !== null) throw failure;
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => runner, "C:/ext", {
    host: fakeHost(null, {
      pickTemplateTarget: (name) => {
        assert.equal(name, "pop-in", "the dialog suggests the template id");
        return target;
      }
    }).host
  });
  const menu = openMore(elements, "Templates");
  rowOf(menu, "Pop in").click();
  pageButton(menu, "Export…").click();
  assert.deepEqual(exported, [["pop-in", "C:\\Out\\pop-in.json"]]);
  assert.deepEqual(
    notes(menu).map((node) => node.textContent),
    ["Exported."]
  );
  failure = new Error("disk full.");
  pageButton(menu, "Export…").click();
  // One full stop, even when the reason already ends in one.
  assert.deepEqual(
    notes(menu).map((node) => node.textContent),
    ["Exported.", "Could not export: disk full."]
  );
  target = null;
  pageButton(menu, "Export…").click();
  assert.equal(exported.length, 2);
});

test("template buttons disable while the AI replies or a preview runs", async () => {
  const draft = tpl({ status: "draft" });
  let list = [draft, tpl({ file: "zeta.json", id: "zeta", name: "Zeta" })];
  let resolvePreview!: (value: { compId: number; plans: number }) => void;
  const previewPromise = new Promise<{ compId: number; plans: number }>((resolve) => {
    resolvePreview = resolve;
  });
  const { module, state } = fakeRunner();
  const runner = {
    ...module,
    readTemplates: () => list,
    importTemplateFile: () => tpl({ status: "draft" })
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => runner, "C:/ext", {
    host: fakeHost(null, { previewTemplate: () => previewPromise }).host
  });
  // While the AI replies, Preview, Approve, Delete and Import are disabled.
  state.busy = true;
  const menu = openMore(elements, "Templates");
  assert.equal(pageButton(menu, "Import…").disabled, true);
  rowOf(menu, "Pop in").click();
  assert.equal(pageButton(menu, "Preview in AE").disabled, true);
  assert.equal(pageButton(menu, "Approve").disabled, true);
  assert.equal(pageButton(menu, "Delete").disabled, true);
  // Export is a file write, not an AE call: it stays enabled on an approved page.
  back(menu);
  rowOf(menu, "Zeta").click();
  assert.equal(pageButton(menu, "Export…").disabled, false);
  assert.equal(pageButton(menu, "Preview in AE").disabled, true);
  state.busy = false;
  // A running preview disables the list's Import too, and leaving the page
  // mid-preview breaks nothing: the result never writes into the list.
  back(menu);
  rowOf(menu, "Pop in").click();
  pageButton(menu, "Preview in AE").click();
  back(menu);
  assert.equal(pageButton(menu, "Import…").disabled, true);
  resolvePreview({ compId: 99, plans: 1 });
  await tick();
  await tick();
  assert.equal(menu.textContent.includes("Preview comp opened"), false);
  assert.equal(pageButton(menu, "Import…").disabled, false);
  // The preview still counted for its file: Approve is unlocked on return.
  rowOf(menu, "Pop in").click();
  assert.equal(pageButton(menu, "Approve").disabled, false);
  // One plan reads without the ×N.
  pageButton(menu, "Preview in AE").click();
  await tick();
  await tick();
  assert.match(menu.textContent, /Preview comp opened\. Ctrl\+Z removes it\./);
});

test("a preview failure names the reason with one full stop", async () => {
  let rejectPreview!: (error: Error) => void;
  const previewPromise = new Promise<{ compId: number; plans: number }>((_, reject) => {
    rejectPreview = reject;
  });
  const { module } = fakeRunner();
  const runner = { ...module, readTemplates: () => [tpl()] };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => runner, "C:/ext", {
    host: fakeHost(null, { previewTemplate: () => previewPromise }).host
  });
  const menu = openMore(elements, "Templates");
  rowOf(menu, "Pop in").click();
  pageButton(menu, "Preview in AE").click();
  rejectPreview(new Error("After Effects is busy."));
  await tick();
  await tick();
  assert.deepEqual(
    notes(menu).map((node) => node.textContent),
    ["Could not make the preview: After Effects is busy."]
  );
  // The file was not previewed, so an approved template keeps its buttons.
  assert.equal(pageButton(menu, "Preview in AE").disabled, false);
});

test("a template that writes expressions waits for the Allow expressions setting", async () => {
  const { module } = fakeRunner();
  const runner = {
    ...module,
    readTemplates: () => [tpl({ status: "draft", usesExpressions: true })],
    readExpressions: () => false
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => runner, "C:/ext", { host: fakeHost().host });
  const menu = openMore(elements, "Templates");
  rowOf(menu, "Pop in").click();
  assert.deepEqual(
    notes(menu).map((node) => node.textContent),
    ["Turn on Allow expressions to use this template."]
  );
  assert.equal(pageButton(menu, "Preview in AE").disabled, true);
  assert.equal(pageButton(menu, "Approve").disabled, true);
  assert.equal(pageButton(menu, "Delete").disabled, false);
});

test("failed key check rolls back to previous key file bytes when one existed", async () => {
  const { module } = fakeRunner(false, ANTHROPIC_LIST);
  let storedBytes: Buffer | null = Buffer.from("PREVIOUS-KEY-BYTES", "utf8");
  const customRunner = {
    ...module,
    PROVIDERS: {
      anthropic: { label: "Anthropic", baseUrl: null, keyOptional: false },
      mistral: { label: "Mistral", baseUrl: "https://api.mistral.ai/v1", keyOptional: false }
    },
    readKeyStatus: () => ({
      hasKey: storedBytes !== null,
      provider: "anthropic" as const,
      label: "Anthropic",
      baseUrl: null,
      model: null
    }),
    readKeyFileBytes: () => storedBytes,
    restoreKeyFileBytes: (bytes: Buffer | Uint8Array | null) => {
      storedBytes = bytes === null ? null : Buffer.from(bytes);
    },
    saveKeyFile: (input: { key?: string | null }) => {
      storedBytes = Buffer.from(input.key ?? "", "utf8");
      return {
        hasKey: true,
        provider: "mistral" as const,
        label: "Mistral",
        baseUrl: "https://api.mistral.ai/v1",
        model: null
      };
    },
    listModels: async () => ({
      ...ANTHROPIC_LIST,
      error: "Mistral refused the model list (HTTP 401: check the key)."
    })
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => customRunner, "C:/ext", { host: fakeHost().host });
  await tick();

  const formWrap = openKeyForm(elements);
  const keyInput = formWrap.children[1]!;
  keyInput.value = "sk-FAKE-BAD-NEW-KEY";
  keyInput.listeners.get("input")?.({});
  formWrap.children[2]!.children[2]!.click();
  await tick();

  assert.equal(storedBytes?.toString("utf8"), "PREVIOUS-KEY-BYTES");
  assert.equal(elements["more-menu"]!.hidden, false);
  const errNode = formWrap.children.find((c) => c.className === "form-error");
  assert.ok(errNode && /401/.test(errNode.textContent));
});

test("the key form keeps a saved key only while the custom server stays the same", async () => {
  const MASK = "••••••••••••••••••••";
  const SERVER = "https://llm.example.com/v1";
  const saves: { baseUrl?: string | null; key?: string | null; keepExistingKey?: boolean }[] = [];
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const openForm = async () => {
    const { module } = fakeRunner(false, MISTRAL_LIST);
    const status = {
      hasKey: true,
      provider: "custom" as const,
      label: "Other server",
      baseUrl: SERVER,
      model: null
    };
    const customRunner = {
      ...module,
      PROVIDERS: { custom: { label: "Other server", baseUrl: null, keyOptional: true } },
      readKeyStatus: () => status,
      saveKeyFile: (input: (typeof saves)[number]) => {
        saves.push(input);
        return status;
      }
    };
    const { elements } = setup();
    startChat(() => customRunner, "C:/ext", { host: fakeHost().host });
    await tick();
    const form = openKeyForm(elements);
    const [, url, key, actions] = form.children;
    const type = (field: Node, value: string) => {
      field.value = value;
      field.listeners.get("input")!({});
    };
    return {
      url: url!,
      key: key!,
      type,
      save: async () => {
        actions!.children.find((child) => child.textContent === "Save")!.click();
        await tick();
        const { baseUrl, key: sent, keepExistingKey } = saves.at(-1)!;
        return { baseUrl, key: sent, keepExistingKey };
      }
    };
  };

  // Another server clears the mask; leaving the empty key field keeps it clear.
  const changed = await openForm();
  assert.equal(changed.url.value, SERVER);
  assert.equal(changed.key.value, MASK);
  changed.type(changed.url, "https://llm.example.org/v1");
  assert.equal(changed.key.value, "");
  assert.equal(changed.key.placeholder, "Key");
  changed.key.listeners.get("focus")!({});
  changed.key.listeners.get("blur")!({});
  assert.equal(changed.key.value, "");
  assert.deepEqual(await changed.save(), {
    baseUrl: "https://llm.example.org/v1",
    key: "",
    keepExistingKey: false
  });

  // The original server typed back restores the mask and keeps the key.
  const restored = await openForm();
  restored.type(restored.url, "https://llm.example.org/v1");
  restored.type(restored.url, SERVER);
  assert.equal(restored.key.value, MASK);
  assert.equal(restored.key.placeholder, "");
  assert.deepEqual(await restored.save(), { baseUrl: SERVER, key: "", keepExistingKey: true });

  // Another path on the same server keeps it as well.
  const path = await openForm();
  path.type(path.url, "https://llm.example.com/v2");
  assert.equal(path.key.value, MASK);
  assert.equal((await path.save()).keepExistingKey, true);

  // A key typed by hand survives URL edits and is the one sent.
  const typed = await openForm();
  typed.type(typed.key, "sk-FAKE-typed-key-12345");
  typed.type(typed.url, "https://llm.example.org/v1");
  assert.equal(typed.key.value, "sk-FAKE-typed-key-12345");
  assert.deepEqual(await typed.save(), {
    baseUrl: "https://llm.example.org/v1",
    key: "sk-FAKE-typed-key-12345",
    keepExistingKey: false
  });
});

test("switching model or provider resets stored thinking level when unsupported", async () => {
  const mixedList = {
    provider: "mistral" as const,
    label: "Mistral",
    models: ["magistral-medium-latest", "mistral-large-latest"],
    defaultModel: "magistral-medium-latest",
    images: false
  };
  const { module, state } = fakeRunner(false, mixedList);
  const { elements } = setup();
  const store = new Map<string, string>([["ae-motion-agent.effort", "on"]]);
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    }
  };
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();

  // magistral-medium-latest supports "on".
  assert.equal(state.configs[0]?.effort, "on");
  assert.equal(store.get("ae-motion-agent.effort"), "on");

  // Switch to mistral-large-latest (no thinking levels) -> resets stored effort to null.
  // It offers two named buttons instead of a bar.
  const models = openModels(elements);
  assert.deepEqual(
    levelsOf(elements).map((button) => button.textContent + button.getAttribute("aria-checked")),
    ["Ontrue", "Offfalse"]
  );
  models[1]!.click();
  assert.equal(state.efforts.at(-1), null);
  assert.equal(store.get("ae-motion-agent.effort"), "");
  assert.equal(elements["settings-label"]!.textContent, "mistral-large-latest");
});

test("removing API key on a visible thread disables sending and blocks submit", async () => {
  const { module, state } = fakeRunner(false, MISTRAL_LIST);
  let hasKey = true;
  const customRunner = {
    ...module,
    readKeyStatus: () => ({
      hasKey,
      provider: hasKey ? ("mistral" as const) : null,
      label: hasKey ? "Mistral" : null,
      baseUrl: hasKey ? "https://api.mistral.ai/v1" : null,
      model: null
    }),
    removeKeyFile: () => {
      hasKey = false;
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => customRunner, "C:/ext", { host: fakeHost().host });
  await tick();

  // Send one message so the thread is visible, then finish the turn so controls unlock.
  elements.prompt!.value = "Hello";
  elements.composer!.listeners.get("submit")?.({ preventDefault() {} });
  assert.equal(state.sent.length, 1);
  assert.equal(elements.thread!.hidden, false);
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });

  // Remove the key on the key page -> Remove -> confirm.
  const formWrap = openKeyForm(elements);
  formWrap.children[2]!.children[0]!.click();
  formWrap.children[2]!.children[3]!.click();

  assert.equal(hasKey, false);
  assert.equal(elements.send!.disabled, true);
  assert.equal(elements.prompt!.disabled, true);

  // Submitting directly while thread is visible does not send.
  elements.prompt!.value = "Should not send";
  elements.composer!.listeners.get("submit")?.({ preventDefault() {} });
  assert.equal(state.sent.length, 1);
});

test("native Claude Code enables the Claude plan without agent.json", async () => {
  const { module } = fakeRunner(false, MISTRAL_LIST);
  let capturedReady: (() => boolean) | undefined;
  const nativeRunner = {
    ...module,
    detectNativeClaude: () => "C:\\Users\\alice\\.local\\bin\\claude.exe",
    hasSubscriptionBackend: (cfg: { nativeClaude?: string; claude?: string }) =>
      typeof cfg.nativeClaude === "string" || typeof cfg.claude === "string",
    createAgent: (
      config: Parameters<typeof module.createAgent>[0] & { nativeClaude?: string },
      onEvent: Parameters<typeof module.createAgent>[1],
      _spawn?: unknown,
      _apiSpawn?: unknown,
      nativeOpts?: { isMcpHttpReady?: () => boolean }
    ) => {
      capturedReady = nativeOpts?.isMcpHttpReady;
      return module.createAgent(
        { ...config, backend: config.backend ?? (config.nativeClaude ? "subscription" : "api") },
        onEvent
      );
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => nativeRunner, "C:/ext", {
    host: fakeHost().host,
    isMcpHttpReady: () => true
  });
  await tick();

  assert.equal(capturedReady?.(), true);
  const where = (page: Elements) => rowOf(openMore(page, "Account"), "Claude plan").textContent;
  assert.equal(where(elements), "Claude planThrough Claude Code");
  // Native Claude Code can ask before applying.
  back(elements["more-menu"]!);
  assert.equal(rowOf(elements["more-menu"]!, "Ask before applying").disabled, false);

  // A WSL-only config shows the same row.
  const wsl = fakeRunner(true, MISTRAL_LIST);
  const wslSetup = setup();
  startChat(() => wsl.module, "C:/ext", { host: fakeHost().host });
  await tick();
  assert.equal(where(wslSetup.elements), "Claude planThrough Claude Code");
});

function findAll(root: Node, predicate: (node: Node) => boolean): Node[] {
  const out: Node[] = [];
  const walk = (node: Node) => {
    if (predicate(node)) out.push(node);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return out;
}

test("comp-choices card renders choices, validates Custom, sends message and retires on send", async () => {
  const { module, state } = fakeRunner(false, MISTRAL_LIST);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  await tick();

  elements.prompt!.value = "Create a comp";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({
    type: "comp-choices",
    matchComp: {
      id: 12,
      name: "Main Comp",
      width: 1920,
      height: 1080,
      frameRate: 30,
      durationSeconds: 10
    }
  });
  state.emit({ type: "assistant-text", text: "Choose your settings." });

  const thread = elements.thread!;
  const aiBody = thread.children.at(-1)!.children[0]!;
  // Card sits after the assistant text and is disabled while busy.
  assert.deepEqual(
    aiBody.children.map((node) => node.className),
    ["activity", "reply", "comp-card"]
  );
  const card = aiBody.children[2]!;
  const createBtn = findAll(card, (n) => n.classList.contains("create-btn"))[0]!;
  const pills = findAll(card, (n) => n.classList.contains("comp-pill"));
  assert.equal(createBtn.disabled, true);
  assert.equal(pills[0]!.disabled, true, "controls disabled while turn runs");

  // Turn ends: pills enable, Create stays disabled until all three rows are chosen.
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  assert.deepEqual(
    aiBody.children.map((node) => node.className),
    ["reply", "comp-card"]
  );
  assert.equal(pills[0]!.disabled, false);
  assert.equal(createBtn.disabled, true);

  const sameLink = findAll(card, (n) => n.classList.contains("same-link"))[0]!;
  assert.equal(sameLink.textContent, "Same as Main Comp (1920×1080, 30 fps, 10 s)");

  // Pick Size, Frame rate, Length -> Create enables.
  const pickPill = (label: string) => pills.find((p) => p.textContent === label)!;
  pickPill("1920×1080").click();
  assert.equal(pickPill("1920×1080").getAttribute("aria-pressed"), "true");
  assert.equal(createBtn.disabled, true);
  pickPill("30 fps").click();
  assert.equal(createBtn.disabled, true);
  pickPill("10 s").click();
  assert.equal(createBtn.disabled, false);

  // Switch to Custom…: Create disables until valid W and H (4..30000 integers).
  pickPill("Custom…").click();
  assert.equal(pickPill("1920×1080").getAttribute("aria-pressed"), "false");
  assert.equal(pickPill("Custom…").getAttribute("aria-pressed"), "true");
  const customBox = findAll(card, (n) => n.className === "comp-custom")[0]!;
  assert.equal(customBox.hidden, false);
  const [wInput, hInput] = findAll(customBox, (n) => n.tag === "input");
  assert.equal(createBtn.disabled, true);

  wInput!.value = "3";
  hInput!.value = "1080";
  wInput!.listeners.get("input")!({});
  assert.equal(createBtn.disabled, true, "rejects width < 4");

  wInput!.value = "30001";
  wInput!.listeners.get("input")!({});
  assert.equal(createBtn.disabled, true, "rejects width > 30000");

  wInput!.value = "1280.5";
  wInput!.listeners.get("input")!({});
  assert.equal(createBtn.disabled, true, "rejects non-integer");

  wInput!.value = "1280";
  hInput!.value = "720";
  hInput!.listeners.get("input")!({});
  assert.equal(createBtn.disabled, false, "accepts valid integer custom size");

  createBtn.click();
  assert.equal(state.sent.at(-1), "New comp: 1280×720, 30 fps, 10 s");
  assert.equal(
    findAll(thread, (n) => n.className === "comp-card").length,
    0,
    "card retires after Create comp"
  );
  assert.equal(thread.children.at(-2)!.className, "me");
  assert.equal(thread.children.at(-2)!.textContent, "New comp: 1280×720, 30 fps, 10 s");

  // Clicking "Same as" link sends matching message and retires card.
  state.emit({
    type: "comp-choices",
    matchComp: {
      id: 12,
      name: "Main Comp",
      width: 1920,
      height: 1080,
      frameRate: 30,
      durationSeconds: 10
    }
  });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  const card2 = findAll(thread, (n) => n.className === "comp-card")[0]!;
  findAll(card2, (n) => n.classList.contains("same-link"))[0]!.click();
  assert.equal(state.sent.at(-1), "New comp: same as Main Comp (1920×1080, 30 fps, 10 s)");
  assert.equal(findAll(thread, (n) => n.className === "comp-card").length, 0);

  // Without a match comp, "Same as" link is hidden; sending another message retires the card.
  state.emit({ type: "comp-choices", matchComp: null });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  const card3 = findAll(thread, (n) => n.className === "comp-card")[0]!;
  assert.equal(findAll(card3, (n) => n.classList.contains("same-link")).length, 0);
  elements.prompt!.value = "Actually 800x600 at 24fps for 4s";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  assert.equal(
    findAll(thread, (n) => n.className === "comp-card").length,
    0,
    "sending any other message retires the card"
  );
});

test("failed then successful apply shows one retried step with reason and '· 1 fixed'; final failure stays red", async () => {
  const { module, state } = fakeRunner(true);
  const { elements } = setup();
  const { startChat, formatFailureReason } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  await tick();

  // Direct reason formatting checks: mapped codes + safe first sentence, no secrets/paths/JSON.
  assert.equal(
    formatFailureReason("STALE_STATE", null, false),
    "AE changed since the last look. Nothing changed."
  );
  assert.equal(
    formatFailureReason("VALIDATION_FAILED", "operations[2].fontSize must be a number", false),
    "The plan had an invalid setting. operations[2].fontSize must be a number. Nothing changed."
  );
  // Checkpoint 19 run 4: comp and text in one project plan.
  assert.equal(
    formatFailureReason(
      "VALIDATION_FAILED",
      "createText needs a comp-targeted plan: apply createComp in a project plan first.",
      false
    ),
    "The comp has to exist before layers can go in it. Nothing changed."
  );
  assert.equal(
    formatFailureReason("FONT_MISSING", null, false),
    "That font is not installed under that name. Nothing changed."
  );
  assert.equal(
    formatFailureReason("LAYER_NOT_FOUND", null, true),
    "A layer it named no longer exists."
  );
  assert.equal(
    formatFailureReason("LAYER_LOCKED", null, false),
    "That layer is locked. Nothing changed."
  );
  assert.equal(
    formatFailureReason("HOST_EXCEPTION", "Could not set keyframe. Extra details here.", false),
    "Could not set keyframe. Nothing changed."
  );
  assert.equal(
    formatFailureReason("HOST_EXCEPTION", '{"code":"X"}', false),
    "Nothing changed.",
    "never shows raw JSON"
  );
  assert.equal(
    formatFailureReason("HOST_EXCEPTION", "Failed at C:\\Users\\alice\\file.aep", false),
    "Nothing changed.",
    "never shows file paths"
  );
  assert.equal(
    formatFailureReason("HOST_EXCEPTION", "Bad key sk-secret12345", false),
    "Nothing changed.",
    "never shows API keys"
  );
  assert.equal(
    formatFailureReason("VALIDATION_FAILED", "Failed at C:\\Users\\alice\\file.aep", false),
    "The plan had an invalid setting. Nothing changed.",
    "strips file paths even with a known error code"
  );
  assert.equal(
    formatFailureReason("VALIDATION_FAILED", "Bad key sk-secret12345", false),
    "The plan had an invalid setting. Nothing changed.",
    "strips API keys even with a known error code"
  );
  const longDetail = "x".repeat(220);
  const capped = formatFailureReason("VALIDATION_FAILED", longDetail, false);
  assert.ok(capped.startsWith("The plan had an invalid setting. "), "keeps plain reason first");
  assert.ok(capped.endsWith("… Nothing changed."), "caps long reason with ellipsis");
  assert.ok(capped.length <= 180, "capped reason stays bounded");

  // Turn 1: failed apply followed by successful apply -> retried step + "· 1 fixed".
  elements.prompt!.value = "Animate title";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "tool-start", id: "a1", name: "ae_apply_plan", intent: "Move title" });
  state.emit({
    type: "tool-result",
    id: "a1",
    name: "ae_apply_plan",
    isError: true,
    status: "error",
    warnings: [],
    images: [],
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    errorCode: "STALE_STATE",
    errorMessage: "Comp revision mismatch",
    partialChanges: false
  });
  state.emit({ type: "tool-start", id: "a2", name: "ae_apply_plan", intent: "Move title" });
  state.emit({
    type: "tool-result",
    id: "a2",
    name: "ae_apply_plan",
    isError: false,
    status: "ok",
    warnings: [],
    images: [],
    compId: 12,
    createdLayerIds: [],
    changedLayerIds: [5],
    undoSteps: 1
  });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });

  const thread = elements.thread!;
  const body1 = thread.children.at(-1)!.children[0]!;
  const actRow1 = body1.children[0]!.children[0]!;
  assert.equal(actRow1.className, "act done");
  assert.equal(actRow1.textContent, "Applied 1 plan · 1 fixed");
  const fixedSpan = findAll(actRow1, (n) => n.className === "fixed")[0]!;
  assert.equal(fixedSpan.textContent, " · 1 fixed");
  const steps1 = body1.children[0]!.children[1]!;
  assert.equal(steps1.hidden, true, "collapsed when fixed");
  const retriedStep = steps1.children[0]!;
  assert.equal(retriedStep.className, "step retried");
  assert.equal(retriedStep.children[0]!.textContent, "Not applied · Move title");
  assert.ok(
    retriedStep.children[0]!.html.some((h) => h.includes('stroke="currentColor"')),
    "retried step uses inline stroke SVG retry icon"
  );
  assert.equal(retriedStep.children[1]!.className, "r");
  assert.equal(
    retriedStep.children[1]!.textContent,
    "AE changed since the last look. Comp revision mismatch. Nothing changed."
  );

  // Turn 2: final failure with no later success -> stays red, expanded, with reason + "Nothing changed.".
  elements.prompt!.value = "Set font";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "tool-start", id: "b1", name: "ae_apply_plan", intent: "Change font" });
  state.emit({
    type: "tool-result",
    id: "b1",
    name: "ae_apply_plan",
    isError: true,
    status: "error",
    warnings: [],
    images: [],
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    errorCode: "FONT_MISSING",
    errorMessage: "Font missing",
    partialChanges: false
  });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });

  const body2 = thread.children.at(-1)!.children[0]!;
  const actRow2 = body2.children[0]!.children[0]!;
  assert.equal(actRow2.className, "act failed");
  assert.equal(actRow2.textContent, "Not applied (error) · Change font");
  const steps2 = body2.children[0]!.children[1]!;
  assert.equal(steps2.hidden, false, "final failure starts expanded");
  const failedStep = steps2.children[0]!;
  assert.equal(failedStep.className, "step failed");
  assert.equal(failedStep.children[1]!.className, "r");
  assert.equal(
    failedStep.children[1]!.textContent,
    "That font is not installed under that name. Font missing. Nothing changed."
  );
});

test("failed non-plan tools show a formatted reason and recover when retried in the same turn", async () => {
  const { module, state } = fakeRunner(true);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  await tick();

  // Turn 1: failed ae_build_scene without retry shows its reason and stays red.
  elements.prompt!.value = "Build a card";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "tool-start", id: "s1", name: "ae_build_scene", intent: null });
  state.emit({
    type: "tool-result",
    id: "s1",
    name: "ae_build_scene",
    isError: true,
    status: "error",
    warnings: [],
    images: [],
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    errorCode: "INVALID_VALUE",
    errorMessage: "elements[0].size must be positive.",
    partialChanges: false
  });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });

  const body1 = elements.thread!.children.at(-1)!.children[0]!;
  const act1 = body1.children[0]!;
  assert.equal(act1.children[0]!.className, "act failed");
  const step1 = act1.children[1]!.children[0]!;
  assert.equal(step1.className, "step failed");
  assert.equal(step1.children[1]!.className, "r");
  assert.equal(
    step1.children[1]!.textContent,
    "A value in the plan was out of range. elements[0].size must be positive. Nothing changed."
  );

  // Turn 2: failed ae_inspect_layers followed by a successful ae_inspect_layers becomes retried.
  elements.prompt!.value = "Inspect layers";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "tool-start", id: "i1", name: "ae_inspect_layers", intent: null });
  state.emit({
    type: "tool-result",
    id: "i1",
    name: "ae_inspect_layers",
    isError: true,
    status: "error",
    warnings: [],
    images: [],
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    errorCode: "LAYER_NOT_FOUND",
    errorMessage: "Layer 99 does not exist."
  });
  state.emit({ type: "tool-start", id: "i2", name: "ae_inspect_layers", intent: null });
  state.emit({
    type: "tool-result",
    id: "i2",
    name: "ae_inspect_layers",
    isError: false,
    status: "ok",
    warnings: [],
    images: [],
    compId: 12,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0
  });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });

  const body2 = elements.thread!.children.at(-1)!.children[0]!;
  const act2 = body2.children[0]!;
  assert.equal(act2.children[0]!.className, "act done");
  assert.equal(act2.children[0]!.textContent, "Inspected · 1 fixed");
  assert.equal(act2.children[1]!.hidden, true, "collapsed when recovered");
  assert.equal(act2.children[1]!.children[0]!.className, "step retried");
  assert.equal(
    act2.children[1]!.children[0]!.children[1]!.textContent,
    "A layer it named no longer exists. Layer 99 does not exist."
  );
});

test("a dry-run ae_apply_plan (undoSteps 0) does not mark earlier failed apply as retried", async () => {
  const { module, state } = fakeRunner(true);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  await tick();

  elements.prompt!.value = "Move layer";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "tool-start", id: "p1", name: "ae_apply_plan", intent: "Move" });
  state.emit({
    type: "tool-result",
    id: "p1",
    name: "ae_apply_plan",
    isError: true,
    status: "error",
    warnings: [],
    images: [],
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    errorCode: "VALIDATION_FAILED",
    errorMessage: "Bad op",
    partialChanges: false
  });
  // Dry run returns ok with undoSteps: 0.
  state.emit({ type: "tool-start", id: "p2", name: "ae_apply_plan", intent: "Dry run" });
  state.emit({
    type: "tool-result",
    id: "p2",
    name: "ae_apply_plan",
    isError: false,
    status: "ok",
    warnings: [],
    images: [],
    compId: 12,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0
  });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });

  const act = elements.thread!.children.at(-1)!.children[0]!.children[0]!;
  assert.equal(act.children[0]!.className, "act failed");
  assert.equal(act.children[1]!.children[0]!.className, "step failed");
});

test("turn-end does not steal focus from an open settings popup", async () => {
  const { module, state } = fakeRunner(true);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });

  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  // Open settings popup while busy.
  elements["settings-button"]!.click();
  assert.equal(elements.popup!.hidden, false);
  const focusedBefore = elements.prompt!.focused;

  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  assert.equal(elements.prompt!.focused, focusedBefore, "must not steal focus while popup is open");
});

test("in-flight key save does not overwrite the popup after navigating away, and masks list.error", async () => {
  const FAKE_SECRET = "sk-LIVE-SECRET-44444";
  let resolveModels: ((list: ModelList) => void) | null = null;
  const { module } = fakeRunner(false, () => new Promise<ModelList>((r) => (resolveModels = r)));
  let savedKey: string | null = "old-key";
  const customRunner = {
    ...module,
    PROVIDERS: {
      mistral: { label: "Mistral", baseUrl: "https://api.mistral.ai/v1", keyOptional: false }
    },
    readKeyStatus: () => ({
      hasKey: savedKey !== null,
      provider: savedKey !== null ? ("mistral" as const) : null,
      label: savedKey !== null ? "Mistral" : null,
      baseUrl: savedKey !== null ? "https://api.mistral.ai/v1" : null,
      model: null
    }),
    readKeyFileBytes: () => (savedKey === null ? null : Buffer.from(savedKey, "utf8")),
    restoreKeyFileBytes: (bytes: Buffer | Uint8Array | null) => {
      savedKey = bytes === null ? null : Buffer.from(bytes).toString("utf8");
    },
    saveKeyFile: (input: { key?: string | null }) => {
      savedKey = input.key ?? null;
      return {
        hasKey: true,
        provider: "mistral" as const,
        label: "Mistral",
        baseUrl: "https://api.mistral.ai/v1",
        model: null
      };
    },
    listModels: () => new Promise<ModelList>((r) => (resolveModels = r))
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => customRunner, "C:/ext", { host: fakeHost().host });
  resolveModels!(MISTRAL_LIST);
  await tick();

  // Open the key page and start saving a key.
  const formWrap = openKeyForm(elements);
  const keyInput = formWrap.children[1]!;
  keyInput.value = FAKE_SECRET;
  keyInput.listeners.get("input")?.({});
  formWrap.children[2]!.children[2]!.click();

  // Before listModels resolves, navigate Back, Back -> Instructions.
  const menu = elements["more-menu"]!;
  back(menu);
  back(menu);
  openMore(elements, "Instructions");
  assert.match(menu.children[0]!.textContent, /Instructions/);

  // listModels resolves: the menu must stay on Instructions, not jump to the models.
  resolveModels!(MISTRAL_LIST);
  await tick();
  assert.match(menu.children[0]!.textContent, /Instructions/);
  assert.equal(elements.popup!.hidden, true);

  // Now test list.error masking when the provider echoes the typed key.
  back(menu);
  const formWrap2 = openKeyForm(elements);
  const keyInput2 = formWrap2.children[1]!;
  keyInput2.value = FAKE_SECRET;
  keyInput2.listeners.get("input")?.({});
  formWrap2.children[2]!.children[2]!.click();
  resolveModels!({
    ...MISTRAL_LIST,
    error: "Invalid key " + FAKE_SECRET + " with Bearer tok-999"
  });
  await tick();
  const errNode = formWrap2.children.find((c) => c.className === "form-error");
  assert.ok(errNode);
  assert.equal(errNode!.textContent.includes(FAKE_SECRET), false, "typed key is masked");
  assert.equal(errNode!.textContent.includes("tok-999"), false, "Bearer token is masked");
  assert.ok(errNode!.textContent.includes("[key]"));
});

test("key form controls are disabled and guarded while busy", async () => {
  const { module } = fakeRunner(false, MISTRAL_LIST);
  let removeCalls = 0;
  let saveCalls = 0;
  const customRunner = {
    ...module,
    PROVIDERS: {
      mistral: { label: "Mistral", baseUrl: "https://api.mistral.ai/v1", keyOptional: false }
    },
    readKeyStatus: () => ({
      hasKey: true,
      provider: "mistral" as const,
      label: "Mistral",
      baseUrl: "https://api.mistral.ai/v1",
      model: null
    }),
    saveKeyFile: () => {
      saveCalls++;
      return {
        hasKey: true,
        provider: "mistral" as const,
        label: "Mistral",
        baseUrl: "https://api.mistral.ai/v1",
        model: null
      };
    },
    removeKeyFile: () => {
      removeCalls++;
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => customRunner, "C:/ext", { host: fakeHost().host });
  await tick();

  // Start a turn so agent.busy is true.
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });

  const formWrap = openKeyForm(elements);
  const provBtn = formWrap.children[0]!;
  const keyInput = formWrap.children[1]!;
  const removeBtn = formWrap.children[2]!.children[0]!;
  const saveBtn = formWrap.children[2]!.children[2]!;
  assert.equal(provBtn.disabled, true);
  assert.equal(keyInput.disabled, true);
  assert.equal(removeBtn.disabled, true);
  assert.equal(saveBtn.disabled, true);
  removeBtn.click();
  saveBtn.click();
  assert.equal(removeCalls, 0);
  assert.equal(saveCalls, 0);
});

test("removing key mid-thread and clicking New chat shows the start-screen key card", async () => {
  const { module, state } = fakeRunner(false, MISTRAL_LIST);
  let hasKey = true;
  const customRunner = {
    ...module,
    readKeyStatus: () => ({
      hasKey,
      provider: hasKey ? ("mistral" as const) : null,
      label: hasKey ? "Mistral" : null,
      baseUrl: hasKey ? "https://api.mistral.ai/v1" : null,
      model: null
    }),
    removeKeyFile: () => {
      hasKey = false;
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => customRunner, "C:/ext", { host: fakeHost().host });
  await tick();

  elements.prompt!.value = "hello";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });

  // Remove the key while thread is visible.
  const formWrap = openKeyForm(elements);
  formWrap.children[2]!.children[0]!.click();
  formWrap.children[2]!.children[3]!.click();

  // Click New chat -> start screen must show the Add an API key card.
  elements["new-chat"]!.click();
  assert.equal(elements.start!.hidden, false);
  assert.equal(elements.start!.children[0]!.className, "start-card");
  assert.equal(elements.start!.children[0]!.children[0]!.textContent, "Add an API key");
});

test("switching to API key with no saved key shows only the start-screen key card, not two forms", async () => {
  const { module } = fakeRunner(true, MISTRAL_LIST);
  const customRunner = {
    ...module,
    readKeyStatus: () => ({
      hasKey: false,
      provider: null,
      label: null,
      baseUrl: null,
      model: null
    })
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => customRunner, "C:/ext", { host: fakeHost().host });

  openMore(elements, "Account", "API key");

  assert.equal(elements.start!.children[0]!.className, "start-card");
  assert.equal(
    elements["more-menu"]!.hidden,
    true,
    "the menu stays closed when start-card key form is shown"
  );
});

test("model page refreshes in place when listModels arrives and never sits blank without a key", async () => {
  let resolveModels: ((list: ModelList) => void) | null = null;
  let hasKey = true;
  const { module } = fakeRunner(false, () => new Promise<ModelList>((r) => (resolveModels = r)));
  const customRunner = {
    ...module,
    readKeyStatus: () => ({
      hasKey,
      provider: hasKey ? ("mistral" as const) : null,
      label: hasKey ? "Mistral" : null,
      baseUrl: hasKey ? "https://api.mistral.ai/v1" : null,
      model: null
    }),
    removeKeyFile: () => {
      hasKey = false;
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => customRunner, "C:/ext", { host: fakeHost().host });

  // Open Model page while loading -> shows "Loading models…".
  assert.deepEqual(
    openModels(elements).map((i) => i.textContent),
    ["Loading models…"]
  );

  // Resolve listModels while Model page is still open -> refreshes in place with models.
  resolveModels!(MISTRAL_LIST);
  await tick();
  const items = menuItems(elements.popup!);
  assert.deepEqual(
    items.map((i) => i.textContent),
    ["ministral-8b-latest", "mistral-large-latest"]
  );
  // 12d: menuitemradio + aria-checked on model items.
  assert.equal(items[0]!.getAttribute("role"), "menuitemradio");
  assert.equal(items[0]!.getAttribute("aria-checked"), "true");
  assert.equal(items[1]!.getAttribute("aria-checked"), "false");

  // Without a key the model menu leads to the key form, never sits blank.
  const formWrap = openKeyForm(elements);
  formWrap.children[2]!.children[0]!.click();
  formWrap.children[2]!.children[3]!.click();
  assert.equal(elements["more-menu"]!.hidden, true);
  assert.deepEqual(
    openModels(elements).map((i) => i.textContent + ":" + i.disabled),
    ["Add an API key:false"]
  );
  openModels(elements)[0]!.click();
  assert.equal(elements.popup!.hidden, true);
  assert.match(elements["more-menu"]!.children[0]!.textContent, /API key/);
});

test("stop deduplicates lines, turn-end error is capped, async attachments drop after New chat, and thinking uses menuitemradio", async () => {
  const { module, state } = fakeRunner(true);
  const { elements } = setup();
  let resolveContext: ((ctx: PanelContext | null) => void) | null = null;
  const { host } = fakeHost();
  host.panelContext = () => new Promise<PanelContext | null>((r) => (resolveContext = r));
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host });

  // 12d: Thinking levels have role=menuitemradio and aria-checked.
  openModels(elements);
  assert.equal(levelsOf(elements)[0]!.getAttribute("role"), "menuitemradio");
  assert.equal(levelsOf(elements)[2]!.getAttribute("aria-checked"), "false");
  levelsOf(elements)[2]!.click(); // High
  assert.equal(levelsOf(elements)[2]!.getAttribute("aria-checked"), "true");
  elements["settings-button"]!.click();

  // 12a: Clicking Stop twice + turn-end ok:false produces only one stopped line.
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  elements.stop!.click();
  elements.stop!.click();
  assert.equal(state.cancelled, 1);
  state.busy = false;
  state.emit({ type: "turn-end", ok: false, error: "The assistant stopped before finishing." });
  const body1 = elements.thread!.children.at(-1)!.children[0]!;
  assert.deepEqual(
    body1.children.map((n) => n.className),
    ["stopped"]
  );

  // 12b: Long turn-end error is capped at 300 chars.
  elements.prompt!.value = "fail";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.busy = false;
  state.emit({ type: "turn-end", ok: false, error: "E".repeat(500) });
  const errLine = elements.thread!.children.at(-1)!.children[0]!.children[0]!;
  assert.equal(errLine.className, "error");
  assert.equal(errLine.textContent.length, 300);
  assert.ok(errLine.textContent.endsWith("…"));

  // 12c: attachContext started before New chat is dropped when it resolves after New chat.
  elements["plus-button"]!.click();
  elements.popup!.children[1]!.click(); // Current frame
  elements["new-chat"]!.click();
  resolveContext!({
    comp: { id: 12, name: "Intro", currentFrame: 10, selectedLayers: [], selectedCount: 0 }
  });
  await tick();
  assert.equal(elements.attachments!.children.length, 0);
  assert.equal(elements.attachments!.hidden, true);

  // 12c: attachImage handles arrayBuffer() rejection without unhandled rejection.
  const badFile = {
    type: "image/png",
    size: 100,
    name: "bad.png",
    arrayBuffer: () => Promise.reject(new Error("read failed"))
  };
  elements.composer!.listeners.get("drop")!({
    preventDefault() {},
    dataTransfer: { files: [badFile] }
  });
  await tick();
  assert.equal(elements["chat-note"]!.hidden, false);
  assert.match(elements["chat-note"]!.textContent, /Could not read the image/);
});

test("the Ask before applying row switches in place, the menu stays open, and /ask toggles it", async () => {
  // API-key backend: asking is available (WSL cannot ask, see the next test).
  const { module, state } = fakeRunner(false);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  const popup = elements.popup!;
  const menu = openMore(elements);
  const row = menu.children[0]!;
  assert.equal(row.getAttribute("role"), "menuitemcheckbox");
  assert.equal(row.getAttribute("aria-checked"), "false");
  assert.equal(row.children[0]!.textContent, "Ask before applying");
  assert.equal(row.disabled, false);
  // Toggled in place: the menu stays open and the switch follows.
  const marked = () => [
    elements["more-button"]!.classList.contains("asks"),
    elements["more-button"]!.getAttribute("aria-label"),
    elements["more-button"]!.title
  ];
  const quiet = [false, "Settings", "Settings"];
  const asking = [true, "Settings (asks before applying)", "Settings (asks before applying)"];
  assert.deepEqual(marked(), quiet);
  row.click();
  assert.deepEqual(state.ask.saved, [true]);
  assert.equal(menu.hidden, false);
  assert.equal(menu.children[0]!.getAttribute("aria-checked"), "true");
  assert.deepEqual(marked(), asking);
  menu.children[0]!.click();
  assert.deepEqual(state.ask.saved, [true, false]);
  assert.equal(menu.children[0]!.getAttribute("aria-checked"), "false");
  assert.deepEqual(marked(), quiet);
  // /ask toggles it too.
  const input = elements.prompt!;
  input.value = "/ask";
  input.listeners.get("input")?.({});
  assert.equal(popup.children.length, 1);
  assert.match(popup.children[0]!.textContent, /\/ask/);
  popup.children[0]!.click();
  assert.deepEqual(state.ask.saved, [true, false, true]);
  assert.equal(state.ask.on, true);
  assert.deepEqual(marked(), asking);
  // A saved choice marks the button from the start.
  const next = setup();
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  assert.ok(next.elements["more-button"]!.classList.contains("asks"));
});

test("a damaged settings file shows the write error and the switch keeps its real state", async () => {
  const { module, state } = fakeRunner(false);
  const message =
    "Settings file C:/data/settings.json is damaged (not a JSON object); nothing was changed. Fix or delete the file, then try again.";
  module.saveAskBeforeApplying = () => {
    throw new Error(message);
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  const popup = elements.popup!;
  const menu = openMore(elements);
  const row = menu.children[0]!;
  assert.equal(row.getAttribute("aria-checked"), "false");
  row.click();
  // The save threw: the menu re-rendered with the real state and the message.
  assert.deepEqual(state.ask.saved, [], "nothing was saved");
  assert.equal(menu.hidden, false);
  assert.equal(menu.children[0]!.getAttribute("aria-checked"), "false", "the switch did not flip");
  assert.equal(elements["more-button"]!.classList.contains("asks"), false);
  const note = menu.children.at(-1)!;
  assert.equal(note.className, "menu-note warn");
  assert.equal(note.textContent, message);
  // /ask shows the same message as a flash note instead of failing silently.
  const input = elements.prompt!;
  input.value = "/ask";
  input.listeners.get("input")?.({});
  assert.equal(popup.children.length, 1);
  popup.children[0]!.click();
  assert.equal(elements["chat-note"]!.hidden, false);
  assert.equal(elements["chat-note"]!.textContent, message);
});

test("with WSL Claude Code the Ask row is disabled, says what it needs and leaves no mark", async () => {
  // The default fake agent.json carries the WSL fields: the subscription
  // backend runs outside the panel and cannot ask.
  const { module, state } = fakeRunner();
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  // Turned on earlier, for example while an API key was in use.
  state.ask.on = true;
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  assert.equal(elements["more-button"]!.classList.contains("asks"), false);
  const row = openMore(elements).children[0]!;
  assert.equal(row.disabled, true);
  assert.equal(row.getAttribute("aria-checked"), "false");
  assert.match(row.textContent, /Needs Claude Code on Windows/);
  row.click();
  assert.deepEqual(state.ask.saved, [], "a WSL row cannot be switched");
});

test("a pending approval shows the Apply bar, the intent line and Waiting for you; Skip settles it", async () => {
  const { module, state } = fakeRunner(false);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  state.emit({ type: "tool-start", id: "t1", name: "ae_apply_plan", intent: "Slide the title" });
  state.ask.listener!({
    id: "ask-1",
    request: { tool: "ae_apply_plan", intent: "Slide the title", changes: 3 }
  });
  const bar = elements.approval!;
  assert.equal(bar.hidden, false);
  assert.equal(elements["approval-text"]!.textContent, "Apply 3 changes?");
  const body = () => elements.thread!.children.at(-1)!.children[0]!;
  // The plan's intent shows as a normal text line in the turn.
  assert.ok(body().children.some((node) => node.textContent === "Slide the title"));
  // The activity line waits for the user.
  assert.match(body().children[0]!.textContent, /Waiting for you/);
  // Apply takes focus when nothing else in the panel has focus.
  assert.ok(elements["approval-apply"]!.focused > 0);
  // Skip is a real button that settles the request as skipped; the bar clears.
  elements["approval-skip"]!.click();
  assert.deepEqual(state.ask.answered, [["ask-1", false]]);
  assert.equal(bar.hidden, true);
  // Apply settles true instead.
  state.ask.listener!({
    id: "ask-2",
    request: { tool: "ae_apply_plan", intent: "Dim the background", changes: 1 }
  });
  assert.equal(elements["approval-text"]!.textContent, "Apply 1 change?");
  elements["approval-apply"]!.click();
  assert.deepEqual(state.ask.answered, [
    ["ask-1", false],
    ["ask-2", true]
  ]);
  assert.equal(bar.hidden, true);
});

test("the bar asks Build N elements for scenes", async () => {
  const { module, state } = fakeRunner(false);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  state.ask.listener!({
    id: "ask-1",
    request: { tool: "ae_build_scene", intent: "Build scene Intro", changes: 5 }
  });
  assert.equal(elements["approval-text"]!.textContent, "Build 5 elements?");
  state.ask.listener!(null);
  state.ask.listener!({
    id: "ask-2",
    request: { tool: "ae_build_scene", intent: "Build scene Intro", changes: 1 }
  });
  assert.equal(elements["approval-text"]!.textContent, "Build 1 element?");
  state.ask.listener!(null);
  assert.equal(elements.approval!.hidden, true);
});

test("a declined plan step reads Not applied, is not red and counts as not applied", async () => {
  const { module, state } = fakeRunner(false);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements.prompt!.value = "slide the title";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  state.emit({ type: "tool-start", id: "t1", name: "ae_apply_plan", intent: "Slide the title" });
  state.emit({
    type: "tool-result",
    compId: null,
    createdLayerIds: [],
    changedLayerIds: [],
    undoSteps: 0,
    id: "t1",
    name: "ae_apply_plan",
    isError: false,
    status: "declined",
    warnings: [],
    images: []
  });
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  const body = elements.thread!.children.at(-1)!.children[0]!;
  const wrap = body.children[0]!;
  const act = wrap.children[0]!;
  // Not red: the activity row is a done row, and the summary says not applied.
  assert.equal(act.className, "act done");
  assert.match(act.textContent, /Not applied/);
  assert.doesNotMatch(act.textContent, /applied 1 plan/);
  // The step itself reads Not applied · <intent> with the close icon, not red.
  const steps = wrap.children[1]!;
  const step = steps.children[0]!;
  assert.equal(step.className, "step declined");
  assert.match(step.textContent, /Not applied · Slide the title/);
  // No Ctrl+Z footer: a declined plan is not an undo step.
  assert.doesNotMatch(body.textContent, /Ctrl\+Z/);
});

test("Stop and New chat while waiting settle the request as skipped and clear the bar", async () => {
  const { module, state } = fakeRunner(false);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  state.emit({ type: "tool-start", id: "t1", name: "ae_apply_plan", intent: "Slide the title" });
  state.ask.listener!({
    id: "ask-1",
    request: { tool: "ae_apply_plan", intent: "Slide the title", changes: 2 }
  });
  assert.equal(elements.approval!.hidden, false);
  elements.stop!.click();
  assert.deepEqual(state.ask.answered, [["ask-1", false]]);
  assert.equal(elements.approval!.hidden, true);
  // New chat settles a waiting request the same way.
  state.emit({ type: "tool-start", id: "t2", name: "ae_apply_plan", intent: "Dim it" });
  state.ask.listener!({
    id: "ask-2",
    request: { tool: "ae_apply_plan", intent: "Dim it", changes: 1 }
  });
  assert.equal(elements.approval!.hidden, false);
  elements["new-chat"]!.click();
  assert.deepEqual(state.ask.answered, [
    ["ask-1", false],
    ["ask-2", false]
  ]);
  assert.equal(elements.approval!.hidden, true);
});

// A key file whose provider and default model the test can change.
function keyedRunner(models: ModelList | (() => Promise<ModelList>), provider: string) {
  const { module, state } = fakeRunner(false, models);
  const key = { hasKey: true, provider, label: provider, baseUrl: null, model: null };
  return { runner: { ...module, readKeyStatus: () => ({ ...key }) }, state, key };
}
const MISTRAL_NO_DEFAULT: ModelList = { ...MISTRAL_LIST, defaultModel: null };

test("the remembered API model is used before the model list arrives, even while a reply runs", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  let arrive!: (list: ModelList) => void;
  const { runner, state } = keyedRunner(() => new Promise((r) => (arrive = r)), "mistral");
  const { elements } = setup();
  const { storage } = storageOf([["ae-motion-agent.apiModel.mistral", "mistral-large-latest"]]);
  startChat(() => runner, "C:/ext", { host: fakeHost().host, storage });
  assert.equal(state.configs[0]!.apiModel, "mistral-large-latest");
  state.busy = true;
  arrive(MISTRAL_NO_DEFAULT);
  await tick();
  assert.equal(elements["settings-label"]!.textContent, "mistral-large-latest");
});

test("a list that arrives during a reply still replaces a model the provider dropped", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  let arrive!: (list: ModelList) => void;
  const { runner, state } = keyedRunner(() => new Promise((r) => (arrive = r)), "mistral");
  const create = runner.createAgent;
  runner.createAgent = (config, onEvent) => {
    const agent = create(config, onEvent);
    const set = agent.setModel;
    agent.setModel = (next) => {
      if (state.busy) throw new Error("Change this after the current reply.");
      set(next);
    };
    return agent;
  };
  setup();
  const { storage } = storageOf([["ae-motion-agent.apiModel.mistral", "gone-model"]]);
  startChat(() => runner, "C:/ext", { host: fakeHost().host, storage });
  state.busy = true;
  arrive(MISTRAL_LIST);
  await tick();
  assert.deepEqual(state.models, []);
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  assert.deepEqual(state.models, ["ministral-8b-latest"]);
});

test("a failed model list keeps the remembered model, also for a new chat", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const failed = [
    { ...MISTRAL_LIST, models: ["ministral-8b-latest"], error: "Could not reach Mistral." },
    // The time limit answers without naming the provider.
    { provider: null, label: null, models: [], defaultModel: null, images: false, error: "Slow." }
  ];
  for (const list of failed) {
    const { runner, state } = keyedRunner(list, "mistral");
    const { elements } = setup();
    const { storage } = storageOf([["ae-motion-agent.apiModel.mistral", "mistral-large-latest"]]);
    startChat(() => runner, "C:/ext", { host: fakeHost().host, storage });
    await tick();
    assert.equal(elements["settings-label"]!.textContent, "mistral-large-latest");
    elements["new-chat"]!.click();
    await tick();
    assert.equal(state.configs.at(-1)!.apiModel, "mistral-large-latest");
    assert.equal(elements["settings-label"]!.textContent, "mistral-large-latest");
  }
});

test("switching the key to another provider drops the old provider's model", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  for (const [provider, expected, label] of [
    ["xai", null, "Default"],
    ["groq", "groq-model", "groq-model"]
  ] as const) {
    let list: ModelList = MISTRAL_NO_DEFAULT;
    const { runner, state, key } = keyedRunner(async () => list, "mistral");
    const { elements } = setup();
    const { storage } = storageOf([
      ["ae-motion-agent.apiModel.mistral", "mistral-large-latest"],
      ["ae-motion-agent.apiModel.groq", "groq-model"]
    ]);
    const withForm = {
      ...runner,
      PROVIDERS: { mistral: { label: "Mistral", baseUrl: "https://api.mistral.ai/v1" } },
      saveKeyFile: () => key
    };
    startChat(() => withForm, "C:/ext", { host: fakeHost().host, storage });
    await tick();
    state.emit({
      type: "started",
      sessionId: "s",
      model: "mistral-large-latest",
      provider: "mistral"
    });
    openKeyForm(elements);
    key.provider = provider;
    list = {
      provider,
      label: provider,
      models: ["groq-model", "x-1"],
      defaultModel: null,
      images: false
    };
    const isSave = (node: Node) => node.tag === "button" && node.textContent === "Save";
    findAll(elements["more-menu"]!, isSave)[0]!.click();
    await tick();
    assert.equal(state.models.at(-1), expected);
    assert.equal(elements["settings-label"]!.textContent, label);
  }
});

test("the old slash commands still open their page when typed", async () => {
  const { module, state } = fakeRunner(false);
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  await tick();
  const input = elements.prompt!;
  const run = (command: string) => {
    input.value = command;
    input.listeners.get("input")!({});
    const row = elements.popup!.children[0]!;
    assert.equal(row.children[0]!.textContent, command);
    row.click();
    assert.equal(elements.popup!.hidden, command !== "/model" && command !== "/thinking");
    return elements["more-menu"]!;
  };
  for (const [command, title] of [
    ["/account", "Account"],
    ["/backend", "Account"],
    ["/key", "API key"],
    ["/instructions", "Instructions"],
    ["/skills", "Skills"],
    ["/templates", "Templates"]
  ] as const) {
    const menu = run(command);
    assert.equal(menu.hidden, false);
    assert.equal(menu.children[0]!.children[1]!.textContent, title);
  }
  // Expressions are a switch now: the command shows it, it never flips it.
  for (const command of ["/expressions", "/settings"])
    assert.match(run(command).children[1]!.textContent, /Allow expressions/);
  run("/model");
  assert.equal(openModels(elements).length, 1);
  assert.deepEqual(state.backends, []);
});

test("a long model list gets a search field that keeps its text while choosing", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const models = Array.from({ length: 9 }, (_, i) => "lab/model-" + i);
  for (const [count, search] of [
    [8, false],
    [9, true]
  ] as const) {
    const { module, state } = fakeRunner(false, {
      ...MISTRAL_LIST,
      models: models.slice(0, count),
      defaultModel: models[0]!
    });
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host });
    await tick();
    const shown = () => openModels(elements).filter((row) => !row.hidden);
    assert.equal(shown().length, count);
    const field = () => elements.popup!.querySelector(".find");
    assert.equal(field() !== null, search);
    if (!search) continue;
    const type = (text: string) => {
      field()!.value = text;
      field()!.listeners.get("input")!({});
    };
    const none = () => elements.popup!.querySelector(".menu-note")!;
    assert.equal(none().hidden, true);
    type("nothing");
    assert.equal(shown().length, 0);
    assert.equal(none().hidden, false);
    type(" MODEL-4");
    assert.deepEqual(
      shown().map((row) => row.textContent),
      ["lab/model-4"]
    );
    // Enter picks the match and never sends the composer's text.
    elements.prompt!.value = "half a request";
    let prevented = false;
    field()!.listeners.get("keydown")!({ key: "Enter", preventDefault: () => (prevented = true) });
    assert.equal(prevented, true);
    assert.deepEqual(state.sent, []);
    assert.equal(state.models.at(-1), "lab/model-4");
    assert.equal(field()!.value, " MODEL-4");
    assert.equal(shown().length, 1);
    // A fresh menu starts with the whole list.
    elements["settings-button"]!.click();
    assert.equal(shown().length, 9);
  }
});

test("a key saved through /key on the Claude plan says so and switches to it", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  for (const error of ["Mistral refused the key.", undefined]) {
    const { module, state } = fakeRunner(true, { ...MISTRAL_LIST, ...(error ? { error } : {}) });
    const key = { hasKey: true, provider: "mistral", label: "Mistral", baseUrl: null, model: null };
    const { elements } = setup();
    const { map, storage } = storageOf();
    const runner = { ...module, readKeyStatus: () => key, saveKeyFile: () => key };
    startChat(() => runner, "C:/ext", { host: fakeHost().host, storage });
    const input = elements.prompt!;
    input.value = "/key";
    input.listeners.get("input")!({});
    elements.popup!.children[0]!.click();
    const menu = elements["more-menu"]!;
    assert.equal(menu.children[1]!.hidden, false);
    assert.match(menu.children[1]!.textContent, /Saving switches to this key/);
    assert.deepEqual(state.backends, [], "opening the page changes nothing");
    findAll(menu, (node) => node.tag === "button" && node.textContent === "Save")[0]!.click();
    await tick();
    if (error) {
      assert.deepEqual(state.backends, [], "a refused key never switches");
      assert.equal(menu.hidden, false);
      continue;
    }
    assert.deepEqual(state.backends, ["api"]);
    assert.equal(map.get("ae-motion-agent.backend"), "api");
    assert.equal(state.listModelsCalls, 1, "the list that checked the key is used");
    assert.equal(menu.hidden, true);
    assert.deepEqual(
      openModels(elements).map((row) => row.textContent),
      ["ministral-8b-latest", "mistral-large-latest"]
    );
  }
});

test("files dropped outside the composer never reach the browser", async () => {
  const { blockFileDrops } = await import("../../../apps/ae-panel/src/ui/drop-guard");
  const listeners = new Map<string, (event: unknown) => void>();
  blockFileDrops({
    addEventListener: (name: string, listener: (event: unknown) => void) =>
      void listeners.set(name, listener)
  } as unknown as Window);
  assert.deepEqual([...listeners.keys()], ["dragenter", "dragover", "drop"]);
  for (const [name, listener] of listeners) {
    const event = {
      type: name,
      defaultPrevented: false,
      dataTransfer: { dropEffect: "copy" },
      preventDefault() {
        this.defaultPrevented = true;
      }
    };
    listener(event);
    assert.equal(event.defaultPrevented, true);
    assert.equal(event.dataTransfer.dropEffect, "none");
    // The composer already took this one: its drop stays allowed.
    const taken = { ...event, defaultPrevented: true, dataTransfer: { dropEffect: "copy" } };
    listener(taken);
    assert.equal(taken.dataTransfer.dropEffect, "copy");
  }
  // The page installs it before anything that can fail, such as the chat.
  const page = readFileSync("apps/ae-panel/src/ui/index.ts", "utf8");
  const at = page.indexOf("blockFileDrops(window)");
  assert.ok(at > 0 && at < page.indexOf("startChat(requireNode"));
});

// ---- Stage 2: the Account page, the install pages and the ChatGPT sign-in.

const CODEX_MODEL_LIST = {
  models: [
    {
      id: "gpt-5.1-codex",
      name: "GPT 5.1 Codex",
      efforts: ["low", "medium", "high"],
      defaultEffort: "medium",
      isDefault: true
    },
    {
      id: "gpt-5.1-codex-mini",
      name: "GPT 5.1 Codex Mini",
      efforts: ["low", "high"],
      defaultEffort: "low",
      isDefault: false
    },
    { id: "codex-plain", name: "Plain", efforts: [], defaultEffort: null, isDefault: false }
  ]
};
const buttonWithText = (root: Node, text: string) =>
  findAll(root, (node) => node.tag === "button" && node.textContent === text)[0];

test("the Account page shows every ChatGPT row state and switches when signed in", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  // Not installed: the row opens the Codex install page.
  {
    const { module, state } = fakeRunner(true);
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host });
    const menu = openMore(elements, "Account");
    assert.equal(rowOf(menu, "ChatGPT plan").textContent, "ChatGPT planNot installed");
    rowOf(menu, "ChatGPT plan").click();
    assert.deepEqual(state.backends, []);
    assert.match(menu.textContent, /Needs Codex, OpenAI's free app\. Paste this in PowerShell:/);
  }
  // Installed, first open: "Checking…", then the read answer replaces it.
  {
    const { module, state } = fakeRunner(true, undefined, {
      mode: "native",
      account: () => Promise.resolve({ signedIn: false, plan: null })
    });
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host });
    const menu = openMore(elements, "Account");
    assert.equal(rowOf(menu, "ChatGPT plan").textContent, "ChatGPT planChecking…");
    await tick();
    assert.equal(rowOf(menu, "ChatGPT plan").textContent, "ChatGPT planNot signed in");
    assert.equal(state.accountCalls, 1);
    // Not signed in: a click opens the sign-in page.
    rowOf(menu, "ChatGPT plan").click();
    assert.match(menu.textContent, /Uses your own ChatGPT account through Codex\./);
  }
  // Signed in with a known plan: capitalised, and a click switches the backend.
  {
    const { module, state } = fakeRunner(true, undefined, {
      mode: "native",
      account: () => Promise.resolve({ signedIn: true, plan: "plus" })
    });
    const { map, storage } = storageOf();
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
    const menu = openMore(elements, "Account");
    await tick();
    assert.equal(rowOf(menu, "ChatGPT plan").textContent, "ChatGPT planPlus, through Codex");
    rowOf(menu, "ChatGPT plan").click();
    assert.deepEqual(state.backends, ["chatgpt"]);
    assert.equal(map.get("ae-motion-agent.backend"), "chatgpt");
    // Signed in shows the sign-out pill.
    assert.ok(buttonWithText(menu, "Sign out of ChatGPT"));
  }
  // Signed in with an unknown plan: just "Through Codex".
  {
    const { module } = fakeRunner(true, undefined, {
      mode: "native",
      account: () => Promise.resolve({ signedIn: true, plan: null })
    });
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host });
    const menu = openMore(elements, "Account");
    await tick();
    assert.equal(rowOf(menu, "ChatGPT plan").textContent, "ChatGPT planThrough Codex");
  }
  // An error shows as the row's warning and a click opens the sign-in page.
  {
    const { module, state } = fakeRunner(true, undefined, {
      mode: "native",
      account: () => Promise.resolve({ signedIn: false, plan: null, error: "Codex stopped." })
    });
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host });
    const menu = openMore(elements, "Account");
    await tick();
    const row = rowOf(menu, "ChatGPT plan");
    assert.equal(row.textContent, "ChatGPT planCodex stopped.");
    assert.match(row.querySelector(".about")!.className, /warn/);
    row.click();
    assert.deepEqual(state.backends, []);
    assert.match(menu.textContent, /Uses your own ChatGPT account through Codex\./);
  }
});

test("the Claude install page copies the command and Check again finds Claude Code", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { module, state } = fakeRunner(false);
  let found: string | null = null;
  const runner = {
    ...module,
    detectNativeClaude: () => found,
    hasSubscriptionBackend: (cfg: { nativeClaude?: string; claude?: string }) =>
      typeof cfg.nativeClaude === "string" || typeof cfg.claude === "string"
  };
  const { elements } = setup();
  const copied: string[] = [];
  (globalThis.document as unknown as { execCommand?: (command: string) => boolean }).execCommand = (
    command
  ) => {
    copied.push(command);
    return true;
  };
  startChat(() => runner, "C:/ext", { host: fakeHost().host });
  const menu = openMore(elements, "Account");
  rowOf(menu, "Claude plan").click();
  // Both instruction texts are rendered; CSS shows one per width.
  assert.match(
    menu.textContent,
    /Needs Claude Code\. Paste this in PowerShell, then run claude once to sign in:/
  );
  assert.match(
    menu.textContent,
    /Needs Claude Code\. Copy the command into PowerShell, then run claude once to sign in\./
  );
  assert.match(menu.textContent, /irm https:\/\/claude\.ai\/install\.ps1 \| iex/);
  // Copy puts the command on the clipboard and says so for 2 s.
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const copy = buttonWithText(menu, "Copy")!;
    copy.click();
    assert.equal(copied.length, 1);
    assert.equal(copy.textContent, "Copied");
    mock.timers.tick(2000);
    assert.equal(copy.textContent, "Copy");
  } finally {
    mock.timers.reset();
  }
  // Check again finds nothing yet.
  const check = buttonWithText(menu, "Check again")!;
  check.click();
  const note = findAll(menu, (node) => node.textContent === "Not found yet.")[0]!;
  assert.equal(note.hidden, false);
  assert.deepEqual(state.detected, []);
  // Found: the agent learns it and the Account page offers the plan.
  found = "C:\\Users\\me\\.local\\bin\\claude.exe";
  check.click();
  assert.deepEqual(state.detected, [{ nativeClaude: "C:\\Users\\me\\.local\\bin\\claude.exe" }]);
  assert.equal(rowOf(menu, "Claude plan").textContent, "Claude planThrough Claude Code");
  assert.match(menu.textContent, /Switching starts a new chat/);
});

test("the Codex install page and Check again route to sign-in or the Account page", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  for (const signedIn of [false, true]) {
    let found: string | null = null;
    const { module, state } = fakeRunner(true, undefined, {
      account: () => Promise.resolve({ signedIn, plan: signedIn ? "plus" : null }),
      detect: () => found
    });
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host });
    const menu = openMore(elements, "Account");
    rowOf(menu, "ChatGPT plan").click();
    assert.match(menu.textContent, /Needs Codex, OpenAI's free app\. Paste this in PowerShell:/);
    assert.match(
      menu.textContent,
      /powershell -ExecutionPolicy ByPass -c "irm https:\/\/chatgpt\.com\/codex\/install\.ps1 \| iex"/
    );
    assert.match(menu.textContent, /Copy the command into PowerShell\./);
    const check = buttonWithText(menu, "Check again")!;
    check.click();
    assert.equal(findAll(menu, (node) => node.textContent === "Not found yet.")[0]!.hidden, false);
    found = "C:\\Users\\me\\.local\\bin\\codex.exe";
    check.click();
    await tick();
    await tick();
    assert.deepEqual(state.detected, [{ nativeCodex: "C:\\Users\\me\\.local\\bin\\codex.exe" }]);
    if (signedIn) {
      assert.match(menu.textContent, /Switching starts a new chat/);
      assert.match(menu.textContent, /Plus, through Codex/);
    } else {
      assert.match(menu.textContent, /Uses your own ChatGPT account through Codex\./);
    }
  }
});

test("on macOS the install pages name Terminal and the curl commands", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { module } = fakeRunner(false);
  const { elements } = setup();
  startChat((name: string) => (name === "process" ? { platform: "darwin" } : module), "C:/ext", {
    host: fakeHost().host
  });
  const menu = openMore(elements, "Account");
  rowOf(menu, "Claude plan").click();
  assert.match(menu.textContent, /Paste this in Terminal, then run claude once to sign in:/);
  assert.match(menu.textContent, /curl -fsSL https:\/\/claude\.ai\/install\.sh \| bash/);
  back(menu);
  rowOf(menu, "ChatGPT plan").click();
  assert.match(menu.textContent, /Needs Codex, OpenAI's free app\. Paste this in Terminal:/);
  assert.match(menu.textContent, /curl -fsSL https:\/\/chatgpt\.com\/codex\/install\.sh \| sh/);
});

test("the ChatGPT sign-in page waits, cancels, reopens and finishes", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  let signedIn = false;
  let resolveLogin: (result: { ok: boolean; error?: string }) => void = () => {};
  const { module, state } = fakeRunner(true, undefined, {
    mode: "native",
    account: () => Promise.resolve({ signedIn, plan: signedIn ? "plus" : null }),
    login: (openUrl) => {
      openUrl("https://chatgpt.com/codex/sign-in");
      return {
        done: new Promise<{ ok: boolean; error?: string }>((resolve) => {
          resolveLogin = resolve;
        }),
        // As codex-account.ts: a cancelled login settles without a reason.
        cancel: () => resolveLogin({ ok: false })
      };
    }
  });
  const opened: string[] = [];
  const { elements } = setup();
  startChat(() => module, "C:/ext", {
    host: fakeHost().host,
    openUrl: (url) => opened.push(url)
  });
  const menu = openMore(elements, "Account");
  await tick();
  rowOf(menu, "ChatGPT plan").click();
  assert.match(menu.textContent, /Uses your own ChatGPT account through Codex\./);
  buttonWithText(menu, "Sign in")!.click();
  assert.deepEqual(opened, ["https://chatgpt.com/codex/sign-in"]);
  // The waiting state replaces the button.
  assert.match(menu.textContent, /Continue in your browser\./);
  assert.ok(buttonWithText(menu, "Cancel"));
  // Leaving the page does not cancel; opening it again shows the waiting state.
  back(menu);
  rowOf(menu, "ChatGPT plan").click();
  assert.match(menu.textContent, /Continue in your browser\./);
  assert.equal(state.logins[0]!.cancelled, false);
  // Cancel returns to the sign-in offer.
  buttonWithText(menu, "Cancel")!.click();
  assert.equal(state.logins[0]!.cancelled, true);
  assert.match(menu.textContent, /Uses your own ChatGPT account through Codex\./);
  await tick();
  assert.doesNotMatch(menu.textContent, /Could not sign in/);
  // Sign in again and succeed: the backend switches and the Account page shows.
  buttonWithText(menu, "Sign in")!.click();
  signedIn = true;
  resolveLogin({ ok: true });
  await tick();
  await tick();
  assert.deepEqual(state.backends, ["chatgpt"]);
  assert.match(menu.textContent, /Switching starts a new chat/);
  assert.equal(rowOf(menu, "ChatGPT plan").textContent, "ChatGPT planPlus, through Codex");
});

test("a ChatGPT model list that failed is asked for again on the next switch", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { module, state } = fakeRunner(true, undefined, {
    mode: "native",
    account: () => Promise.resolve({ signedIn: true, plan: "plus" }),
    models: () => Promise.resolve({ models: [], error: "Codex stopped." })
  });
  const { elements } = setup();
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  const menu = openMore(elements, "Account");
  await tick();
  rowOf(menu, "ChatGPT plan").click();
  await tick();
  assert.equal(state.codexModelCalls, 1);
  rowOf(menu, "Claude plan").click();
  await tick();
  rowOf(menu, "ChatGPT plan").click();
  await tick();
  assert.equal(state.codexModelCalls, 2);
});

test("a failed ChatGPT sign-in shows the error on the sign-in page", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  let resolveLogin: (result: { ok: boolean; error?: string }) => void = () => {};
  const { module, state } = fakeRunner(true, undefined, {
    mode: "native",
    account: () => Promise.resolve({ signedIn: false, plan: null }),
    login: () => ({
      done: new Promise<{ ok: boolean; error?: string }>((resolve) => {
        resolveLogin = resolve;
      }),
      cancel: () => {}
    })
  });
  const { elements } = setup();
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  const menu = openMore(elements, "Account");
  await tick();
  rowOf(menu, "ChatGPT plan").click();
  buttonWithText(menu, "Sign in")!.click();
  resolveLogin({ ok: false, error: "Codex stopped." });
  await tick();
  assert.deepEqual(state.backends, []);
  const warn = findAll(menu, (node) => node.className === "menu-note warn")[0]!;
  assert.equal(warn.textContent, "Codex stopped.");
  assert.match(menu.textContent, /Uses your own ChatGPT account through Codex\./);
});

test("a ChatGPT sign-in during a reply remembers the account but does not switch", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  let resolveLogin: (result: { ok: boolean; error?: string }) => void = () => {};
  const { module, state } = fakeRunner(true, undefined, {
    mode: "native",
    account: () => Promise.resolve({ signedIn: false, plan: null }),
    login: () => ({
      done: new Promise<{ ok: boolean; error?: string }>((resolve) => {
        resolveLogin = resolve;
      }),
      cancel: () => {}
    })
  });
  const { elements } = setup();
  startChat(() => module, "C:/ext", { host: fakeHost().host });
  elements.prompt!.value = "go";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  assert.equal(state.busy, true);
  const menu = openMore(elements, "Account");
  await tick();
  rowOf(menu, "ChatGPT plan").click();
  buttonWithText(menu, "Sign in")!.click();
  resolveLogin({ ok: true });
  await tick();
  assert.deepEqual(state.backends, [], "a running reply blocks the switch");
});

test("signing out of ChatGPT leaves an active ChatGPT chat for the Claude plan", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { module, state } = fakeRunner(true, undefined, {
    mode: "native",
    account: () => Promise.resolve({ signedIn: true, plan: "plus" })
  });
  const { map, storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
  const { elements } = setup();
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  assert.equal(state.configs[0]!.backend, "chatgpt");
  // No key icon and no start-screen key form on this backend.
  assert.equal(elements["settings-key"]!.hidden, true);
  assert.equal(elements.send!.disabled, false);
  assert.equal(rowOf(openMore(elements), "Account").textContent, "AccountChatGPT plan");
  const menu = openMore(elements, "Account");
  await tick();
  buttonWithText(menu, "Sign out of ChatGPT")!.click();
  await tick();
  await tick();
  assert.equal(state.logouts, 1);
  assert.deepEqual(state.backends, ["subscription"]);
  assert.equal(map.get("ae-motion-agent.backend"), "subscription");
  assert.equal(buttonWithText(menu, "Sign out of ChatGPT"), undefined);
});

test("signing out without a Claude plan falls back to the API key, and a failure stays signed in", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  // No Claude Code: the fallback is the API key backend.
  {
    const { module, state } = fakeRunner(false, undefined, {
      mode: "native",
      account: () => Promise.resolve({ signedIn: true, plan: "plus" })
    });
    const { storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
    const menu = openMore(elements, "Account");
    await tick();
    buttonWithText(menu, "Sign out of ChatGPT")!.click();
    await tick();
    await tick();
    assert.deepEqual(state.backends, ["api"]);
  }
  // A failed sign-out changes nothing and says so.
  {
    const { module, state } = fakeRunner(true, undefined, {
      mode: "native",
      account: () => Promise.resolve({ signedIn: true, plan: "plus" }),
      logout: () => Promise.resolve({ ok: false, error: "Codex stopped." })
    });
    const { storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
    const menu = openMore(elements, "Account");
    await tick();
    buttonWithText(menu, "Sign out of ChatGPT")!.click();
    await tick();
    assert.deepEqual(state.backends, []);
    assert.equal(elements["chat-note"]!.textContent, "Codex stopped.");
    assert.ok(buttonWithText(menu, "Sign out of ChatGPT"));
  }
});

test("the ChatGPT model menu lists Codex models with their thinking levels", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { module, state } = fakeRunner(true, undefined, {
    mode: "native",
    account: () => Promise.resolve({ signedIn: true, plan: "plus" }),
    models: () => Promise.resolve(CODEX_MODEL_LIST)
  });
  const { map, storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
  const { elements } = setup();
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  await tick();
  assert.equal(state.codexModelCalls, 1, "loaded once when the backend starts");
  // The default model applies and the pill takes the list's name.
  assert.deepEqual(state.models, ["gpt-5.1-codex"]);
  assert.equal(elements["settings-label"]!.textContent, "GPT 5.1 Codex");
  const items = openModels(elements);
  assert.deepEqual(
    items.map((item) => item.textContent),
    ["GPT 5.1 Codex", "GPT 5.1 Codex Mini", "Plain"]
  );
  assert.equal(items[0]!.getAttribute("aria-checked"), "true");
  assert.deepEqual(
    levelsOf(elements).map((button) => button.getAttribute("aria-label")),
    ["Low", "Medium", "High"]
  );
  // Reopening the menu reuses the list: once per sign-in.
  elements["settings-button"]!.click();
  openModels(elements);
  assert.equal(state.codexModelCalls, 1);
  // Another model: its own levels, remembered apart from the Claude model.
  items[1]!.click();
  assert.equal(map.get("ae-motion-agent.codexModel"), "gpt-5.1-codex-mini");
  assert.equal(map.get("ae-motion-agent.model"), undefined);
  assert.deepEqual(
    levelsOf(elements).map((button) => button.getAttribute("aria-label")),
    ["Low", "High"]
  );
  // A model without efforts shows the existing text.
  buttonWithText(elements.popup!, "Plain")!.click();
  const think = elements.popup!.querySelector(".think")!;
  assert.equal(
    findAll(think, (node) => node.className === "hint")[0]!.textContent,
    "Not supported by this model"
  );
});

test("the ChatGPT model list has loading, error and empty rows and is never fetched for other backends", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  // Loading.
  {
    const { module } = fakeRunner(true, undefined, {
      mode: "native",
      models: () => new Promise(() => {})
    });
    const { storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
    const items = openModels(elements);
    assert.equal(items.length, 1);
    assert.equal(items[0]!.textContent, "Loading models…");
    assert.equal(items[0]!.disabled, true);
  }
  // Error.
  {
    const { module } = fakeRunner(true, undefined, {
      mode: "native",
      models: () => Promise.resolve({ models: [], error: "Codex stopped." })
    });
    const { storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
    await tick();
    const items = openModels(elements);
    assert.equal(items[0]!.textContent, "Could not list models: Codex stopped.");
    assert.equal(items[0]!.disabled, true);
  }
  // Empty.
  {
    const { module } = fakeRunner(true, undefined, {
      mode: "native",
      models: () => Promise.resolve({ models: [] })
    });
    const { storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
    await tick();
    const items = openModels(elements);
    assert.equal(items[0]!.textContent, "No model configured");
  }
  // Never for another backend.
  {
    const { module, state } = fakeRunner(true, undefined, {
      mode: "native",
      models: () => Promise.resolve(CODEX_MODEL_LIST)
    });
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host });
    openModels(elements);
    await tick();
    assert.equal(state.codexModelCalls, 0);
  }
});

test("an unknown remembered ChatGPT model is dropped once the list has loaded", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { module, state } = fakeRunner(true, undefined, {
    mode: "native",
    models: () => Promise.resolve(CODEX_MODEL_LIST)
  });
  const { map, storage } = storageOf([
    ["ae-motion-agent.backend", "chatgpt"],
    ["ae-motion-agent.codexModel", "gone-model"]
  ]);
  const { elements } = setup();
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  assert.equal(state.configs[0]!.codexModel, "gone-model", "remembered before the list arrives");
  await tick();
  assert.deepEqual(state.models, ["gpt-5.1-codex"], "dropped for the default model");
  assert.equal(map.get("ae-motion-agent.codexModel"), "gpt-5.1-codex");
  assert.equal(elements["settings-label"]!.textContent, "GPT 5.1 Codex");
});

test("a remembered ChatGPT plan without Codex falls back like today", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  for (const subscription of [true, false]) {
    const { module, state } = fakeRunner(subscription);
    setup();
    const { storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
    startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
    assert.equal(state.configs[0]!.backend, subscription ? undefined : "api");
  }
  // With Codex the remembered plan is kept.
  const { module, state } = fakeRunner(true, undefined, { mode: "native" });
  setup();
  const { storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  assert.equal(state.configs[0]!.backend, "chatgpt");
});

test("switching stays locked while a reply runs but the pages stay reachable", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  // Signed in on the ChatGPT backend: every switch is locked, sign-out too.
  {
    const { module, state } = fakeRunner(true, undefined, {
      mode: "native",
      account: () => Promise.resolve({ signedIn: true, plan: "plus" })
    });
    const { storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
    await tick();
    elements.prompt!.value = "go";
    elements.composer!.listeners.get("submit")!({ preventDefault() {} });
    assert.equal(state.busy, true);
    const menu = openMore(elements, "Account");
    await tick();
    assert.equal(rowOf(menu, "ChatGPT plan").disabled, true);
    assert.equal(rowOf(menu, "Claude plan").disabled, true);
    assert.equal(rowOf(menu, "API key").disabled, true);
    assert.equal(buttonWithText(menu, "Sign out of ChatGPT")!.disabled, true);
  }
  // Not signed in: the row still opens the sign-in page while a reply runs.
  {
    const { module, state } = fakeRunner(true, undefined, {
      mode: "native",
      account: () => Promise.resolve({ signedIn: false, plan: null })
    });
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host });
    elements.prompt!.value = "go";
    elements.composer!.listeners.get("submit")!({ preventDefault() {} });
    assert.equal(state.busy, true);
    const menu = openMore(elements, "Account");
    await tick();
    const row = rowOf(menu, "ChatGPT plan");
    assert.equal(row.disabled, false);
    row.click();
    assert.match(menu.textContent, /Uses your own ChatGPT account through Codex\./);
  }
  // Nothing installed: the install page stays reachable while a reply runs.
  {
    const { module, state } = fakeRunner(false);
    const { elements } = setup();
    startChat(() => module, "C:/ext", { host: fakeHost().host });
    elements.prompt!.value = "go";
    elements.composer!.listeners.get("submit")!({ preventDefault() {} });
    assert.equal(state.busy, true);
    const menu = openMore(elements, "Account");
    const row = rowOf(menu, "Claude plan");
    assert.equal(row.disabled, false);
    row.click();
    assert.match(menu.textContent, /Needs Claude Code/);
  }
});

test("with Codex in WSL the Ask row says it needs Codex on Windows", async () => {
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { module, state } = fakeRunner(true, undefined, { mode: "wsl" });
  state.ask.on = true;
  const { storage } = storageOf([["ae-motion-agent.backend", "chatgpt"]]);
  const { elements } = setup();
  startChat(() => module, "C:/ext", { host: fakeHost().host, storage });
  assert.equal(state.configs[0]!.backend, "chatgpt");
  assert.equal(elements["more-button"]!.classList.contains("asks"), false);
  const row = openMore(elements).children[0]!;
  assert.equal(row.disabled, true);
  assert.match(row.textContent, /Needs Codex on Windows/);
  row.click();
  assert.deepEqual(state.ask.saved, [], "a WSL row cannot be switched");
});

test("an open template page unlocks its buttons when the AI's reply ends", async () => {
  const { module, state } = fakeRunner();
  const runner = { ...module, readTemplates: () => [tpl()] };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => runner, "C:/ext", { host: fakeHost().host });
  await tick();
  elements.prompt!.value = "Fade it in";
  elements.composer!.listeners.get("submit")!({ preventDefault() {} });
  await tick();
  state.busy = true;
  const menu = openMore(elements, "Templates");
  rowOf(menu, "Pop in").click();
  assert.equal(pageButton(menu, "Preview in AE").disabled, true);
  state.busy = false;
  state.emit({ type: "turn-end", ok: true, error: null });
  await tick();
  assert.equal(pageButton(menu, "Preview in AE").disabled, false);
});

test("an import that ends after the page closed still counts and leaves the other page alone", async () => {
  let finish!: (path: string) => void;
  const imported: string[] = [];
  const { module } = fakeRunner();
  const runner = {
    ...module,
    readTemplates: () => [tpl()],
    importTemplateFile: (path: string) => {
      imported.push(path);
      return tpl({ status: "draft" });
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  const { host } = fakeHost();
  startChat(() => runner, "C:/ext", {
    host: { ...host, pickTemplate: (done) => (finish = done) }
  });
  const menu = openMore(elements, "Templates");
  pageButton(menu, "Import…").click();
  assert.deepEqual(imported, []);
  back(menu);
  const before = menu.textContent;
  finish("C:\\Templates\\pop-in.json");
  assert.deepEqual(imported, ["C:\\Templates\\pop-in.json"]);
  assert.equal(menu.textContent, before, "the other page stays");
});

test("a template imported again under the same name needs a new preview", async () => {
  const draft = tpl({ status: "draft", origin: { kind: "imported" } });
  let list = [draft];
  const { module } = fakeRunner();
  const runner = {
    ...module,
    readTemplates: () => list,
    deleteTemplateFile: () => {
      list = [];
    },
    importTemplateFile: () => {
      list = [draft];
      return draft;
    }
  };
  const { elements } = setup();
  const { startChat } = await import("../../../apps/ae-panel/src/ui/chat");
  startChat(() => runner, "C:/ext", {
    host: fakeHost(null, {
      pickTemplate: () => "C:\\Templates\\pop-in.json",
      previewTemplate: async () => ({ compId: 99, plans: 3 })
    }).host
  });
  const menu = openMore(elements, "Templates");
  rowOf(menu, "Pop in").click();
  pageButton(menu, "Preview in AE").click();
  await tick();
  await tick();
  assert.equal(pageButton(menu, "Approve").disabled, false);
  pageButton(menu, "Delete").click();
  pageButton(menu, "Delete").click();
  pageButton(menu, "Import…").click();
  rowOf(menu, "Pop in").click();
  assert.equal(pageButton(menu, "Approve").disabled, true);
});
