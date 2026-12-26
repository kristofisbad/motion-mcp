import { LIMITS, agentError, type JsonValue } from "@motion-mcp/contracts";
import { MotionAgentError } from "./errors";

// ae_check_project (0.10): one read-only report over the whole project. The host
// sends raw facts page by page (checkProject); everything is judged here.

export interface CheckedExpression {
  layerId: number;
  /** Display names from the layer down, joined with " > ". */
  path: string;
  error?: string;
  /** The expression is switched off. */
  off?: true;
  layers?: string[];
  comps?: string[];
  footages?: string[];
}
export interface CheckedComp {
  id: number;
  name: string;
  used: number;
  layerCount: number;
  layers: [id: number, name: string][];
  expressionCount: number;
  expressions: CheckedExpression[];
  /** Layers whose expressions were not all read. */
  cutLayers: number;
}
export interface CheckedItem {
  id: number;
  name: string;
  type: "footage" | "solid" | "folder";
  /** Comps using it; for a folder the number of items in it. */
  used: number;
  missing?: "missing" | "placeholder";
  file?: string;
  compIds?: number[];
}
export interface MissingFont {
  font: string;
  layerIds: number[];
  layerCount: number;
}
export interface ProjectCheckPage {
  itemCount: number;
  items: CheckedItem[];
  comps: CheckedComp[];
  next: { offset: number; layerOffset: number } | null;
  /** First page only; null when this After Effects cannot list used fonts. */
  missingFonts?: MissingFont[] | null;
}
export interface ProjectFacts {
  itemCount: number;
  items: CheckedItem[];
  comps: CheckedComp[];
  missingFonts: MissingFont[] | null;
  /** False when the time budget ended before the last item. */
  complete: boolean;
}

// Reads every page under one project revision until the end or the time budget.
export async function readProjectFacts(
  readPage: (params: { offset: number; layerOffset: number }) => Promise<{
    page: ProjectCheckPage;
    revision: string | undefined;
  }>,
  options: { budgetMs?: number; now?: () => number } = {}
): Promise<{ facts: ProjectFacts; revision: string | undefined }> {
  const now = options.now ?? Date.now,
    started = now(),
    budget = options.budgetMs ?? LIMITS.checkProjectBudgetMs;
  const facts: ProjectFacts = {
    itemCount: 0,
    items: [],
    comps: [],
    missingFonts: null,
    complete: true
  };
  const comps = new Map<number, CheckedComp>();
  let cursor: ProjectCheckPage["next"] = { offset: 0, layerOffset: 0 },
    revision: string | undefined;
  for (let first = true; cursor !== null; first = false) {
    if (!first && now() - started >= budget) {
      facts.complete = false;
      break;
    }
    const reply = await readPage(cursor);
    if (!first && reply.revision !== revision)
      throw new MotionAgentError(
        agentError("STALE_STATE", "The project changed while it was checked; run the check again.")
      );
    revision = reply.revision;
    const { page } = reply;
    if (first) facts.missingFonts = page.missingFonts ?? null;
    facts.itemCount = page.itemCount;
    facts.items.push(...page.items);
    // A comp that did not fit one page continues on the next.
    for (const comp of page.comps) {
      const known = comps.get(comp.id);
      if (known === undefined) {
        comps.set(comp.id, comp);
        facts.comps.push(comp);
        continue;
      }
      known.layers.push(...comp.layers);
      known.expressions.push(...comp.expressions);
      known.expressionCount += comp.expressionCount;
      known.cutLayers += comp.cutLayers;
    }
    cursor = page.next;
  }
  return { facts, revision };
}

interface NameUse {
  kind: "layer" | "comp" | "footage";
  name: string;
  /** The comp the layer name was looked up in. */
  compId?: number;
  comp?: string;
  found: boolean;
  /** How many layers, comps or items carry this name when more than one does. */
  sameName?: number;
  uses: number;
  usedBy: string[];
}
const PLACES = 3;
const cleanError = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 400);

function groupIds(entries: Iterable<readonly [id: number, name: string]>): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  for (const [id, name] of entries) {
    const ids = groups.get(name);
    if (ids === undefined) groups.set(name, [id]);
    else ids.push(id);
  }
  return groups;
}

// Turns the raw facts into the report; `limit` caps every list, never a count.
export function projectReport(
  facts: ProjectFacts,
  revision: string | undefined,
  limit: number = LIMITS.checkProjectList
): JsonValue {
  const { comps, items } = facts;
  const compById = new Map(comps.map((comp) => [comp.id, comp]));
  const compIdsByName = groupIds(comps.map((comp) => [comp.id, comp.name] as const));
  const footage = items.filter((item) => item.type !== "folder");
  const footageByName = groupIds(footage.map((item) => [item.id, item.name] as const));
  const layersByName = new Map(comps.map((comp) => [comp.id, groupIds(comp.layers)]));
  const layerPlace = new Map(
    comps.flatMap((comp) => comp.layers.map(([id, name]) => [id, { comp, name }] as const))
  );

  const uses = new Map<string, NameUse>();
  const quote = (
    kind: NameUse["kind"],
    name: string,
    matches: number,
    place: string,
    comp?: CheckedComp
  ) => {
    const key = JSON.stringify([kind, comp?.id ?? 0, name]);
    let use = uses.get(key);
    if (use === undefined) {
      use = {
        kind,
        name,
        ...(comp === undefined ? {} : { compId: comp.id, comp: comp.name }),
        found: matches > 0,
        ...(matches > 1 ? { sameName: matches } : {}),
        uses: 0,
        usedBy: []
      };
      uses.set(key, use);
    }
    use.uses += 1;
    if (use.usedBy.length < PLACES) use.usedBy.push(place);
  };
  const expressionErrors: JsonValue[] = [];
  let expressions = 0;
  for (const comp of comps) {
    expressions += comp.expressionCount;
    for (const entry of comp.expressions) {
      const layer = layerPlace.get(entry.layerId)?.name ?? "";
      const place = `comp "${comp.name}" > layer "${layer}" > ${entry.path}`;
      if (entry.error !== undefined)
        expressionErrors.push({
          compId: comp.id,
          comp: comp.name,
          layerId: entry.layerId,
          layer,
          property: entry.path,
          ...(entry.off ? { off: true } : {}),
          error: cleanError(entry.error)
        });
      for (const name of entry.comps ?? [])
        quote("comp", name, compIdsByName.get(name)?.length ?? 0, place);
      for (const name of entry.footages ?? [])
        quote("footage", name, footageByName.get(name)?.length ?? 0, place);
      // comp("X").layer("Y") names a layer of X, layer("Y") one of the own comp;
      // the text alone cannot tell them apart, so the comps it names go first.
      const named = (entry.comps ?? []).flatMap((name) => compIdsByName.get(name) ?? []);
      for (const name of entry.layers ?? []) {
        const owner =
          named.find((id) => layersByName.get(id)?.has(name)) ??
          (layersByName.get(comp.id)!.has(name) ? comp.id : undefined);
        const home = compById.get(owner ?? comp.id)!;
        quote("layer", name, layersByName.get(home.id)!.get(name)?.length ?? 0, place, home);
      }
    }
  }
  const nameUses = [...uses.values()];
  const quoted = (kind: NameUse["kind"], name: string, compId?: number) =>
    nameUses.find((use) => use.kind === kind && use.name === name && use.compId === compId)?.uses;

  const duplicateLayerNames = comps.flatMap((comp) =>
    [...layersByName.get(comp.id)!].flatMap(([name, ids]) => {
      if (ids.length < 2) return [];
      const inExpressions = quoted("layer", name, comp.id);
      return [
        {
          compId: comp.id,
          comp: comp.name,
          name,
          layers: ids.length,
          layerIds: ids.slice(0, LIMITS.checkProjectPlaces),
          ...(inExpressions === undefined ? {} : { inExpressions })
        }
      ];
    })
  );
  // A duplicate name that an expression looks up matters most: AE takes the top layer.
  duplicateLayerNames.sort((a, b) => (b.inExpressions ?? 0) - (a.inExpressions ?? 0));

  const missingFiles = items
    .filter((item) => item.missing !== undefined)
    .map((item) => ({
      id: item.id,
      name: item.name,
      ...(item.missing === "placeholder" ? { placeholder: true } : {}),
      ...(item.file === undefined ? {} : { file: item.file }),
      usedInComps: item.used,
      compIds: item.compIds ?? []
    }));
  const missingFonts = (facts.missingFonts ?? []).map((entry) => ({
    font: entry.font,
    layers: entry.layerCount,
    usedBy: entry.layerIds.map((id) => {
      const place = layerPlace.get(id);
      return {
        layerId: id,
        ...(place === undefined
          ? {}
          : { layer: place.name, compId: place.comp.id, comp: place.comp.name })
      };
    })
  }));
  const unusedItems = items
    .filter((item) => item.used === 0)
    .map((item) => {
      const inExpressions =
        item.type === "folder" ? undefined : quoted("footage", item.name, undefined);
      return {
        id: item.id,
        name: item.name,
        type: item.type,
        ...(inExpressions === undefined ? {} : { inExpressions })
      };
    });
  const topLevelComps = comps
    .filter((comp) => comp.used === 0)
    .map((comp) => {
      const inExpressions = quoted("comp", comp.name);
      return {
        id: comp.id,
        name: comp.name,
        ...(comp.layerCount === 0 ? { empty: true } : {}),
        ...(inExpressions === undefined ? {} : { inExpressions })
      };
    });
  // Names nothing carries first, then names several things share, then the most used.
  const rank = (use: NameUse) => (use.found ? (use.sameName === undefined ? 2 : 1) : 0);
  const namesInExpressions = nameUses.sort((a, b) => rank(a) - rank(b) || b.uses - a.uses);

  const lists: Record<string, unknown[]> = {
    expressionErrors,
    missingFiles,
    missingFonts,
    unusedItems,
    duplicateLayerNames,
    namesInExpressions,
    topLevelComps
  };
  const cutLayers = comps.reduce((sum, comp) => sum + comp.cutLayers, 0);
  const layersRead = comps.reduce((sum, comp) => sum + comp.layers.length, 0);
  const notes: string[] = [];
  if (!facts.complete)
    notes.push(
      `Time ran out after ${items.length + comps.length} of ${facts.itemCount} project items: the rest is unchecked, and found: false may be wrong. Run again with a larger timeoutMs.`
    );
  if (cutLayers > 0)
    notes.push(`${cutLayers} very large layers were not read fully; their expressions may differ.`);
  if (facts.missingFonts === null)
    notes.push("This After Effects cannot list the project's fonts, so fonts were not checked.");
  return {
    projectRevision: revision ?? null,
    complete: facts.complete && cutLayers === 0,
    checked: { items: items.length, comps: comps.length, layers: layersRead, expressions },
    counts: {
      ...Object.fromEntries(Object.entries(lists).map(([key, list]) => [key, list.length])),
      ...(facts.missingFonts === null ? { missingFonts: null } : {})
    },
    ...Object.fromEntries(
      Object.entries(lists)
        .filter(([, list]) => list.length > 0)
        .map(([key, list]) => [key, list.slice(0, limit)])
    ),
    ...(notes.length > 0 ? { notes } : {})
  } as unknown as JsonValue;
}
