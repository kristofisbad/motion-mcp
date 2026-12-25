# Shapes, masks and mattes

Read this when you draw or change shape layers, strokes, gradients, masks or track mattes.

## Create and change shapes

- Rounded rectangle: pass `roundness` on
  `createShape` (`rect`) or `setRoundness {layer, vector, roundness}`.
- `createShape` also supports `shape: "star"` (`points` 3–128, `outerRadius`,
  `innerRadius`, optional `outerRoundness`/`innerRoundness` 0–100%, `rotation`)
  and multi-contour `shape: "path"` (`contours`: 2–32 geometries, ≤ 1024 total
  vertices, optional `fillRule: "nonZero"|"evenOdd"`, default `evenOdd` for
  holes). `setShapeGeometry {layer, vector, geometry}` patches or keys rect,
  ellipse, polystar, or path geometry (each field takes a static value or 1–60
  `{frame, value, ease}` keys; path morph keys must share vertex count and
  `closed` flag). To reuse or adjust an existing path, read its points with
  `ae_inspect_layers {layerIds, fields: ["paths"]}`: shape and mask paths come
  in the same `{vertices, inTangents, outTangents, closed}` format, per key when
  keyed. A path over the point budget is marked `omitted`; never trace a path
  from a render.

```json
{"op": "createShape", "ref": "star", "shape": "star", "points": 5, "outerRadius": 160, "innerRadius": 70, "outerRoundness": 15, "fill": "#F5C542", "position": [960, 540]}
{"op": "setShapeGeometry", "layer": {"ref": "morph"}, "vector": [1, 1], "geometry": {"path": [{"frame": 0, "value": {"vertices": [[-100,-100],[100,-100],[100,100],[-100,100]], "inTangents": [[0,0],[0,0],[0,0],[0,0]], "outTangents": [[0,0],[0,0],[0,0],[0,0]], "closed": true}, "ease": "easeOut"}, {"frame": 20, "value": {"vertices": [[0,-140],[140,0],[0,140],[-140,0]], "inTangents": [[0,0],[0,0],[0,0],[0,0]], "outTangents": [[0,0],[0,0],[0,0],[0,0]], "closed": true}, "ease": "easeIn"}]}}
```

- `convertToShapes` turns a text layer or a vector artwork layer (AI/EPS/PDF/SVG
  footage) into an editable shape layer with AE's own Layer > Create command:
  `{"op": "convertToShapes", "layer": {"id": 501}, "ref": "shapes"}`. The result
  reports `{createdLayerId, sourceLayerId}` and `ref` names the new shape layer
  for later ops. The source layer stays with its video switch off. Locked and
  other layer kinds refuse.

## Strokes, trims and gradients

- "Buttcap the lines" or "dash this stroke": one `setStroke` per inspected stroke
  with `stroke: {lineCap: "butt"}` or
  `stroke: {dashes: {pattern: [{dash: 12, gap: 6}], offset: 0}}` (`dashes: null`
  removes them); `lineJoin` (`miter`/`round`/`bevel`) works the same way, and
  `miterLimit` (1-100) only with a `miter` join. Dash, gap and offset take
  keyframes instead of a number, so "marching ants that grow" is one operation:
  `dashes: {pattern: [{dash: [{frame: 0, value: 4, ease: "linear"}, {frame: 40,
value: 16, ease: "easeOut"}], gap: 8}], offset: [{frame: 0, value: 0,
ease: "linear"}, {frame: 40, value: 24, ease: "linear"}]}`.
- Draw-on with Trim Paths: `setTrimPaths` with `group: [1], index: 3` (or an
  inspected `vector` path) and `trim: {start: 0, end: [{frame: 0, value: 0,
ease: "easeOut"}, {frame: 20, value: 100, ease: "easeIn"}], offset: 0}`.
- `setGradient {layer, vector, gradient}` patches an existing shape gradient
  fill or stroke; `{layer, group, index, kind: "fill"|"stroke", gradient}` adds
  one (and is addressable by later ops in the same plan). Fields: `type`
  (`linear`|`radial`), `start`/`end` (`[x, y]` ±16000), `highlightLength`
  (-100..100 %) and `highlightAngle` (deg) only on a radial gradient (set
  `type: "radial"` in the same patch; new gradients start linear), `opacity` (0–100), plus stroke-only
  `width` (0–16000), `lineCap`, `lineJoin`, `miterLimit` (1–100 under `miter`
  join). Numeric and point fields accept static values or 1–60 `{frame, value,
ease}` keys. Gradient colour stops (`colors`) are not scriptable and refuse
  `UNSUPPORTED` — use a Gradient Ramp effect (`ADBE Ramp`) for two-colour
  gradients, or let the user set stops in AE.

## Path modifiers

- Shape path modifiers (repeater fans, offset copies, zigzag/wiggle edges,
  rounded corners, path mergers, pucker/bloat, twist): `addShapeModifier
{layer, type, params?, group?}` appends one at the end of that group's contents
  — AE applies a modifier to the paths above it, so the end of a group makes it
  act on everything there. `group` defaults to `[]`, the layer's root Contents.
  Types: `repeater` (`copies`, `offset`, `composite` `above`|`below`, `anchor`,
  `position`, `scale`, `rotation`, `startOpacity`, `endOpacity`), `offsetPaths`
  (`amount`, `lineJoin` `miter`|`round`|`bevel`, `miterLimit`, `copies`,
  `copyOffset`), `mergePaths` (`mode` `merge`|`add`|`subtract`|`intersect`|
  `excludeIntersections`), `roundCorners` (`radius`), `wigglePaths` (`size`,
  `detail`, `points` `corner`|`smooth`, `wigglesPerSecond`, `correlation`,
  `temporalPhase`, `spatialPhase`, `randomSeed`), `zigZag` (`size`,
  `ridgesPerSegment`, `points`), `puckerBloat` (`amount`), `twist` (`angle`,
  `center`). `setShapeModifier {layer, modifier: [..], type, params}` edits the
  modifier at that inspected `vectors` path (numeric params also take keys, e.g.
  `offset: [{frame: 0, value: 0, ease: "easeOut"}, {frame: 20, value: 60, ease:
"easeIn"}]`); `removeShapeModifier {layer, modifier}` removes one. Ask
  `ae_capabilities {ops: ["addShapeModifier"]}` for every param, range and the
  exact rules. Leave out the params you do not care about: AE's own fresh values
  apply (a new repeater is at `copies` 1, `composite` `above`, scale 100%, a new
  Offset Paths at amount 10 with 1 copy, a new Zig Zag at size 5).

## Masks and track mattes

- Masks on any AV layer: `addMask {layer, ref?, mask}` adds a mask (`shape`:
  `{rect: {x, y, width, height}}`, `{ellipse: {x, y, width, height}}`, or
  `{path: {vertices, inTangents?, outTangents?, closed}}` in layer-space px;
  optional `mode` `add|subtract|intersect|lighten|darken|difference|none`,
  `inverted`, `feather: [x, y]` 0–1000, `expansion` ±16000, `opacity` 0–100,
  `name` 1–64 printable chars). `setMask {layer, mask, patch}` patches static
  fields (address by `{ref}` or 1-based inspected `{index}` from `maskItems`);
  `setMaskKeys {layer, mask, property: "path"|"feather"|"opacity"|"expansion",
keys: [{frame, value, ease?}]}` replaces keys (all `path` keys in one call
  must share a vertex count). `setExpression {layer, mask, property,
expression}` drives the same four properties; a `path` expression must return
  `createPath(...)`. `removeMask {layer, mask}` removes one mask — use
  it only when the user asked.
- Track matte: `{"op": "setTrackMatte", "layer": {"ref": "art"}, "matte":
{"ref": "map"}, "type": "alpha"}` (`alpha`, `alphaInverted`, `luma`,
  `lumaInverted`; the matte can sit anywhere in the stack). Linking turns the
  matte layer's video off, as in AE. `"matte": null` (no type) removes the link.
  A layer used as a matte cannot be deleted or precomposed until the link is
  removed; inspected layers show `adjustment`, `blendMode` and `trackMatte` when set.
