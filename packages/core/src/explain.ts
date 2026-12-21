import { BATCH_CONTRACT, KEY_PROPERTY_ALIASES, type JsonValue } from "@motion-mcp/contracts";

interface SummaryLayer {
  id: number;
  name: string;
  type: string;
  parentId: number | null;
}
interface ExplainedLayer extends SummaryLayer {
  threeD: boolean;
  locked: boolean;
  flags: { stretch: number; timeRemap: boolean };
  trackMatte: JsonValue;
  effects: unknown[];
  masks: number;
  keyed: { matchName: string; keys: number }[];
  expressions: unknown[];
  source: JsonValue;
  truncated: boolean;
  incomplete: boolean;
}
const transformMatchNames = new Set<string>(
  Object.values(KEY_PROPERTY_ALIASES).map((path) => path[1])
);

// What a plan cannot change on this layer, in words the AI can repeat.
function unsupported(layer: ExplainedLayer): string[] {
  const notes: string[] = [];
  // setLayerSwitches (shy, locked, label) still works on these layers.
  if (layer.type === "camera" || layer.type === "light")
    notes.push(
      "camera or light layer (transform, lens or light options, timing, order and switches only)"
    );
  if (layer.threeD) notes.push("3D layer (values are [x, y, z])");
  if (layer.locked) notes.push("locked (unlock with setLayerSwitches first)");
  if (layer.expressions.length > 0) notes.push("expressions (read-only)");
  // Catalog effects are editable (Stage 9b); others can only be removed, toggled or moved.
  if (
    layer.effects.some(
      (effect) =>
        !BATCH_CONTRACT.effects.matchNames.includes((effect as { matchName: string }).matchName)
    )
  )
    notes.push("effects outside the catalog (remove, enable or reorder only)");
  if (layer.trackMatte !== null) notes.push("track matte (precompose refused)");
  if (layer.flags.stretch !== 100) notes.push("time stretch (key retiming refused)");
  if (layer.keyed.some((entry) => !transformMatchNames.has(entry.matchName)))
    notes.push(
      "keys beyond transform (offsetKeys/scaleKeyTiming move them; setEffectKeys replaces effect keys)"
    );
  if (layer.truncated || layer.incomplete) notes.push("structure listing truncated");
  return notes;
}
// Combines the full layer summary (hierarchy, types) with one explainLayers page
// read under the same session pin and revision.
export function explainComp(
  comp: JsonValue,
  summary: SummaryLayer[],
  page: { layerCount: number; offset: number; layers: ExplainedLayer[] },
  revision: string
): JsonValue {
  const types: Record<string, number> = {};
  const children: Record<string, number[]> = {};
  for (const layer of summary) {
    types[layer.type] = (types[layer.type] ?? 0) + 1;
    if (layer.parentId !== null) (children[String(layer.parentId)] ??= []).push(layer.id);
  }
  const layers = page.layers.map((layer) => ({ ...layer, unsupported: unsupported(layer) }));
  const next = page.offset + page.layers.length;
  return {
    comp,
    revision,
    paging: {
      layerCount: page.layerCount,
      offset: page.offset,
      returned: page.layers.length,
      nextOffset: next < page.layerCount ? next : null
    },
    hierarchy: {
      roots: summary.filter((layer) => layer.parentId === null).map((layer) => layer.id),
      children
    },
    totals: {
      types,
      keyedLayers: layers.filter((layer) => layer.keyed.length > 0).length,
      keyedProperties: layers.reduce((sum, layer) => sum + layer.keyed.length, 0),
      expressions: layers.reduce((sum, layer) => sum + layer.expressions.length, 0),
      effects: layers.reduce((sum, layer) => sum + layer.effects.length, 0),
      masks: layers.reduce((sum, layer) => sum + layer.masks, 0),
      trackMattes: layers.filter((layer) => layer.trackMatte !== null).length,
      precomps: layers
        .filter((layer) => layer.type === "precomp")
        .map((layer) => ({ id: layer.id, source: layer.source }))
    },
    layers: layers as unknown as JsonValue
  } as JsonValue;
}
