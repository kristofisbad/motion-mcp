// Panel chat (Stage 10c): renders the agent runner's events in the approved
// design (ae-motion-contracts panel.md). Model and AE text is set only through textContent;
// markup comes only from the constant icons in ./icons. Images are PNG data
// from ae_render_frame and ae_compare_frames.
import type * as RunnerModule from "../agent/runner";
import type { AgentEvent } from "../agent/runner";
import { icon, type IconName } from "./icons";

export interface CompEntry {
  id: number;
  name: string;
  width: number;
  height: number;
  frameRate: number;
  durationFrames: number;
  layerCount: number;
  active: boolean;
}
export interface PanelContext {
  comp: {
    id: number;
    name: string;
    currentFrame: number;
    selectedLayers: { id: number; name: string }[];
    selectedCount: number;
  } | null;
}
export interface ChatHost {
  // Read-only host calls; null while a bridge request is in flight or AE is unavailable.
  listComps(): Promise<CompEntry[] | null>;
  panelContext(compId: number | null): Promise<PanelContext | null>;
  // CEP file dialog; null when cancelled or unavailable.
  pickImage(): string | null;
  // Layer names by ID for the "Changed:" line; null while AE is busy.
  layerNames(compId: number, layerIds: number[]): Promise<Record<number, string> | null>;
  // Opens the comp and selects exactly these layers; false when AE is busy.
  selectLayers(compId: number, layerIds: number[]): Promise<boolean>;
  // Saves a pasted or dropped image to a temp file; its Windows path, or null.
  saveImage(bytes: Uint8Array, extension: "png" | "jpg"): string | null;
}
export interface ChatOptions {
  host: ChatHost;
  storage?: Pick<Storage, "getItem" | "setItem"> | undefined;
}
export interface Chat {
  // Connection result from the bridge status line ("ok", "error" or "idle").
  connection(kind: string): void;
}

const TOOL_LABELS: Record<string, string> = {
  ae_status: "Checked AE",
  ae_capabilities: "Read capabilities",
  ae_list_comps: "Listed comps",
  ae_list_items: "Listed project items",
  ae_inspect_comp: "Inspected the comp",
  ae_explain_comp: "Read the comp",
  ae_inspect_layers: "Inspected layers",
  ae_list_fonts: "Looked up fonts",
  ae_list_effects: "Looked up effects",
  ae_describe_effect: "Read an effect",
  ae_build_scene: "Built a scene",
  ae_render_frame: "Rendered frames",
  ae_compare_frames: "Compared with the reference",
  ae_undo_last: "Looked up undo"
};
// Live status while a tool call is written and while it runs.
const RUNNING_LABELS: Record<string, [string, string]> = {
  ae_status: ["Checking AE", "Checking AE"],
  ae_capabilities: ["Reading capabilities", "Reading capabilities"],
  ae_list_comps: ["Listing comps", "Listing comps"],
  ae_list_items: ["Listing project items", "Listing project items"],
  ae_inspect_comp: ["Inspecting the comp", "Inspecting the comp"],
  ae_explain_comp: ["Reading the comp", "Reading the comp"],
  ae_inspect_layers: ["Inspecting layers", "Inspecting layers"],
  ae_list_fonts: ["Looking up fonts", "Looking up fonts"],
  ae_list_effects: ["Looking up effects", "Looking up effects"],
  ae_describe_effect: ["Reading an effect", "Reading an effect"],
  ae_apply_plan: ["Writing the plan", "Applying in After Effects"],
  ae_build_scene: ["Writing the scene", "Building in After Effects"],
  ae_render_frame: ["Choosing frames", "Rendering frames"],
  ae_compare_frames: ["Preparing the comparison", "Comparing with the reference"],
  ae_undo_last: ["Looking up undo", "Looking up undo"]
};
const TOOLS: [IconName, string, string][] = [
  ["animate", "Animate in", "Animate in "],
  ["effect", "Add an effect", "Add an effect to "],
  ["scene", "Build a scene", "Build a scene: "],
  ["image", "Recreate an image", "Recreate the attached reference image in "],
  ["render", "Render a frame", "Render frame "]
];
// [id, name]; Fable needs usage credits on a Claude subscription.
const MODELS: [string, string][] = [
  ["claude-haiku-5-5", "Haiku 5.5"],
  ["claude-sonnet-5-5", "Sonnet 5.5"],
  ["claude-opus-5-5", "Opus 5.5"],
  ["claude-fable-5-1", "Fable 5.1"]
];
// From this conversation size on, every message costs noticeably more.
const LONG_CHAT_TOKENS = 40000;
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
// [id, name, short name on the segmented row]
const EFFORTS: [string, string, string][] = [
  ["low", "Low", "Low"],
  ["medium", "Medium", "Med"],
  ["high", "High", "High"],
  ["xhigh", "Extra high", "XHigh"],
  ["max", "Max", "Max"]
];
const BACKENDS: [string, string][] = [
  ["subscription", "Subscription"],
  ["api", "API key"]
];
const INSPECT_TOOLS = new Set([
  "ae_status",
  "ae_capabilities",
  "ae_list_comps",
  "ae_list_items",
  "ae_inspect_comp",
  "ae_explain_comp",
  "ae_inspect_layers",
  "ae_list_fonts",
  "ae_list_effects",
  "ae_describe_effect"
]);
const LONG_LABEL = "New chat (long chat: each message costs more)";
const MODEL_KEY = "ae-motion-agent.model";
const EFFORT_KEY = "ae-motion-agent.effort";
const BACKEND_KEY = "ae-motion-agent.backend";
// The API-key model is remembered per provider (Stage 18).
const API_MODEL_KEY = "ae-motion-agent.apiModel.";

type Attachment = { key: string; label: string; context: string; thumb?: string | undefined };
type Item = HTMLElement;

// The panel shows plain text: drop Markdown bold and list markers the model
// may still write, keeping the words.
export function plain(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^[ \t]*[-*] +/gm, "");
}
function byId(id: string): Item | null {
  return document.querySelector<HTMLElement>("#" + id);
}
function make(tag: string, className = "", text = ""): Item {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
function withIcon(node: Item, name: IconName): Item {
  node.insertAdjacentHTML("afterbegin", icon(name));
  return node;
}
export function startChat(
  requireNode: (name: string) => unknown,
  extensionPath: string,
  options: ChatOptions
): Chat {
  const ids = [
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
  ] as const;
  const el = {} as Record<(typeof ids)[number], Item>;
  for (const id of ids) {
    const found = byId(id);
    if (!found) return { connection() {} };
    el[id] = found;
  }
  const input = el.prompt as HTMLTextAreaElement;
  const { host } = options;

  withIcon(el["comp-button"], "comp").insertAdjacentHTML("beforeend", icon("caret"));
  withIcon(el["new-chat"], "newChat");
  withIcon(el["plus-button"], "plus");
  withIcon(el["settings-button"], "model");
  withIcon(el["settings-key"], "key");
  withIcon(el.send, "send");

  // ---- Comps: the pill, the start screen and the request's comp context.
  let comps: CompEntry[] = [];
  let targetId: number | null = null;
  function target(): CompEntry | null {
    return comps.find((comp) => (targetId === null ? comp.active : comp.id === targetId)) ?? null;
  }
  function showComp(): void {
    const comp = target();
    el["comp-label"].textContent = comp?.name ?? "Active comp";
    el.headline.textContent = comp ? "What should move in " + comp.name + "?" : "What should move?";
  }
  async function refreshComps(): Promise<void> {
    const list = await host.listComps();
    if (list === null) return;
    comps = list;
    if (targetId !== null && !comps.some((comp) => comp.id === targetId)) targetId = null;
    showComp();
  }

  // ---- Menus: one open at a time; Escape and outside clicks close it.
  let open: { button: Item; panel: Item } | null = null;
  function closeMenu(): void {
    if (!open) return;
    open.panel.hidden = true;
    open.button.setAttribute("aria-expanded", "false");
    open.button.classList.remove("strong");
    open = null;
  }
  function item(iconName: IconName | null, label: string, hint = ""): Item {
    const button = make("button", "item") as HTMLButtonElement;
    button.type = "button";
    button.setAttribute("role", "menuitem");
    if (iconName) withIcon(button, iconName);
    button.appendChild(make("span", "label", label));
    if (hint) button.appendChild(make("span", "hint", hint));
    return button;
  }
  function openMenu(button: Item, panel: Item, fill: (panel: Item) => void, strong = true): void {
    const same = open?.button === button;
    closeMenu();
    if (same) return;
    panel.replaceChildren();
    fill(panel);
    panel.hidden = false;
    button.setAttribute("aria-expanded", "true");
    if (strong) button.classList.add("strong");
    open = { button, panel };
  }
  function choose(panel: Item, node: Item, action: () => void): void {
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      closeMenu();
      action();
    });
    panel.appendChild(node);
  }
  document.addEventListener("click", (event) => {
    if (!open) return;
    const target = event.target as Node | null;
    if (target && (open.panel.contains(target) || open.button.contains(target))) return;
    closeMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open) {
      const button = open.button;
      closeMenu();
      button.focus();
    }
  });

  el["comp-button"].addEventListener("click", () => {
    openMenu(
      el["comp-button"],
      el["comp-menu"],
      (panel) => {
        const active = comps.find((comp) => comp.active);
        const auto = item(null, "Active comp", active?.name ?? "none");
        if (targetId === null) auto.classList.add("on");
        choose(panel, auto, () => {
          targetId = null;
          showComp();
        });
        for (const comp of comps) {
          const node = item(null, comp.name, comp.width + "×" + comp.height);
          if (comp.id === targetId) node.classList.add("on");
          choose(panel, node, () => {
            targetId = comp.id;
            showComp();
          });
        }
        void refreshComps();
      },
      false
    );
  });
  el["new-chat"].addEventListener("click", (event) => {
    event.stopPropagation();
    closeMenu();
    newConversation();
  });
  // The four Claude models, for the subscription and for an Anthropic key.
  function appendClaudeModels(panel: Item, locked: boolean): void {
    for (const [id, label] of MODELS) {
      const node = item("model", label);
      if (agent?.model === id) node.classList.add("on");
      if (id === "claude-fable-5-1") node.classList.add("dim");
      (node as HTMLButtonElement).disabled = locked;
      choose(panel, node, () => setModel(id));
    }
  }
  // One item per model the provider listed, the key-file model first; the
  // chosen one is on. Loading, error and empty states are one disabled item.
  function appendApiModels(panel: Item, locked: boolean): void {
    if (modelList === null) {
      if (!modelsLoading) return;
      const loading = item(null, "Loading models…") as HTMLButtonElement;
      loading.disabled = true;
      panel.appendChild(loading);
      return;
    }
    if (modelList.provider === "anthropic") {
      appendClaudeModels(panel, locked);
      return;
    }
    const list = modelList;
    const ordered =
      list.defaultModel !== null && list.models.includes(list.defaultModel)
        ? [list.defaultModel, ...list.models.filter((id) => id !== list.defaultModel)]
        : list.models;
    for (const id of ordered) {
      const node = item("model", id);
      if (agent?.model === id) node.classList.add("on");
      (node as HTMLButtonElement).disabled = locked;
      choose(panel, node, () => setModel(id));
    }
    const note = list.error
      ? "Could not list models: " + list.error
      : ordered.length === 0
        ? "No model: run npm run panel:api-key"
        : null;
    if (note !== null) {
      const info = item(null, note) as HTMLButtonElement;
      info.disabled = true;
      panel.appendChild(info);
    }
  }
  el["settings-button"].addEventListener("click", () =>
    openMenu(
      el["settings-button"],
      el.popup,
      (panel) => {
        const locked = !agent || agent.busy;
        const backend = agent?.backend ?? "subscription";
        const subscriptionAvailable =
          agentConfig !== null && runner!.hasSubscriptionBackend(agentConfig);
        panel.appendChild(
          segments(
            BACKENDS.map(([id, label]) => ({
              label,
              on: backend === id,
              disabled: locked || (id === "subscription" && !subscriptionAvailable),
              action: () => setBackend(id)
            })),
            "Backend",
            "seg"
          )
        );
        panel.appendChild(rule());
        if (backend === "api") appendApiModels(panel, locked);
        else appendClaudeModels(panel, locked);
        panel.appendChild(rule());
        // No effort setting on this provider: the stored level is kept, the
        // row is just disabled (the agent ignores --effort there).
        const effortOff = backend === "api" && modelList !== null && !modelList.effort;
        panel.appendChild(
          segments(
            EFFORTS.map(([id, name, short]) => ({
              label: short,
              name,
              on: agent?.effort === id,
              disabled: locked || effortOff,
              action: () => setEffort(agent?.effort === id ? null : id)
            })),
            "Thinking level",
            "lv"
          )
        );
      },
      false
    )
  );
  el["plus-button"].addEventListener("click", () =>
    openMenu(
      el["plus-button"],
      el.popup,
      (panel) => {
        choose(panel, item("image", "Reference image"), attachReference);
        choose(panel, item("render", "Current frame"), () => void attachContext("frame"));
        choose(panel, item("layers", "Selected layers"), () => void attachContext("layers"));
        panel.appendChild(rule());
        for (const [name, label, phrase] of TOOLS)
          choose(panel, item(name, label), () => {
            input.value = phrase + input.value.trimStart();
            input.focus();
            input.setSelectionRange?.(phrase.length, phrase.length);
          });
      },
      false
    )
  );
  function rule(): Item {
    const node = make("div", "hr");
    node.setAttribute("role", "separator");
    return node;
  }
  // A row of real buttons that act as one choice; aria-pressed marks the active one.
  function segments(
    list: { label: string; name?: string; on: boolean; disabled: boolean; action: () => void }[],
    name: string,
    className: string
  ): Item {
    const row = make("div", className);
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", name);
    for (const entry of list) {
      const button = make("button", entry.on ? "on" : "", entry.label) as HTMLButtonElement;
      button.type = "button";
      button.disabled = entry.disabled;
      button.setAttribute("aria-pressed", String(entry.on));
      if (entry.name) button.setAttribute("aria-label", entry.name);
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        if (button.disabled) return;
        closeMenu();
        entry.action();
      });
      row.appendChild(button);
    }
    return row;
  }

  // ---- Attachments: chips in the composer, context lines in the request text.
  let attachments: Attachment[] = [];
  function showAttachments(): void {
    el.attachments.replaceChildren();
    for (const attachment of attachments) {
      const chip = make("span", "chip");
      if (attachment.thumb) {
        const thumb = document.createElement("img");
        thumb.alt = "";
        thumb.src = attachment.thumb;
        chip.appendChild(thumb);
      }
      chip.appendChild(make("span", "text", attachment.label));
      const remove = withIcon(make("button"), "close") as HTMLButtonElement;
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove " + attachment.label);
      remove.addEventListener("click", () => {
        attachments = attachments.filter((other) => other !== attachment);
        showAttachments();
      });
      chip.appendChild(remove);
      el.attachments.appendChild(chip);
    }
    el.attachments.hidden = attachments.length === 0;
  }
  function attach(attachment: Attachment): void {
    attachments = attachments.filter((other) => other.key !== attachment.key).concat(attachment);
    showAttachments();
    input.focus();
  }
  function attachReference(): void {
    const path = host.pickImage();
    if (path === null) return;
    attach({
      key: "reference",
      label: "Reference · " + path.replace(/^.*[\\/]/, ""),
      context: "Reference image (Windows path for ae_compare_frames): " + path
    });
  }
  // Pasted or dropped images become the reference, saved to a temp file whose
  // Windows path ae_compare_frames can read.
  function attachImage(file: File | null): void {
    if (!file) return;
    const extension = file.type === "image/png" ? "png" : file.type === "image/jpeg" ? "jpg" : null;
    if (extension === null) return flash("Paste or drop a PNG or JPEG image.");
    if (file.size > MAX_IMAGE_BYTES) return flash("That image is larger than 50 MB.");
    void file.arrayBuffer().then((buffer) => {
      const path = host.saveImage(new Uint8Array(buffer), extension);
      if (path === null) return flash("Could not save the image.");
      const reader = new FileReader();
      reader.onload = () =>
        attach({
          key: "reference",
          label: file.name && file.name !== "image." + extension ? file.name : "Pasted image",
          context: "Reference image (Windows path for ae_compare_frames): " + path,
          thumb: typeof reader.result === "string" ? reader.result : undefined
        });
      reader.readAsDataURL(file);
    });
  }
  input.addEventListener("paste", (event) => {
    const list = (event as ClipboardEvent).clipboardData?.items;
    const items: DataTransferItem[] = [];
    for (let i = 0; list && i < list.length; i++) items.push(list[i]!);
    const image = items.find((entry) => entry.kind === "file" && entry.type.startsWith("image/"));
    if (!image) return;
    event.preventDefault();
    attachImage(image.getAsFile());
  });
  el.composer.addEventListener("dragover", (event) => {
    event.preventDefault();
    el.composer.classList.add("drop");
  });
  el.composer.addEventListener("dragleave", () => el.composer.classList.remove("drop"));
  el.composer.addEventListener("drop", (event) => {
    event.preventDefault();
    el.composer.classList.remove("drop");
    attachImage((event as DragEvent).dataTransfer?.files?.[0] ?? null);
  });
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  function flash(text: string): void {
    el["chat-note"].textContent = text;
    el["chat-note"].hidden = false;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      if (el["chat-note"].textContent === text && !chatOff) el["chat-note"].hidden = true;
    }, 4000);
  }
  async function attachContext(kind: "frame" | "layers"): Promise<void> {
    const context = await host.panelContext(targetId);
    if (context === null) return flash("After Effects is busy; try again in a moment.");
    const comp = context.comp;
    if (comp === null) return flash("Open a comp in After Effects first.");
    const where = 'comp "' + comp.name + '" (id ' + comp.id + ")";
    if (kind === "frame")
      return attach({
        key: "frame",
        label: "Frame " + comp.currentFrame,
        context: "Current frame: " + comp.currentFrame + " in " + where + "."
      });
    if (comp.selectedLayers.length === 0) return flash("Select layers in the timeline first.");
    const names = comp.selectedLayers.map((layer) => layer.name);
    attach({
      key: "layers",
      label: comp.selectedCount === 1 ? names[0]! : comp.selectedCount + " layers",
      context:
        "Selected layers in " +
        where +
        ", in click order: " +
        comp.selectedLayers
          .map((layer) => JSON.stringify(layer.name) + " (id " + layer.id + ")")
          .join(", ") +
        (comp.selectedCount > comp.selectedLayers.length
          ? " and " + (comp.selectedCount - comp.selectedLayers.length) + " more."
          : ".")
    });
  }

  // ---- Conversation rendering.
  interface Step {
    name: string;
    label: string;
    intent: string;
    state: "running" | "done" | "failed";
    warnings: string[];
    images: string[];
    // Text the model wrote just before this call: shown with the step only.
    note: string;
  }
  interface Change {
    compId: number;
    created: number[];
    changed: number[];
  }
  interface Footer {
    node: Item;
    changes: Change[];
    undo: number;
  }
  interface Turn {
    body: Item;
    activity: Item | null;
    steps: Step[];
    changes: Change[];
    undo: number;
    // Reply lines since the last tool call; a tool call turns them into its note.
    said: Item[];
  }
  let turn: Turn | null = null;
  // Footers waiting for layer names, filled in when AE is idle.
  let footers: Footer[] = [];
  let contextTokens = 0;
  let live: Item | null = null;
  const pending = new Map<string, Step>();
  function scroll(): void {
    el.thread.scrollTop = el.thread.scrollHeight;
  }
  function showThread(): void {
    el.start.hidden = true;
    el.thread.hidden = false;
  }
  function chip(state: string, text: string): Item {
    const node = make("span", "chip " + state);
    node.appendChild(make("span", "text", text));
    return node;
  }
  function currentTurn(): Turn {
    if (turn) return turn;
    const li = make("li", "ai");
    const body = make("div", "ai-body");
    li.appendChild(body);
    el.thread.appendChild(li);
    turn = { body, activity: null, steps: [], changes: [], undo: 0, said: [] };
    return turn;
  }
  function line(className: string, text: string): Item {
    const node = make("p", className, text);
    currentTurn().body.appendChild(node);
    scroll();
    return node;
  }
  // One activity line at the top of the turn: the live status with the elapsed
  // time, so a long think or a large plan never looks like a crash.
  let status: { text: Item; label: string; since: number } | null = null;
  let ticker: ReturnType<typeof setInterval> | null = null;
  function paintStatus(): void {
    if (!status) return;
    const seconds = Math.floor((Date.now() - status.since) / 1000);
    status.text.textContent = status.label + "…" + (seconds >= 3 ? " " + seconds + " s" : "");
  }
  function showStatus(label: string): void {
    const t = currentTurn();
    if (!status || !t.activity) {
      const row = make("p", "act");
      row.setAttribute("role", "status");
      row.appendChild(make("span", "dot"));
      const text = make("span", "text");
      row.appendChild(text);
      t.activity = make("div", "activity");
      t.activity.appendChild(row);
      t.body.appendChild(t.activity);
      status = { text, label, since: Date.now() };
    } else if (status.label !== label) {
      status.label = label;
      status.since = Date.now();
    }
    paintStatus();
    if (ticker === null) {
      ticker = setInterval(paintStatus, 1000);
      // DOM-stub tests run in Node; never keep the process alive.
      (ticker as unknown as { unref?: () => void }).unref?.();
    }
    scroll();
  }
  function stopStatus(): void {
    status = null;
    if (ticker !== null) clearInterval(ticker);
    ticker = null;
  }
  // "Inspected, applied 1 plan, checked 1 frame" from the turn's finished steps.
  function summary(steps: Step[]): string {
    const groups = new Map<string, number>();
    const add = (key: string, n = 1) => groups.set(key, (groups.get(key) ?? 0) + n);
    for (const step of steps) {
      if (step.state === "failed") continue;
      if (INSPECT_TOOLS.has(step.name)) add("inspect");
      else if (step.name === "ae_apply_plan") add("plan");
      else if (step.name === "ae_build_scene") add("scene");
      else if (step.name === "ae_render_frame" || step.name === "ae_compare_frames")
        add("frames", Math.max(step.images.length, 1));
      else add(step.name, 0);
    }
    const parts: string[] = [];
    groups.forEach((n, key) => {
      if (key === "inspect") parts.push("Inspected");
      else if (key === "plan") parts.push("applied " + n + (n === 1 ? " plan" : " plans"));
      else if (key === "scene") parts.push(n === 1 ? "built a scene" : "built " + n + " scenes");
      else if (key === "frames") parts.push("checked " + n + (n === 1 ? " frame" : " frames"));
      else parts.push((TOOL_LABELS[key] ?? key).toLowerCase());
    });
    const text = parts.join(", ");
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  function stepNode(step: Step): Item {
    const node = make("div", "step " + step.state);
    const head = withIcon(make("div", "s"), step.state === "failed" ? "warning" : "check");
    head.appendChild(make("span", "text", step.label));
    node.appendChild(head);
    if (step.note) node.appendChild(make("p", "n", step.note));
    for (const warning of step.warnings) node.appendChild(make("p", "w", warning));
    for (const data of step.images) {
      const image = document.createElement("img");
      image.alt = "Rendered frame";
      image.src = "data:image/png;base64," + data;
      node.appendChild(image);
    }
    return node;
  }
  // The finished turn: a collapsed summary that expands to the steps.
  function finishActivity(t: Turn): void {
    const wrap = t.activity;
    t.activity = null;
    if (!wrap) return;
    if (t.steps.length === 0) {
      wrap.remove();
      return;
    }
    const failed = t.steps.find((step) => step.state === "failed");
    const text = failed ? failed.label : summary(t.steps);
    const toggle = make("button", "toggle") as HTMLButtonElement;
    toggle.type = "button";
    withIcon(toggle, failed ? "warning" : "check");
    toggle.appendChild(make("span", "text", text));
    toggle.insertAdjacentHTML("beforeend", icon("caret"));
    const list = make("div", "steps");
    for (const step of t.steps) list.appendChild(stepNode(step));
    const show = (expanded: boolean): void => {
      toggle.setAttribute("aria-expanded", String(expanded));
      list.hidden = !expanded;
    };
    show(failed !== undefined);
    toggle.addEventListener("click", () => {
      show(toggle.getAttribute("aria-expanded") !== "true");
    });
    const row = make("p", failed ? "act failed" : "act done");
    row.appendChild(toggle);
    wrap.replaceChildren(row, list);
  }
  function endTurn(): void {
    stopStatus();
    const t = turn;
    turn = null;
    live = null;
    if (!t) return;
    finishActivity(t);
    if (t.changes.length === 0 && t.undo === 0) return;
    const footer = { node: make("p", "foot"), changes: t.changes, undo: t.undo };
    t.body.appendChild(footer.node);
    paintFooter(footer, null);
    if (t.changes.length > 0) footers.push(footer);
  }
  type Named = { compId: number; id: number; name: string; created: boolean };
  // "Changed <names> · Ctrl+Z to undo"; a layer count while names are unknown.
  function paintFooter(footer: Footer, names: Named[] | null): void {
    const node = footer.node;
    node.replaceChildren();
    const span = (text: string) => node.appendChild(make("span", "", text));
    if (footer.changes.length > 0) {
      span("Changed ");
      if (names === null) {
        const count = new Set(
          footer.changes.flatMap((c) =>
            [...c.created, ...c.changed].map((id) => c.compId + ":" + id)
          )
        ).size;
        span(count + (count === 1 ? " layer" : " layers"));
      } else {
        names.slice(0, 5).forEach((entry, index) => {
          if (index > 0) span(", ");
          const link = make("button", "link", entry.name) as HTMLButtonElement;
          link.type = "button";
          link.title = "Select in After Effects";
          link.addEventListener("click", () => {
            void host.selectLayers(entry.compId, [entry.id]).then((ok) => {
              if (!ok) flash("After Effects is busy; try again in a moment.");
            });
          });
          node.appendChild(link);
          if (entry.created) span(" (new)");
        });
        if (names.length > 5) span(" +" + (names.length - 5) + " more");
      }
    }
    if (footer.undo > 0) {
      if (footer.changes.length > 0) span(" · ");
      span(footer.undo === 1 ? "Ctrl+Z to undo" : "Ctrl+Z ×" + footer.undo + " to undo");
    }
  }
  // Names as links that select the layer in AE.
  // Bumped by a new chat: lookups still running for the old thread are dropped.
  let nameGeneration = 0;
  async function nameChanges(): Promise<void> {
    const mine = nameGeneration;
    const waiting = footers;
    footers = [];
    for (const footer of waiting) {
      const names: Named[] = [];
      let busy = false;
      for (const change of footer.changes) {
        const all = [
          ...change.created,
          ...change.changed.filter((id) => !change.created.includes(id))
        ];
        const found = await host.layerNames(change.compId, all);
        if (mine !== nameGeneration) return;
        if (found === null) {
          busy = true;
          break;
        }
        for (const id of all)
          if (
            found[id] !== undefined &&
            !names.some((n) => n.compId === change.compId && n.id === id)
          )
            names.push({
              compId: change.compId,
              id,
              name: found[id]!,
              created: change.created.includes(id)
            });
      }
      // AE is busy: keep the footer for the next turn end.
      if (busy) footers.push(footer);
      else if (names.length > 0) paintFooter(footer, names);
    }
  }
  // From this size on, every message costs noticeably more: an amber dot on New chat.
  function showSize(): void {
    const long = contextTokens >= LONG_CHAT_TOKENS;
    if (long) el["new-chat"].classList.add("long-chat");
    else el["new-chat"].classList.remove("long-chat");
    const label = long ? LONG_LABEL : "New chat";
    el["new-chat"].setAttribute("aria-label", label);
    el["new-chat"].title = label;
  }
  let generation = 0;
  function onEvent(event: AgentEvent): void {
    if (event.type === "usage") {
      contextTokens = event.context;
      showSize();
    } else if (event.type === "activity") {
      if (event.kind === "thinking") showStatus("Thinking");
      else if (event.kind === "writing") showStatus("Writing");
      else showStatus(RUNNING_LABELS[event.tool ?? ""]?.[0] ?? "Preparing a step");
    } else if (event.type === "text-delta") {
      showStatus("Writing");
      if (!live) {
        live = line("reply", "");
        currentTurn().said.push(live);
      }
      live.textContent += event.text;
      scroll();
    } else if (event.type === "assistant-text") {
      if (live) live.textContent = plain(event.text);
      else currentTurn().said.push(line("reply", plain(event.text)));
      live = null;
    } else if (event.type === "tool-start") {
      live = null;
      // Text right before a tool call is progress, not the answer: keep it
      // with the step and out of the reply.
      const t = currentTurn();
      const note = t.said
        .map((node) => node.textContent ?? "")
        .join(" ")
        .trim();
      for (const node of t.said) node.remove();
      t.said = [];
      const intent = event.intent ?? "plan";
      const step: Step = {
        name: event.name,
        intent,
        label:
          event.name === "ae_apply_plan"
            ? "Applying · " + intent
            : (TOOL_LABELS[event.name] ?? event.name),
        state: "running",
        warnings: [],
        images: [],
        note
      };
      t.steps.push(step);
      pending.set(event.id, step);
      showStatus(RUNNING_LABELS[event.name]?.[1] ?? "Working");
    } else if (event.type === "tool-result") {
      const t = currentTurn();
      let step = pending.get(event.id);
      if (!step) {
        step = {
          name: event.name,
          intent: "plan",
          label: TOOL_LABELS[event.name] ?? event.name,
          state: "running",
          warnings: [],
          images: [],
          note: ""
        };
        t.steps.push(step);
      }
      pending.delete(event.id);
      if (event.name === "ae_apply_plan") {
        const outcome = event.status;
        const failed =
          event.isError || (outcome !== null && outcome !== "ok" && outcome !== "partial");
        step.state = failed ? "failed" : "done";
        step.label =
          (failed
            ? "Not applied (" + (outcome ?? "error") + ") · "
            : outcome === "partial"
              ? "Partly applied · "
              : "Applied · ") + step.intent;
        step.warnings = event.warnings
          .filter((warning) => warning.startsWith("Check:"))
          .map((warning) => warning.replace(/^Check: /, ""));
      } else {
        step.state = event.isError ? "failed" : "done";
        if (event.isError) step.label = "Failed · " + step.label;
      }
      step.images = event.images;
      t.undo += event.undoSteps;
      if (
        event.compId !== null &&
        new Set([...event.createdLayerIds, ...event.changedLayerIds]).size > 0
      )
        t.changes.push({
          compId: event.compId,
          created: event.createdLayerIds,
          changed: event.changedLayerIds
        });
      showStatus("Thinking");
      scroll();
    } else if (event.type === "turn-end") {
      if (!event.ok) line("error", event.error ?? "The assistant stopped.");
      // Steps that never got a result (Stop, crash) must not spin forever.
      // A plan may still have finished in AE, so say "not finished", not "failed".
      for (const step of pending.values()) {
        step.state = "failed";
        step.label = "Not finished · " + (step.name === "ae_apply_plan" ? step.intent : step.label);
      }
      pending.clear();
      endTurn();
      setBusy(false);
      void refreshComps().then(nameChanges);
    } else if (event.type === "exit" && event.code !== 0 && event.code !== null && event.detail)
      line("error", "The assistant exited: " + event.detail.slice(-300));
  }

  // ---- Agent lifecycle.
  let runner: typeof RunnerModule | null = null;
  let agent: RunnerModule.Agent | null = null;
  let chatOff = false;
  let reported: string | null = null;
  function stored(key: string, allowed: [string, ...string[]][]): string | null {
    try {
      const value = options.storage?.getItem(key) ?? null;
      return allowed.some(([id]) => id === value) ? value : null;
    } catch {
      return null;
    }
  }
  function storedAny(key: string): string | null {
    try {
      return options.storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }
  function remember(key: string, value: string | null): void {
    try {
      options.storage?.setItem(key, value ?? "");
    } catch {
      // Not remembered for the next panel session.
    }
  }
  // The provider's model list for this panel session (Stage 18): fetched once
  // per session and again after a switch to the API key backend.
  let modelList: RunnerModule.ModelList | null = null;
  let modelsLoading = false;
  function ensureModels(): void {
    if (modelList !== null || modelsLoading) return;
    if (!runner || agentConfig === null) return;
    if ((agent?.backend ?? "subscription") !== "api") return;
    modelsLoading = true;
    runner
      .listModels(agentConfig)
      .then((list) => {
        modelsLoading = false;
        modelList = list;
        applyStoredApiModel();
        showModel();
      })
      .catch(() => {
        modelsLoading = false;
        modelList = {
          provider: null,
          label: null,
          models: [],
          defaultModel: null,
          effort: false,
          images: false,
          error: "Could not list the models."
        };
        showModel();
      });
  }
  // The remembered API model for a provider, only when it still lists it.
  function storedApiModel(provider: string): string | null {
    const saved = storedAny(API_MODEL_KEY + provider);
    return modelList !== null && saved !== null && modelList.models.includes(saved) ? saved : null;
  }
  // The API model is remembered per provider and restored only when the
  // provider still lists it; otherwise its key-file default applies.
  function applyStoredApiModel(): void {
    if (modelList === null || modelList.provider === null) return;
    if ((agent?.backend ?? "subscription") !== "api") return;
    const choice = storedApiModel(modelList.provider) ?? modelList.defaultModel;
    if (choice !== null) {
      try {
        agent?.setModel(choice);
      } catch {
        // Busy: the choice applies from the next message anyway.
      }
    }
  }
  // Other providers' ids on the pill: the part after the last "/", cut short.
  function shortModelId(id: string): string {
    const base = id.split("/").pop() ?? id;
    return base.length > 24 ? base.slice(0, 24) + "…" : base;
  }
  // "Model · Level": the chosen model, else the one the assistant reported.
  function showModel(): void {
    const backend = agent?.backend ?? "subscription";
    const model = agent?.model ?? reported;
    const known = MODELS.find(([id]) => model !== null && model.startsWith(id));
    const name = known
      ? known[1].split(" ")[0]!
      : model === null
        ? "Default"
        : backend === "api"
          ? shortModelId(model)
          : model;
    const level = EFFORTS.find(([id]) => id === agent?.effort);
    // The level shows only where the provider takes an effort setting.
    const takesEffort = backend !== "api" || modelList === null || modelList.effort;
    el["settings-label"].textContent = level && takesEffort ? name + " · " + level[1] : name;
    el["settings-key"].hidden = backend !== "api";
  }
  let agentConfig: ReturnType<typeof RunnerModule.readAgentConfig> | null = null;
  function createAgent(): void {
    const mine = ++generation;
    let config: RunnerModule.AgentConfig;
    try {
      config = runner!.readAgentConfig(extensionPath);
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== "ENOENT") throw error;
      // Standalone install: no agent.json (WSL Claude Code), API-key backend only.
      config = { schemaVersion: 1, model: null };
    }
    agentConfig = { ...config, extensionPath };
    const subscriptionAvailable = runner!.hasSubscriptionBackend(agentConfig);
    const model = stored(MODEL_KEY, MODELS),
      effort = stored(EFFORT_KEY, EFFORTS),
      backend = stored(BACKEND_KEY, BACKENDS);
    const api = !subscriptionAvailable || backend === "api";
    // With the list already loaded, the API backend starts on the remembered
    // (or default) model of the current provider.
    const apiModel =
      api && modelList !== null && modelList.provider !== null
        ? (storedApiModel(modelList.provider) ?? modelList.defaultModel ?? undefined)
        : undefined;
    agent = runner!.createAgent(
      {
        ...agentConfig,
        ...(model === null ? {} : { model }),
        ...(effort === null ? {} : { effort }),
        ...(api ? { backend: "api" as const } : {}),
        ...(apiModel == null ? {} : { apiModel })
      },
      (event) => {
        if (mine !== generation) return;
        if (event.type === "started") {
          reported = event.model;
          showModel();
        } else onEvent(event);
      }
    );
    showModel();
    ensureModels();
  }
  function setModel(model: string): void {
    try {
      agent?.setModel(model);
      if ((agent?.backend ?? "subscription") === "api") {
        const provider = modelList?.provider;
        if (provider !== null && provider !== undefined) remember(API_MODEL_KEY + provider, model);
      } else remember(MODEL_KEY, model);
    } catch (error) {
      flash(error instanceof Error ? error.message : "Could not change the model.");
    }
    showModel();
  }
  function setEffort(effort: string | null): void {
    try {
      agent?.setEffort(effort);
      remember(EFFORT_KEY, effort);
    } catch (error) {
      flash(error instanceof Error ? error.message : "Could not change thinking.");
    }
    showModel();
  }
  // A new backend cannot read the other's conversation: the thread starts over.
  function setBackend(backend: string): void {
    if (backend === (agent?.backend ?? "subscription")) return;
    try {
      agent?.setBackend(backend as "subscription" | "api");
      remember(BACKEND_KEY, backend);
    } catch (error) {
      flash(error instanceof Error ? error.message : "Could not change the backend.");
      return;
    }
    reported = null;
    if (el.thread.children.length > 0) resetThread();
    // A fresh list on every switch to API key: the key file may have changed
    // (npm run panel:api-key) or the last attempt failed.
    if (backend === "api" && !modelsLoading) modelList = null;
    showModel();
    if (backend === "api") ensureModels();
  }
  function setBusy(busy: boolean): void {
    el.send.hidden = busy;
    el.stop.hidden = !busy;
    input.disabled = busy;
    if (!busy) input.focus();
  }
  function resetThread(): void {
    nameGeneration++;
    pending.clear();
    stopStatus();
    footers = [];
    contextTokens = 0;
    showSize();
    turn = null;
    live = null;
    el.thread.replaceChildren();
    el.thread.hidden = true;
    el.start.hidden = false;
    attachments = [];
    showAttachments();
    setBusy(false);
    void refreshComps();
  }
  function newConversation(): void {
    if (chatOff) return;
    agent?.dispose();
    createAgent();
    resetThread();
  }
  function submit(): void {
    const text = input.value.trim();
    if (!text || !agent || agent.busy) return;
    closeMenu();
    const comp = target();
    const context: string[] = [];
    if (targetId !== null && comp)
      context.push('Target comp: "' + comp.name + '" (id ' + comp.id + ").");
    for (const attachment of attachments) context.push(attachment.context);
    showThread();
    endTurn();
    const bubble = make("li", "me", text);
    if (attachments.length > 0) {
      const chips = make("div", "chips");
      for (const attachment of attachments) chips.appendChild(chip("", attachment.label));
      bubble.appendChild(chips);
    }
    el.thread.appendChild(bubble);
    scroll();
    input.value = "";
    attachments = [];
    showAttachments();
    setBusy(true);
    showStatus("Starting");
    try {
      agent.send(context.length > 0 ? text + "\n\n" + context.join("\n") : text);
    } catch (error) {
      line("error", error instanceof Error ? error.message : "Could not send the message.");
      endTurn();
      setBusy(false);
    }
  }
  el.composer.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  });
  el.stop.addEventListener("click", () => {
    agent?.cancel();
    line("stopped", "Stopped. A plan already sent to After Effects still completes there.");
  });
  window.addEventListener("beforeunload", () => agent?.dispose());

  showComp();
  try {
    runner = requireNode(extensionPath + "/agent/runner.cjs") as typeof RunnerModule;
    createAgent();
  } catch (error) {
    chatOff = true;
    el["chat-note"].textContent =
      "Chat is off: " + (error instanceof Error ? error.message : "the agent could not start.");
    el["chat-note"].hidden = false;
    for (const id of ["send", "plus-button", "settings-button"] as const)
      (el[id] as HTMLButtonElement).disabled = true;
    input.disabled = true;
  }
  return {
    connection(kind) {
      if (kind !== "ok" && kind !== "error") return;
      void refreshComps();
    }
  };
}
