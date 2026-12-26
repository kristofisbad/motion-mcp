import { createHash } from "node:crypto";
import { agentError, isRecord, type AgentError, type EditPlan } from "@motion-mcp/contracts";
import { parseRevision } from "./stale-state";

// What the client was last shown, per comp and layer, so a plan written against
// an older revision is refused only when something it depends on changed. The
// host fence between the fresh read and the apply is unchanged: a rebased plan
// carries the revision that read returned.

/** One raw host read of a comp: every layer id in stack order, and full details. */
export interface CompRead {
  hostSessionId: string;
  revision: string;
  comp: unknown;
  order: number[];
  layers: unknown[];
}
export type ShownVerdict =
  /** The plan's revision is current, or this state cannot judge it: use the strict path. */
  | { kind: "strict" }
  | { kind: "refuse"; error: AgentError }
  /** Nothing the plan uses changed; notes name what else did. */
  | { kind: "current"; notes: string[] };

type Sections = Record<string, string>;
interface CompEntry {
  hostSessionId: string;
  session: string;
  comp: Sections | null;
  order: string | null;
  layers: Map<number, Sections>;
  // Something else changed unseen when a plan was last rebased: that plan's
  // result revision is current, but does not vouch for the whole comp.
  unseen: boolean;
  // Plans already applied here: an older revision must not let one run twice.
  applied: Set<string>;
}

// Follow the comp's current time, the selection or the stack, not the layer.
const VOLATILE_SECTIONS = new Set(["id", "index", "selected", "sourceRect", "world", "paths"]);
const MARKER_SECTIONS = ["compMarkers", "ownedMarkers"];
const COMP_IGNORED = new Set(["id", "name", "timeSeconds", "layerCount"]);
// Read at the current time, so they move with it on a keyed or expression-driven property.
const TIMED_VALUES = new Set([
  "value",
  "preExpressionValue",
  "expressionError",
  "pattern",
  "offset",
  "vertices"
]);
const ORDER_OPERATIONS = new Set([
  "setOrder",
  "precompose",
  "stagger",
  "sequenceLayers",
  "ownerAction"
]);
const NAMED_LAYERS = 20;

function animated(value: Record<string, unknown>): boolean {
  return (
    value.keyed === true ||
    value.expressionEnabled === true ||
    typeof value.keysOmitted === "number" ||
    (Array.isArray(value.keys) && value.keys.length > 0) ||
    (typeof value.keys === "number" && value.keys > 0)
  );
}
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!isRecord(value)) return value;
  // A separated Position leader follows its X/Y/Z keys without being keyed
  // itself; the children are listed and compared on their own.
  const timed = animated(value) || value.dimensionsSeparated === true;
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => !(timed && TIMED_VALUES.has(key)))
      .sort()
      .map((key) => [key, stable(value[key])])
  );
}
function stableText(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const { inkWidth: _width, inkHeight: _height, ...text } = value;
  // A keyed or expression-driven Source Text reports the style at the current time.
  if (animated(text) || text.expression === true)
    return stable({
      keys: text.keys,
      expressionText: text.expressionText,
      expressionLength: text.expressionLength
    });
  return stable(text);
}
// A keyed or expression-driven layer style property reads at the current time,
// so moving the playhead would look like a change. Its entry carries an
// `animated` map of property -> animation digest instead: compare that and
// drop the moving current values of the properties it names.
function stableStyles(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((styleKey) => {
        const entry = value[styleKey];
        if (!isRecord(entry) || !isRecord(entry.animated)) return [styleKey, stable(entry)];
        const animatedProps = entry.animated;
        return [
          styleKey,
          stable(
            Object.fromEntries(
              Object.keys(entry)
                .filter(
                  (key) =>
                    key === "animated" || !Object.prototype.hasOwnProperty.call(animatedProps, key)
                )
                .map((key) => [key, entry[key]])
            )
          )
        ];
      })
  );
}
function stableSection(key: string, value: unknown): unknown {
  if (key === "text") return stableText(value);
  if (key === "styles") return stableStyles(value);
  return stable(value);
}
function digest(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value) ?? "undefined")
    .digest("base64");
}
function layerSections(layer: Record<string, unknown>): Sections {
  return Object.fromEntries(
    Object.keys(layer)
      .filter((key) => !VOLATILE_SECTIONS.has(key))
      .map((key) => [key, digest(stableSection(key, layer[key]))])
  );
}
function compSections(comp: unknown): Sections {
  if (!isRecord(comp)) return {};
  return Object.fromEntries(
    Object.keys(comp)
      .filter((key) => !COMP_IGNORED.has(key))
      .map((key) => [key, digest(comp[key])])
  );
}
function changedSections(shown: Sections, now: Sections): string[] {
  return [...new Set([...Object.keys(shown), ...Object.keys(now)])]
    .filter((key) => shown[key] !== now[key])
    .sort();
}
function sameSections(a: Sections, b: Sections): boolean {
  for (const key of Object.keys(a)) if (a[key] !== b[key]) return false;
  for (const key of Object.keys(b)) if (a[key] !== b[key]) return false;
  return true;
}
function layerMap(layers: unknown[]): Map<number, Record<string, unknown>> {
  const map = new Map<number, Record<string, unknown>>();
  for (const layer of layers)
    if (isRecord(layer) && typeof layer.id === "number") map.set(layer.id, layer);
  return map;
}
// Every {id} in an operation. Ids that are not layers of the comp (project
// items) drop out later, so a new operation is covered without a list here.
function collectIds(value: unknown, into: Set<number>): void {
  if (Array.isArray(value)) for (const item of value) collectIds(item, into);
  else if (isRecord(value)) {
    if (typeof value.id === "number") into.add(value.id);
    for (const item of Object.values(value)) collectIds(item, into);
  }
}
// Layers a plan depends on: its targets, their parent chains and mattes.
function planLayers(
  plan: EditPlan,
  known: (id: number) => boolean,
  now: Map<number, Record<string, unknown>>
): Set<number> {
  const found = new Set<number>();
  for (const op of plan.operations) {
    collectIds(op, found);
    // Palette swaps without a layer list and copies by name reach every layer.
    if (
      (op.op === "recolor" && op.layers === undefined) ||
      ((op.op === "copyAnimation" || op.op === "copyEffects") && !Array.isArray(op.to))
    )
      for (const id of now.keys()) found.add(id);
  }
  for (const id of found) {
    if (!known(id)) {
      found.delete(id);
      continue;
    }
    // A Set visits members added while it is iterated, so this walks the chain.
    const layer = now.get(id);
    if (typeof layer?.parentId === "number") found.add(layer.parentId);
    if (isRecord(layer?.trackMatte) && typeof layer.trackMatte.layerId === "number")
      found.add(layer.trackMatte.layerId);
  }
  return found;
}
function named(ids: number[]): string {
  return (
    ids.slice(0, NAMED_LAYERS).join(", ") +
    (ids.length > NAMED_LAYERS ? " and " + (ids.length - NAMED_LAYERS) + " more" : "")
  );
}

function planDigest(plan: EditPlan): string {
  return digest([plan.target, plan.operations]);
}

export class ShownState {
  private readonly comps = new Map<number, CompEntry>();

  // The entry for this host session and project; an earlier one describes ids
  // that no longer mean anything.
  private entry(compId: number, hostSessionId: string, revision: string): CompEntry | null {
    const session = parseRevision(revision)?.session;
    if (session === undefined) return null;
    const known = this.comps.get(compId);
    if (known && known.hostSessionId === hostSessionId && known.session === session) return known;
    const created: CompEntry = {
      hostSessionId,
      session,
      comp: null,
      order: null,
      layers: new Map(),
      unseen: false,
      applied: new Set()
    };
    this.comps.set(compId, created);
    return created;
  }
  /** Comp settings, stack order and these layers were shown to the client. */
  showComp(compId: number, read: CompRead): void {
    const entry = this.entry(compId, read.hostSessionId, read.revision);
    if (!entry) return;
    entry.comp = compSections(read.comp);
    entry.order = read.order.join();
    this.showLayers(compId, read);
    // A read that details every layer vouches for the whole comp again; a
    // partial one (a results page, a plan's read-back of its touched layers)
    // leaves the unseen state standing.
    const detailed = new Set<number>();
    for (const layer of read.layers)
      if (isRecord(layer) && typeof layer.id === "number") detailed.add(layer.id);
    if (read.order.every((id) => detailed.has(id))) entry.unseen = false;
  }
  /** These layers were shown; `hidden` sections were left out of the reply. */
  showLayers(
    compId: number,
    read: Pick<CompRead, "hostSessionId" | "revision" | "layers">,
    hidden: readonly string[] = []
  ): void {
    const entry = this.entry(compId, read.hostSessionId, read.revision);
    if (!entry) return;
    for (const [id, layer] of layerMap(read.layers)) {
      const now = layerSections(layer);
      const before = entry.layers.get(id);
      for (const key of hidden) {
        delete now[key];
        if (before?.[key] !== undefined) now[key] = before[key];
      }
      entry.layers.set(id, now);
    }
  }
  forget(compId: number): void {
    this.comps.delete(compId);
  }
  /** Judge a comp plan against a fresh read of its comp. */
  check(plan: EditPlan, read: CompRead): ShownVerdict {
    if (!("compId" in plan.target)) return { kind: "strict" };
    const compId = plan.target.compId;
    const entry = this.comps.get(compId);
    // No entry for this host session: nothing was shown here, so the strict
    // path decides, as today.
    if (!entry) return { kind: "strict" };
    const exact = plan.target.expectRevision === read.revision;
    const expected = parseRevision(plan.target.expectRevision);
    const actual = parseRevision(read.revision);
    if (
      !expected ||
      !actual ||
      entry.hostSessionId !== read.hostSessionId ||
      entry.session !== actual.session ||
      expected.session !== actual.session ||
      expected.target !== actual.target
    )
      return { kind: "strict" };
    // An exact revision still compares what this session was shown: the
    // revision alone cannot vouch for layers the user changed since they were
    // read. An unseen entry keeps the full comparison below.
    if (exact && !entry.unseen) return this.checkShown(plan, read, entry, compId);
    if (!exact && entry.applied.has(planDigest(plan)))
      return {
        kind: "refuse",
        error: agentError("STALE_STATE", "This exact plan was already applied to the comp.", {
          hint:
            "Nothing was changed. If you want it a second time, call ae_inspect_comp for comp " +
            compId +
            " and resubmit with its revision."
        })
      };
    const now = layerMap(read.layers);
    const depends = planLayers(plan, (id) => now.has(id) || entry.layers.has(id), now);
    const changed: number[] = [];
    const details: string[] = [];
    const unknown: number[] = [];
    const gone: number[] = [];
    for (const id of [...depends].sort((a, b) => a - b)) {
      const layer = now.get(id);
      const shown = entry.layers.get(id);
      if (!layer) gone.push(id);
      else if (!shown) unknown.push(id);
      else {
        const sections = changedSections(shown, layerSections(layer));
        if (sections.length === 0) continue;
        // A section this client was never shown is not a change it can be told about.
        if (sections.every((key) => shown[key] === undefined)) unknown.push(id);
        else {
          changed.push(id);
          if (details.length < NAMED_LAYERS) details.push(id + " (" + sections.join(", ") + ")");
        }
      }
    }
    const problems: string[] = [];
    let inspectComp = false;
    if (changed.length > 0)
      problems.push(
        "layers changed since you last inspected them: " +
          details.join("; ") +
          (changed.length > details.length
            ? " and " + (changed.length - details.length) + " more"
            : "")
      );
    if (gone.length > 0) problems.push("layers no longer in the comp: " + named(gone));
    if (unknown.length > 0) problems.push("layers you have not inspected: " + named(unknown));
    const markers = plan.operations.some(
      (op) => (op.op === "addMarkers" || op.op === "removeOwnedMarkers") && "comp" in op.target
    );
    if (!entry.comp) {
      problems.push("comp settings you have not inspected");
      inspectComp = true;
    } else {
      const settings = changedSections(entry.comp, compSections(read.comp)).filter(
        (key) => markers || !MARKER_SECTIONS.includes(key)
      );
      if (settings.length > 0) {
        problems.push("comp settings changed: " + settings.join(", "));
        inspectComp = true;
      }
    }
    const reordered = entry.order !== read.order.join();
    // Changed layers outside the plan's dependencies: named in refusals and
    // notes, and remembered as unseen so a rebased plan's result revision
    // never vouches for them.
    const others = [...now]
      .filter(([id, layer]) => {
        if (depends.has(id)) return false;
        const shown = entry.layers.get(id);
        return shown !== undefined && changedSections(shown, layerSections(layer)).length > 0;
      })
      .map(([id]) => id);
    if (reordered && plan.operations.some((op) => ORDER_OPERATIONS.has(op.op))) {
      problems.push("the comp's layer list or stack order changed");
      inspectComp = true;
    }
    if (problems.length > 0) {
      // Until these layers are shown again, a current revision is compared too.
      entry.unseen = true;
      const again = [...changed, ...unknown];
      return {
        kind: "refuse",
        error: agentError(
          "STALE_STATE",
          "Something this plan uses is not as you last saw it. " +
            problems.join(". ") +
            "." +
            (others.length > 0
              ? " Other layers changed since you last inspected them: " +
                named(others) +
                ". Inspect them before editing them."
              : ""),
          {
            hint:
              "Nothing was changed. " +
              (inspectComp || gone.length > 0
                ? "Call ae_inspect_comp for comp " + compId
                : "Call ae_inspect_layers with compId " + compId) +
              (again.length > 0
                ? (inspectComp || gone.length > 0 ? " and ae_inspect_layers" : "") +
                  " with layerIds " +
                  JSON.stringify(again.slice(0, NAMED_LAYERS))
                : "") +
              ", then resubmit with the returned revision."
          }
        )
      };
    }

    const notes: string[] = [];
    if (!exact)
      notes.push(
        "The project changed after the inspection this plan used, but nothing the plan depends on did; it was checked against the current state."
      );
    if (others.length > 0)
      notes.push(
        "Other layers changed since you last inspected them: " +
          named(others) +
          ". Inspect them before editing them."
      );
    if (reordered) notes.push("The comp's layer list or stack order also changed.");
    entry.unseen = others.length > 0 || reordered;
    return { kind: "current", notes };
  }
  // Exact-revision comparison against what this session was shown. A current
  // revision proves nothing about layers the user changed since they were
  // last shown, so shown state that differs still refuses; state never shown
  // does not, as today. Changed layers outside the plan's dependencies are
  // named in notes, never refused.
  private checkShown(
    plan: EditPlan,
    read: CompRead,
    entry: CompEntry,
    compId: number
  ): ShownVerdict {
    const now = layerMap(read.layers);
    const depends = planLayers(plan, (id) => now.has(id) || entry.layers.has(id), now);
    const changed: number[] = [];
    const details: string[] = [];
    const gone: number[] = [];
    for (const id of [...depends].sort((a, b) => a - b)) {
      const shown = entry.layers.get(id);
      if (shown === undefined) continue;
      const layer = now.get(id);
      if (!layer) {
        gone.push(id);
        continue;
      }
      // A section never shown is not a change this client can be told about.
      const sections = changedSections(shown, layerSections(layer)).filter(
        (key) => shown[key] !== undefined
      );
      if (sections.length === 0) continue;
      changed.push(id);
      if (details.length < NAMED_LAYERS) details.push(id + " (" + sections.join(", ") + ")");
    }
    const problems: string[] = [];
    let inspectComp = false;
    if (changed.length > 0)
      problems.push(
        "layers changed since you last inspected them: " +
          details.join("; ") +
          (changed.length > details.length
            ? " and " + (changed.length - details.length) + " more"
            : "")
      );
    if (gone.length > 0) problems.push("layers no longer in the comp: " + named(gone));
    const markers = plan.operations.some(
      (op) => (op.op === "addMarkers" || op.op === "removeOwnedMarkers") && "comp" in op.target
    );
    // Comp settings only count when they were shown.
    if (entry.comp) {
      const settings = changedSections(entry.comp, compSections(read.comp)).filter(
        (key) => markers || !MARKER_SECTIONS.includes(key)
      );
      if (settings.length > 0) {
        problems.push("comp settings changed: " + settings.join(", "));
        inspectComp = true;
      }
    }
    // Stack order only counts for order operations and only when it was shown.
    const reordered = entry.order !== null && entry.order !== read.order.join();
    if (reordered && plan.operations.some((op) => ORDER_OPERATIONS.has(op.op))) {
      problems.push("the comp's layer list or stack order changed");
      inspectComp = true;
    }
    const others = [...now]
      .filter(([id, layer]) => {
        if (depends.has(id)) return false;
        const shown = entry.layers.get(id);
        return shown !== undefined && changedSections(shown, layerSections(layer)).length > 0;
      })
      .map(([id]) => id);
    // `unseen` stays as it is: an exact revision is always compared with what was
    // shown, and it must not start refusing layers that never were.
    if (problems.length > 0) {
      return {
        kind: "refuse",
        error: agentError(
          "STALE_STATE",
          "Something this plan uses is not as you last saw it. " +
            problems.join(". ") +
            "." +
            (others.length > 0
              ? " Other layers changed since you last inspected them: " +
                named(others) +
                ". Inspect them before editing them."
              : ""),
          {
            hint:
              "Nothing was changed. " +
              (inspectComp || gone.length > 0
                ? "Call ae_inspect_comp for comp " + compId
                : "Call ae_inspect_layers with compId " + compId) +
              (changed.length > 0
                ? (inspectComp || gone.length > 0 ? " and ae_inspect_layers" : "") +
                  " with layerIds " +
                  JSON.stringify(changed.slice(0, NAMED_LAYERS))
                : "") +
              ", then resubmit with the returned revision."
          }
        )
      };
    }
    if (others.length === 0 && !reordered) return { kind: "strict" };
    const notes: string[] = [];
    if (others.length > 0)
      notes.push(
        "Other layers changed since you last inspected them: " +
          named(others) +
          ". Inspect them before editing them."
      );
    if (reordered) notes.push("The comp's layer list or stack order also changed.");
    return { kind: "current", notes };
  }
  /** Layers this entry knows, read back after a plan together with the touched. */
  knownLayerIds(compId: number, hostSessionId: string, revision: string): number[] {
    const entry = this.entry(compId, hostSessionId, revision);
    return entry ? [...entry.layers.keys()] : [];
  }
  /**
   * A plan was applied: its client knows the resulting comp settings and the
   * layers it wrote. Pass null when that state could not be read back.
   */
  applied(
    compId: number,
    plan: EditPlan,
    before: CompRead,
    touched: readonly number[],
    after: CompRead | null
  ): void {
    const entry = this.entry(compId, before.hostSessionId, before.revision);
    if (!entry) return;
    entry.applied.add(planDigest(plan));
    const touchedSet = new Set(touched);
    for (const id of touched) entry.layers.delete(id);
    if (!after) return;
    const beforeLayers = layerMap(before.layers);
    const afterLayers = layerMap(after.layers);
    // The plan's own side effects must not stale what the client was shown: an
    // untouched known layer whose pre-plan digest matched the shown one takes
    // its post-plan digest; one that had already drifted stays stale.
    for (const [id, layer] of afterLayers) {
      if (touchedSet.has(id)) {
        entry.layers.set(id, layerSections(layer));
        continue;
      }
      const shown = entry.layers.get(id);
      const prior = beforeLayers.get(id);
      if (shown === undefined || prior === undefined) continue;
      if (sameSections(shown, layerSections(prior))) entry.layers.set(id, layerSections(layer));
    }
    // Comp settings and stack order are the client's own only when the
    // pre-plan state matched what was shown; an earlier change of the user's
    // stays a change.
    if (entry.comp === null || sameSections(entry.comp, compSections(before.comp)))
      entry.comp = compSections(after.comp);
    if (entry.order === null || entry.order === before.order.join())
      entry.order = after.order.join();
    // A read-back that leaves every layer's shown digest equal to its current
    // one vouches for the whole comp again.
    let allFresh = after.order.length > 0;
    for (const id of after.order) {
      const layer = afterLayers.get(id);
      const shown = entry.layers.get(id);
      if (!layer || shown === undefined || !sameSections(shown, layerSections(layer))) {
        allFresh = false;
        break;
      }
    }
    if (allFresh) entry.unseen = false;
    const present = new Set(after.order);
    for (const id of entry.layers.keys()) if (!present.has(id)) entry.layers.delete(id);
  }
}
