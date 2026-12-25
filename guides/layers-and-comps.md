# Layers and comps

Read this when you change comp settings, the background, layer switches, parenting, alignment or grouping, or swap colours.

## Comp and background

- Background: `createSolid` at comp size centered in the comp, then
  `setOrder` with `index` equal to the comp's layer count after the creation
  (one-based, bottom of the stack) — or change the comp background color with
  `setCompSettings` (see below); say which one you changed.
- Comp settings: `{"op": "setCompSettings", "patch": {"background": "#101820",
"motionBlur": true, "shutterAngle": 270, "workArea": {"startFrame": 6,
"endFrame": 48}}}` patches the target comp (comp plans only, at most one per
  plan). `patch` is a nonempty subset of `size` ([w, h] 4–30000 px each; layers
  are not moved or scaled), `pixelAspect` (0.01–100), `frameRate` (1–999),
  `durationFrames` (int ≥ 1, ≤ 10800 s at the resulting fps), `background`
  (#RRGGBB), `workArea` ({startFrame ≥ 0, endFrame > startFrame, endFrame ≤
  durationFrames; frames at the post-patch fps), `motionBlur` (bool),
  `shutterAngle` (0–720) and `shutterPhase` (-360–360). A patch changing
  `frameRate` or `durationFrames` must be the plan's only operation — change
  them in their own plan, then inspect again. `ae_inspect_comp` reports the
  current `background`, `workArea`, `motionBlur`, `shutterAngle`, `shutterPhase`.

## Switches

- Layer switches: `setBlendMode` (`mode` in camelCase, e.g. `screen`, `add`,
  `multiply`, `overlay`, `softLight`, `colorDodge`, `stencilAlpha`);
  `setLayerEnabled` turns a layer's video on or off; `setLayerSwitches {layer,
switches}` patches any nonempty subset of `motionBlur`, `shy`, `locked`,
  `solo`, `collapseTransformation`, `adjustmentLayer`, `quality`
  (`best`|`draft`|`wireframe`) and `label` (0–16). AV switches refuse cameras
  and lights; unlock a locked layer with `locked: false` before editing it, and
  put `locked: true` last on that layer. A hidden layer still works
  as a matte or as an effect layer input such as Displacement Map Layer.

## Parent, anchor and measure

- Parent layers: `setParent {layer, parent, keep?}` defaults to `keep: "values"`
  (values stay as given, in parent space; the layer may move on screen, and a
  `Check:` warning fires if it moves by >50 px at frame 0). Pass
  `keep: "world"` to keep the layer where it is on screen (AE's normal
  parenting; AE rewrites its transform values, including keyed values), e.g.
  when parenting layers whose values were copied in comp space.
- Centre anchor: `centerAnchor {layer, frame?}` (default frame 0) moves Anchor
  Point to the layer's `sourceRectAtTime` centre and compensates static or
  keyed (including separated X/Y) Position so nothing moves on screen. Call it
  per copied text layer so each centres on its own content.
- Measure world geometry: pass `measureFrame` (integer frame) to
  `ae_inspect_layers` to get `world: {box: [left, top, width, height], anchor: [x, y]}`
  in comp space through the 2D parent chain (`world: null` for 3D/null/camera/light).

## Precompose

- Group layers: `precompose`; the result maps old ids to new ids
  (`movedLayerIds`). The precomp keeps the parent comp's size; a precomp
  reused in a longer comp keeps its own duration and can end early. If a large
  Corner Pin will scale the precomp up, raise the precomp resolution first —
  line effects inside are magnified — and note that masks on a pinned layer
  are in source space. Add `moveAttributes: false` to leave one layer's
  attributes in place (AE's "leave all attributes"): it accepts exactly one
  layer whose source is footage or a comp, keeps its keys, masks and effects and
  only swaps its source for the new comp, so the layer is reported as changed
  and its ID normally stays (`movedLayerIds` empty; if AE replaces the ID, the
  host reports the old-to-new pair there — re-read the layer rather than reusing
  an id from before the plan). Text, shape, null, camera and light layers refuse
  it.

## Align and distribute

- `align {layers, to: "comp"|"selection", x?: left|center|right, y?:
top|center|bottom, frame?: int}` and `distribute {layers (3+), axis: "x"|"y",
by?: "centers"|"gaps", frame?: int}` line layers up by their on-screen boxes
  (measured at `frame`, default 0). `to: "selection"` aligns to the union box
  of the listed layers (2+); `distribute` keeps the two outermost layers and
  spaces the rest evenly. Keyed Position keeps its animation (every key
  moves). 3D layers are measured through the active camera and move in X/Y.
  Refuses parented and null layers and expression or separated Position;
  created layers (`{ref}`) are fine.

```json
{"op": "align", "layers": [{"id": 10}, {"id": 11}, {"id": 12}], "to": "comp", "y": "center"}
{"op": "distribute", "layers": [{"id": 10}, {"id": 11}, {"id": 12}], "axis": "x", "by": "gaps"}
```

## Swap colours

- `recolor {map: {"#RRGGBB": "#RRGGBB"}, comps?, skipComps?, layers?}` swaps
  exact 8-bit hex colours across a comp plan or a project plan (up to 32 pairs,
  5000 writes). Covers shape fills/strokes (static and keys), effect colour
  params (static and keys), text fill/stroke (static and all Source Text keys),
  enabled layer style colours, and solid sources used only inside the chosen
  comps. Properties with expressions, gradient fills/strokes, locked layers and
  solids shared outside scope are skipped and reported in `data.recolored[]`.

```json
{ "op": "recolor", "map": { "#DA3743": "#1E6BFF" }, "comps": [12, 14], "skipComps": [19] }
```
