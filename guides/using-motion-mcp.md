# Using Motion MCP

You control the user's open After Effects project through validated EditPlans.
You never send scripts, and expressions only through `setExpression` when the
user has turned them on; the server validates every plan, applies
it as one undo step, and refuses anything stale, unsupported or unsafe.

## Workflow

1. `ae_status` — connection, active comp, and the `projectRevision` that
   project-targeted plans (createComp) need.
2. `ae_inspect_comp` — comp settings, `revision`, and a compact layer list:
   ids, names, types, parents, selection, timing, keyed property counts and
   text strings.
3. `ae_inspect_layers` — full detail (values, keyframes, text style, shape
   `vectors` paths, source rect) for given layer ids, or the selected layers
   when `layerIds` is omitted. Use it before editing existing layers' values,
   keys, text style, fills or strokes. Pass `fields` (for example
   `["properties", "effects"]`) to skip large sections such as `vectors`; a long
   reply lists the layers left out in `omittedLayerIds`.
4. Write ONE EditPlan for the request and call `ae_apply_plan`. Add
   `"dryRun": true` to check a plan without changing AE.
5. Tell the user one Ctrl+Z in After Effects reverts the plan.
   `ae_undo_last` repeats those instructions; it never undoes anything itself.

`ae_capabilities` lists every supported operation, property, ease class and
limit. `ae_apply_plan` carries full signatures for core operations and lists
less common detail operations by name only. Call `ae_capabilities` with
`{"ops": ["addMask", ...]}` (1–20 names) to fetch exact signatures and rules for
any operation on demand without touching After Effects. `ae_list_fonts` returns
exact PostScript font names. `ae_list_effects` and `ae_describe_effect` describe
built-in effects and their parameters (matchName, type, native range, dropdown
items, keyable). `ae_motion_graph` shows a property's value and speed curve;
`ae_analyze_motion` measures the user's own comps (`save: true` only when they
ask you to remember their style).

## Plan shape

```json
{
  "schemaVersion": 1,
  "target": { "compId": 12, "expectRevision": "r1-..." },
  "intent": "Slide HELLO up 200 px",
  "assumptions": ["HELLO is the text layer id 431"],
  "operations": [
    {
      "op": "setKeyframes",
      "layer": { "id": 431 },
      "property": "position",
      "keys": [
        { "frame": 0, "value": [960, 640], "ease": "easeOut" },
        { "frame": 15, "value": [960, 440], "ease": "easeIn" }
      ]
    }
  ]
}
```

- `target.compId` and `expectRevision` come from the latest inspection. An
  older revision still works while nothing the plan uses changed since you last
  saw it: its layers, their parents and track mattes, the comp settings (and
  the stack order for ordering operations). Otherwise `STALE_STATE` names what
  to inspect again.
- New comp settings: ask the user for resolution, frame rate and duration in
  one question unless the request states them or says to match an existing
  comp; never pick defaults.
- New comps: target `{"project": true, "expectRevision": projectRevision}`
  with `createComp` operations (project plans also take the copy ops below),
  then build in the new comp with a second plan using its id and revision from
  `data.createdCompRevisions` (or `ae_inspect_comp`).
- Existing layers: `{"id": 431}` from the inspection. Layers created earlier in
  the same plan: `{"ref": "title"}`. Never guess ids or use names as identity.

## Units and values

- Time is integer frames at the comp's real frame rate (`frameRate` from the
  inspection): 2 seconds at 30 fps is 60 frames.
- Positions are comp pixels with the origin top-left; the center is
  `[width / 2, height / 2]`. Scale is percent `[100, 100]`; rotation is
  degrees; opacity is 0–100.
- Turn a layer 3D with `setLayerSwitches {"switches": {"threeD": true}}`; later
  operations of the same plan can already use Z. Every layer operation works on
  3D layers. Their `position`, `anchorPoint` and `scale` are `[x, y, z]` (a
  two-value write is refused, so Z is never lost; read the current values
  first) and they add `rotationX`, `rotationY` (degrees, `rotation` is Z) and
  `orientation` `[x, y, z]`. Turning `threeD` off drops Z and those rotations
  for good.
- Card flip: switch `threeD` on, then key `rotationY` 0 to 180 with
  `setKeyframes`. Animate turns with `rotationX`/`rotationY`: `orientation`
  takes the shortest way and wraps at 360.
- Cameras and lights: `createCamera` (`ref`, optional `name`, `position`,
  `pointOfInterest`, `zoom`, `oneNode`) and `createLight` (`ref`, optional
  `name`, `type` — "parallel"|"spot"|"point"|"ambient" — `position`,
  `pointOfInterest`, `intensity`, `color`) add them; later operations of the
  same plan can target the ref.
  Defaults keep the Z=0 plane looking unchanged: camera zoom = width × 50 / 36
  with position `[w/2, h/2, -zoom]` and point of interest `[w/2, h/2, 0]`; light
  position `[w/2, h/2, -w×25/36]`, point of interest `[w/2, h/2, 0]`, intensity
  100, color #FFFFFF. A one-node camera (`oneNode: true`) has no point of
  interest; ambient lights have no position or point of interest, point lights
  no point of interest. Existing cameras and lights can be moved, rotated,
  renamed, retimed, reordered, parented and duplicated; their `anchorPoint` is
  the point of interest.
- Lens, light and material options are ordinary properties, so `setProperty`,
  `setKeyframes`, `removeKeyframes`, `setKeyEase`, `setExpression`, `offsetKeys`
  and `scaleKeyTiming` take them: camera `zoom`, `depthOfField`,
  `focusDistance`, `aperture`, `blurLevel`, `irisShape`, `irisRotation`,
  `irisRoundness`, `irisAspectRatio`, `irisDiffractionFringe`, `highlightGain`,
  `highlightThreshold`, `highlightSaturation`; light `lightIntensity`,
  `lightColor` ("#RRGGBB"), `coneAngle`, `coneFeather`, `lightFalloff` (1 none,
  2 smooth, 3 inverse square), `falloffRadius`, `falloffDistance`,
  `lightCastsShadows`, `shadowDarkness`, `shadowDiffusion`; material options on
  3D layers `castsShadows`, `acceptsShadows`, `acceptsLights`,
  `lightTransmission`, `ambient`, `diffuse`, `specularIntensity`,
  `specularShininess`, `metal`. `depthOfField`, `irisShape` and `lightFalloff`
  keep hold keys only (omit the ease); `lightCastsShadows`, `castsShadows`,
  `acceptsShadows` and `acceptsLights` are static (no keys, no expression).
  What AE hides refuses: cone options are spot-only, falloff and shadow options
  are not on ambient lights, `falloffRadius`/`falloffDistance` need
  `lightFalloff` above 1 first (in this plan or an earlier one), and material
  options need a 3D layer (`setLayerSwitches` earlier in the same plan counts).
- Lights only affect 3D layers, and adding any light turns off AE's default
  lighting, so 3D layers go dark without a light on them — usually add an
  ambient fill light. Shadows need `lightCastsShadows: 1` on the light,
  `castsShadows: 1` on the caster and `acceptsShadows: 1` on the receiver.
  Depth of field needs `depthOfField: 1` with `focusDistance` and `aperture`.
- `copyAnimation` of anchor, position, scale or the whole transform needs both
  layers 2D or both 3D.
- Moving a layer in Z changes its screen position and size. To keep the
  layout, scale its XY offset from the camera axis by (distance + z) / distance.
- Colors are `"#RRGGBB"`.
- Properties: `anchorPoint`, `position`, `scale`, `rotation`, `opacity`, the
  3D ones above, `positionX`/`positionY`/`positionZ` once separated, and the
  camera, light and material options above.
- Ease: `linear`, `hold`, `ease`, `easeIn`, `easeOut`, or `custom` with explicit
  `incoming`/`outgoing` speed and influence. Names follow AE and describe one
  key: `easeOut` eases _leaving_ that key (slow start), `easeIn` eases
  _arriving_ at it (soft landing). The named eases are AE's gentle 33%.
- Stronger curves use `custom` with speed 0 and influence 0.1–100 per side:
  the start key's `outgoing` shapes the start, the end key's `incoming` the
  landing. A typical entrance: start `outgoing` 0.1 (fast start), end
  `incoming` 90 (long soft landing); an exit mirrors it; an S-curve uses 60–85
  on both. Give one entry per temporal dimension (scale 3, others 1).

## Recipes

- Create centered text: `createText` with `style.justify: "center"` and a font
  from `ae_list_fonts`, then `centerAnchor` on `{"ref": "..."}` in the same
  plan, then `setProperty` on `position` to `[width / 2, height / 2]` (for a
  slide-in or slide-up animation, use `setKeyframes` on `position` after
  `centerAnchor` with `[width / 2, height / 2]` as the final key).
- Find a comp: `ae_list_comps` with a `query` from the user's words; `usedIn: 0`
  marks top-level comps, `active` the open one.
- Change keyed values but keep the user's easing: read each key's `planEase`
  from `ae_inspect_layers` and pass it unchanged with the new value in
  `setKeyframes` (same frames). A key whose `planEase` is null has a curve no
  plan ease reproduces (mixed linear/Bézier sides, auto-Bézier, continuous,
  influence below 0.1); say that its easing will change before rewriting it.
- Slide or fade in: `setKeyframes` on `position` or `opacity`. A property
  that already has keys must have them removed (`removeKeyframes`) before a
  static `setProperty` — or replace them wholesale in one step with
  `setKeyframes` and `"replace": true`.
- Re-ease existing keys in place (values and times stay): `{"op": "setKeyEase",
"layer": {"id": 12}, "property": "rotation", "ease": "easeOut"}` — omit
  `frames` to re-ease every key, or list frames; `ease: "custom"` takes
  `incoming`/`outgoing` arrays of `{"speed": ..., "influence": ...}`.
- Motion path with auto-orient: keyframe `position` with per-key
  `"spatial": "bezier"` and `"inTangent"`/`"outTangent"` `[x, y]` offsets (or
  `"spatial": "auto"` to let AE derive them), then
  `{"op": "setAutoOrient", "layer": {"id": 12}, "mode": "alongPath"}`.
- Animate X only: `{"op": "setSeparateDimensions", "layer": {"id": 12},
"separate": true}` in one plan, then in a later plan (inspect again first)
  use `"property": "positionX"` in `setKeyframes`/`setProperty`. Separating
  moves the leader's keys onto X/Y, so remove them before a static write.
- Move without animation: `setProperty` with the new value per layer (read
  current values with `ae_inspect_layers`).
- Stagger: `{"op": "stagger", "layers": [{"id": 12}, {"id": 14}], "stepFrames": 2,
"order": "topToBottom"}`. The first layer in order keeps its in-point; each
  next one moves whole (keys included) to begin `stepFrames` later. Use
  `bottomToTop`, or `given` with your own order (for example sorted by inspected
  position). Selection click order is not inspected by plans; the panel names
  selected layers in click order when the user attaches them. Put `stagger` before other
  timing or order edits of the same layers; result indices refer to the
  expanded `setTiming` operations listed in the warnings.
- Shift all keys of a layer: `{"op": "offsetKeys", "layer": {"id": 12}, "frames": 10}`
  moves every keyframe of that layer (transform, effects, masks, shapes, text,
  time remap; not markers) and keeps its easing. Use `setTiming` `startFrame`
  instead to move the whole layer bar with its keys.
- Speed up or slow down: `{"op": "scaleKeyTiming", "layer": {"id": 12}, "factor":
0.8, "anchorFrame": 0}` scales key times around the anchor (0.8 = 25% faster)
  and snaps them to whole frames; add a trim-only `setTiming` (`inFrame`,
  `outFrame`) for the same layer if its bar should shrink too. A retimed layer
  takes no other key, start-time, duplicate or delete edit in the same plan.
- Markers: `{"op": "addMarkers", "target": {"comp": true}, "markers": [{"frame":
0, "comment": "1.1", "label": 1}, {"frame": 24, "comment": "1.2"}]}` adds comp
  markers; `"target": {"layer": {"id": 12}}` (or `{"ref"}`) adds layer markers.
  `frame` and `duration` are comp frames (frame + duration inside the comp),
  `comment` up to 255 characters, `label` 0-16 (AE label color). The inspection
  shows counts only: `compMarkers`, `markers`, `ownedMarkers`. Markers you add
  are tagged as yours: `replaceOwned: true` replaces only those first and
  `removeOwnedMarkers` removes only those; markers made by the user or other
  tools are never touched, and a new marker on a frame that already holds one
  of theirs is refused. Beats: with BPM `b`, the first downbeat at `t0`
  seconds and comp frame rate `f`, beat `n` (0-based) sits at frame
  `round((t0+n*60/b)*f)`. Name markers `bar.beat` (for example "3.1"), give
  downbeats label 1 (red) so they stand out, and use
  `replaceOwned: true` to redo a grid.
- Recolor a shape or animate its colour: `setFill`/`setStroke` with the `vector`
  path from the layer's inspected `vectors` (`fill.color` for static, or
  `fill.colorKeys` for `[{frame, value, ease}]` keyframes).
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
- Rounded rectangle / text tracking & justification: pass `roundness` on
  `createShape` (`rect`) or `setRoundness {layer, vector, roundness}`; pass
  `tracking` and `justify` (`left`|`center`|`right`) in `createText.style` or
  `setTextStyle.style`. Text detail beyond that: `leading` (0 = auto),
  `allCaps` or `smallCaps` (one caps state: setting one true replaces the
  other), `baselineShift`, and a text stroke via `strokeColor`
  (#RRGGBB), `strokeWidth` (0–1000), `strokeOverFill` (`applyStroke` turns on
  automatically when you set any stroke field). Give `createText` a `box:
{width, height}` to make paragraph (box) text instead of a point.
- Typewriter effect: one animator on the text layer hides characters and a keyed
  selector offset reveals them over time. Example plan:
  `{"op": "createText", "ref": "title", "text": "HELLO WORLD", "style": {"font":
"<from ae_list_fonts>", "size": 120, "fill": "#FFFFFF"}, "position": [960, 540]}`,
  then `{"op": "addTextAnimator", "layer": {"ref": "title"}, "ref": "type",
"name": "Typewriter", "properties": {"opacity": 0}, "selector": {"basedOn":
"characters", "shape": "square", "start": 0, "end": 100, "offset": [{"frame": 0,
"value": 100, "ease": "linear"}, {"frame": 24, "value": 0, "ease": "easeOut"}]}}`.
  `basedOn` is `characters`, `charactersExcludingSpaces`, `words` or `lines`;
  `shape` is `square`, `rampUp`, `rampDown`, `triangle`, `round` or `smooth`;
  `start`/`end`/`offset` are percents (-10000..10000) or ascending
  `{frame, value, ease?}` keys (they are always written on the selector's
  percent range, so the host keeps the range units on percentage). Animate the text itself with `setTextKeys`
  (`keys: [{"frame": 0, "text": "HELLO"}, {"frame": 30, "text": "HELLO WORLD"}]`
  writes hold keys on Source Text).
- Word reveal (or per-character colour): same animator with `basedOn: "words"`
  and a soft shape, e.g. `{"op": "addTextAnimator", "layer": {"ref": "box"},
"ref": "reveal", "properties": {"opacity": 0, "fillColor": "#33C2FF"},
"selector": {"basedOn": "words", "shape": "rampDown", "start": 0, "end": 100,
"offset": 0}}` on box text (`createText` with `box: {width: 800, height:
200}`). Restyle single characters without touching the rest with
  `{"op": "setTextRangeStyle", "layer": {"ref": "box"}, "start": 0, "length": 4,
"style": {"fill": "#FF5A36", "smallCaps": true}}` (`start` is 0-based; font,
  justify and leading cannot change inside a range). Edit or remove an existing
  animator with `setTextAnimatorSelector {layer, animator: {"ref": "reveal"},
"patch": {"shape": "triangle", "end": 80}}` or `removeTextAnimator {layer,
animator: {"ref": "reveal"}}`; `ae_inspect_layers` lists a text layer's
  `textAnimators` (name, properties, selectors) so you can address existing ones
  by `{index}` on `{id}` layers. Ask `ae_capabilities {ops: ["addTextAnimator"]}`
  for the full signature and bounds.
- Add an effect: `{"op": "addEffect", "layer": {"ref": "card"}, "effect":
"ADBE Glo2", "effectRef": "glow", "params": {"Glow Radius": 40, "Glow Colors":
"A & B Colors", "Color A": "#FF8800"}}`. Name parameters by matchName or exact
  name; values use the native units and ranges from `ae_describe_effect`
  (numbers, `true`/`false` checkboxes, dropdown item names or 1-based indexes,
  `"#RRGGBB"`, `[x, y]` layer-space points, `{"id"}`/`{"ref"}`/`null` for layer
  parameters such as Displacement Map Layer). Params are written in the given
  order. At most 16 effects per layer and 64 effect operations per plan.
- Edit an effect: address it by `{"ref": "glow"}` (created earlier in the
  plan) or by `{"index": 2, "matchName": "ADBE Glo2"}` from the layer's
  inspected `effects`. Inspected indices name the effect as inspected even
  after earlier removes or moves in the same plan. A duplicate made in this
  plan has no inspected effects yet, so its copied effects cannot be edited by
  index here; inspect it and edit them in a second plan. `setEffectParams` writes
  static values and removes that parameter's keys; `setEffectKeys` replaces
  all keys of one parameter (`ease`: linear, hold, ease, easeIn, easeOut, or `custom` with one
  `incoming`/`outgoing` entry; checkboxes and dropdowns use hold); `setEffectEnabled`, `setEffectOrder`
  (final 1-based index) and `removeEffect` do what they say.
- Adjustment layer: `{"op": "createAdjustment", "ref": "grade"}` makes a
  comp-size adjustment layer covering the whole comp; its effects apply to
  every layer below it.
- Layer switches: `setBlendMode` (`mode` in camelCase, e.g. `screen`, `add`,
  `multiply`, `overlay`, `softLight`, `colorDodge`, `stencilAlpha`);
  `setLayerEnabled` turns a layer's video on or off; `setLayerSwitches {layer,
switches}` patches any nonempty subset of `motionBlur`, `shy`, `locked`,
  `solo`, `collapseTransformation`, `adjustmentLayer`, `quality`
  (`best`|`draft`|`wireframe`) and `label` (0–16). AV switches refuse cameras
  and lights; unlock a locked layer with `locked: false` before editing it, and
  put `locked: true` last on that layer. A hidden layer still works
  as a matte or as an effect layer input such as Displacement Map Layer.
- Masks on any AV layer: `addMask {layer, ref?, mask}` adds a mask (`shape`:
  `{rect: {x, y, width, height}}`, `{ellipse: {x, y, width, height}}`, or
  `{path: {vertices, inTangents?, outTangents?, closed}}` in layer-space px;
  optional `mode` `add|subtract|intersect|lighten|darken|difference|none`,
  `inverted`, `feather: [x, y]` 0–1000, `expansion` ±16000, `opacity` 0–100,
  `name` 1–64 printable chars). `setMask {layer, mask, patch}` patches static
  fields (address by `{ref}` or 1-based inspected `{index}` from `maskItems`);
  `setMaskKeys {layer, mask, property: "path"|"feather"|"opacity"|"expansion",
keys: [{frame, value, ease?}]}` replaces keys (all `path` keys in one call
  must share a vertex count). `removeMask {layer, mask}` removes one mask — use
  it only when the user asked.
- Track matte: `{"op": "setTrackMatte", "layer": {"ref": "art"}, "matte":
{"ref": "map"}, "type": "alpha"}` (`alpha`, `alphaInverted`, `luma`,
  `lumaInverted`; the matte can sit anywhere in the stack). Linking turns the
  matte layer's video off, as in AE. `"matte": null` (no type) removes the link.
  A layer used as a matte cannot be deleted or precomposed until the link is
  removed; inspected layers show `adjustment`, `blendMode` and `trackMatte`.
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
- Time remap: `{"op": "setTimeRemap", "layer": {"id": 501}, "enabled": true,
"keys": [{"frame": 0, "sourceFrame": 12}, {"frame": 24, "sourceFrame": 96,
"ease": "hold"}]}`. AE remaps only a source with duration, so it needs a comp
  layer (place one with `placeComp`) or timed video/audio footage; solids, stills,
  adjustment, text, shape and null layers are refused. Each key says which comp
  `frame` shows which `sourceFrame` of the source, both integer comp frames,
  `ease` `linear` (default) or `hold`. Time Remapping is the layer's own
  `ADBE Time Remapping` property (the same object as its Time Remapping switch),
  not a property group. Switching
  it on without `keys` keeps AE's two defaults (the layer's
  start and end showing the source's start and end); switching it off (`false`)
  drops its keys. Keys and `offsetKeys`/`scaleKeyTiming` cannot touch the same
  layer in one plan.
- `freezeFrame` holds one source frame for the whole layer:
  `{"op": "freezeFrame", "layer": {"id": 501}, "frame": 48}` keeps the layer's
  bar and shows source frame 48 throughout.
- `setTimeStretch` speeds a layer up or slows it down:
  `{"op": "setTimeStretch", "layer": {"id": 501}, "percent": 50}` halves the
  layer's bar (it plays twice as fast), `200` doubles it (slow motion) and
  `-100` plays it backwards at the same length. Percent is nonzero, 0.1–10000 in
  absolute value; the in-point stays and the bar scales by |new| / |old|, and
  AE carries existing keys and markers along with the layer's time. 0 is refused — use `freezeFrame`. A
  layer that already has Time Remapping on cannot be stretched (its duration
  comes from the keys): reset the remapping, stretch, then remap. Retime keys on
  a stretched layer only after setting the stretch back to 100.
- `sequenceLayers` lays layers end to end like Keyframe Assistant > Sequence
  Layers:
  `{"op": "sequenceLayers", "layers": [{"id": 501}, {"id": 502}, {"id": 503}],
"overlapFrames": 6, "startFrame": 0}` starts the first at `startFrame`
  (default 0) and each next where the previous one ends minus `overlapFrames`
  (negative leaves a gap); durations and trim points are kept, and re-running
  the same sequence changes nothing.
- `convertToShapes` turns a text layer or a vector artwork layer (AI/EPS/PDF/SVG
  footage) into an editable shape layer with AE's own Layer > Create command:
  `{"op": "convertToShapes", "layer": {"id": 501}, "ref": "shapes"}`. The result
  reports `{createdLayerId, sourceLayerId}` and `ref` names the new shape layer
  for later ops. The source layer stays with its video switch off. Locked and
  other layer kinds refuse.

### Place existing comps (Figma to AE screens)

Screens from Figma to AE arrive as comps: find them with `ae_list_comps`, look
inside with `ae_inspect_comp`/`ae_inspect_layers` on that comp, place them in
the main comp with `placeComp`, then animate the placed layer
(position/scale/opacity keys, effects) like any layer; edit inside the screen
comp with a plan targeting that comp.

```json
{ "op": "placeComp", "ref": "screen", "comp": 42, "startFrame": 15, "above": { "id": 10 } }
```

### Project housekeeping (folders, move, rename)

Discover project item IDs and `projectRevision` with `ae_list_items` (filter by `query`, `type: comp|footage|folder|solid`, `folderId`, `offset`, `limit ≤ 200`). Footage entries also report `footageKind` (`video|audio|still|sequence|vector|missing|placeholder`), `durationFrames`, `frameRate`, `hasVideo`, `hasAudio`, `width` and `height` (audio-only items without a frame duration report `durationSeconds` and `frameRate: null` instead). In a project-targeted plan (`target: {project: true, expectRevision}`), organize items with `createFolder`, `moveItems` (1–200 unique items, `to: Folder`), and `renameItem` (`Item = {id} | {ref}` from earlier `createComp`/`createFolder`/`importFile`; `Folder = Item | {root: true}`; names 1–255 printable; no delete). Moving a folder into itself/descendants or moving/renaming root refuses before mutating; moving an item already in the destination is a no-op.

```json
{"op": "createFolder", "ref": "comps", "name": "01 Comps"}
{"op": "moveItems", "items": [{"id": 12}], "to": {"ref": "comps"}}
{"op": "renameItem", "item": {"id": 12}, "name": "Main Comp"}
```

`rename` and `renameItem` refuse (`UNSUPPORTED`) when an expression quotes the
old name, and list the places: After Effects does not rewrite them. Keep the
name, or pass `expressions: "keep"` and then set the new expression text.

### Import and assets (video, audio, sequences, SVG, layered PSD/AI, source swaps)

In a project-targeted plan, import local files (Windows `C:\...` or macOS `/...`) with `importFile` and place them into a comp in the same plan with `placeItem`:

```json
{"op": "importFile", "ref": "clip", "file": "C:\\assets\\hero.mp4"}
{"op": "importFile", "ref": "vo", "file": "C:\\assets\\voice.wav"}
{"op": "importFile", "ref": "seq", "file": "C:\\assets\\shot_0001.png", "sequence": true, "frameRate": 24}
{"op": "importFile", "ref": "ui", "file": "C:\\assets\\screens.psd", "as": "compCroppedLayers"}
{"op": "placeItem", "ref": "lClip", "comp": {"id": 12}, "item": {"ref": "clip"}, "position": [960, 540], "startFrame": 0}
{"op": "placeItem", "ref": "lVo", "comp": {"id": 12}, "item": {"ref": "vo"}, "startFrame": 10}
```

- Whitelisted extensions: video (`mp4/mov/m4v/avi/webm/mxf`), audio (`wav/mp3/aac/m4a/aif/aiff`), image (`png/jpg/jpeg/tif/tiff/exr/psd/tga/bmp/gif`), vector (`ai/eps/pdf/svg`). `as: "comp" | "compCroppedLayers"` works on `psd`/`ai` only; `sequence: true` and `frameRate` (1–120) work on image extensions only. Imported items go into the owned `"Motion MCP Assets"` folder unless `folder` is given.
- `placeItem` also works in a comp-targeted plan with existing item `{id}` (and optional `above`); omit `position` for audio-only items. Placing a comp into a comp the same plan already placed into it refuses `INVALID_VALUE` before mutating.
- Swap an existing footage/precomp layer's source in a comp plan with `replaceSource {layer, item: {id}}` (refuses text/shape/null/solid/adjustment/camera/light and comp cycles; locked layers refuse, 3D layers are allowed).
- Relink a file-based footage item in a project plan with `replaceFootage {item, file, sequence?}` (refuses solids, placeholders, comps and folders; the result reports the comps using the item as `usedIn`; the replacement may not change the footage kind — video to audio or still to video refuses `INVALID_VALUE`). Ask `ae_capabilities {ops: ["importFile", "placeItem", "replaceSource", "replaceFootage"]}` for exact signatures.

### Copy animation and effects across comps

Use a project plan (`target: {project: true, expectRevision}` from
`ae_status`) and address layers as `{compId, id}`:

```json
{"op": "copyAnimation", "from": {"compId": 12, "id": 431},
 "to": {"comps": [13, 14], "match": "restaurant-*"}, "timing": true}
{"op": "copyEffects", "from": {"compId": 12, "id": 431},
 "to": [{"compId": 13, "id": 502}], "replace": true}
```

Keys, eases, tangents and roving are copied exactly; expressions only with
`"expressions": true` when the user enabled them (see below). Inside one comp
the same ops work in a comp plan with `{id}` layers.

### Copy whole layers into another comp

`copyLayers` (project plans) copies layers with their keys, effects, masks,
styles, expressions and timing. Copies land on top of the comp in the listed
order:

```json
{
  "op": "copyLayers",
  "layers": [
    { "compId": 12, "id": 431 },
    { "compId": 12, "id": 428 }
  ],
  "comp": { "id": 13 }
}
```

`comp` can also be the `{ref}` of a comp created earlier in the plan. Parents,
track mattes and layer parameters of effects follow only when that layer is in
the same `layers` list, so list them together. The result's `data.copiedLayers`
maps each `sourceId` to its new `layerId` and names every dropped link and
failing expression. Inside one comp use `duplicate`.

### Expressions and presets

Ready-made springs, hops, squash and follow-through: the `expressions` guide.

Prefer keys, `copyAnimation`, owner actions or an `applyPreset`: they are
reviewable and animate predictably. `setExpression` exists only when the user
enabled expressions (the tool description lists it; otherwise the plan is
refused with the settings command). Use it for rigs that follow a value, such as
an orbit or pivot, driven by Expression Controls that typed operations create
(`ADBE Slider Control`, `ADBE Angle Control`, `ADBE Point Control`):

```json
{"op": "addEffect", "layer": {"ref": "dot"}, "effect": "ADBE Slider Control",
 "effectRef": "r", "name": "Radius", "params": {"Slider": 120}}
{"op": "setExpression", "layer": {"ref": "dot"}, "property": "position",
 "expression": "c = thisComp.layer(\"Pivot\").transform.position;\nr = effect(\"Radius\")(\"Slider\");\nc + [Math.cos(time * 2) * r, Math.sin(time * 2) * r]"}
{"op": "setExpression", "layer": {"ref": "dot"}, "effect": {"ref": "r"},
 "property": "Slider", "expression": null}
```

With `vector` (the path from `ae_inspect_layers`) it drives one value of a shape
layer: `path`, `size`, `position`, `roundness`, star values, fill and stroke
`color`, `opacity` and `width`, trim `start`, `end` and `offset`, and the numeric
modifier values. On a shape group it drives the group transform (`anchorPoint`,
`position`, `scale`, `skew`, `skewAxis`, `rotation`, `opacity`), and on a solid
stroke its dash slots (`dash1`, `gap1` … `dash3`, `gap3`, `dashOffset`) — a slot
takes an expression only while it exists, so add the dashes with `setStroke`
first (with `"offset": 0` for `dashOffset`); each slot keeps its own expression. Marching dashes:

```json
{"op": "setStroke", "layer": {"id": 431}, "vector": [1, 2],
 "stroke": {"dashes": {"pattern": [{"dash": 12, "gap": 8}], "offset": 0}}}
{"op": "setExpression", "layer": {"id": 431}, "vector": [1, 2], "property": "dashOffset",
 "expression": "time * -60"}
```

A wrong name is refused with the names that part has. A path expression must
return a path:

```json
{"op": "setExpression", "layer": {"id": 431}, "vector": [1, 3], "property": "end",
 "expression": "thisComp.layer(\"Progress\").effect(\"Amount\")(\"Slider\")"}
{"op": "setExpression", "layer": {"id": 431}, "vector": [1, 1], "property": "path",
 "expression": "createPath([[0, 0], [time * 100, 0]], [], [], false)"}
```

Plain JavaScript only: no `system`, `eval`, `File`, `app`, `$`, template or regex
literals; at most 4000 characters. If AE reports an error the expression is
removed again and the plan fails with AE's message. `applyPreset {layer, file}`
loads an `.ffx` (absolute Windows or macOS path) from AE's own Presets folder or the
user's User Presets; presets with effects outside `ae_list_effects` are refused.
For a Colorama palette use `addEffect` with `outputCycle` (effects guide), never
the generated file.
Apply presets last on a layer and inspect it again before editing the effects
they added (`data.presets[].added` lists their indices).

## Recolor and font swap

- `recolor {map: {"#RRGGBB": "#RRGGBB"}, comps?, skipComps?, layers?}` swaps
  exact 8-bit hex colours across a comp plan or a project plan (up to 32 pairs,
  5000 writes). Covers shape fills/strokes (static and keys), effect colour
  params (static and keys), text fill/stroke (static and all Source Text keys),
  enabled layer style colours, and solid sources used only inside the chosen
  comps. Properties with expressions, gradient fills/strokes, locked layers and
  solids shared outside scope are skipped and reported in `data.recolored[]`.
- `fitFont {layers, font, keep?: "width"|"size", respace?: bool, frame?: int}`
  swaps the PostScript font on one or more text layers (including all Source
  Text keys), scales size to match the old ink width at `frame` (default 0)
  when `keep: "width"` (default), and compensates Position (static or every
  key) to keep the visual centre. Set `respace: true` (≥2 layers, left to
  right) to preserve horizontal ink-box gaps across separate letter-group
  layers. Refuses multi-style text documents and keyed/expression Scale or
  Rotation.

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
{"op": "recolor", "map": {"#DA3743": "#1E6BFF"}, "comps": [12, 14], "skipComps": [19]}
{"op": "fitFont", "layers": [{"id": 10}, {"id": 11}], "font": "Inter-Bold", "keep": "width", "respace": true}
{"op": "align", "layers": [{"id": 10}, {"id": 11}, {"id": 12}], "to": "comp", "y": "center"}
{"op": "distribute", "layers": [{"id": 10}, {"id": 11}, {"id": 12}], "axis": "x", "by": "gaps"}
```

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

## Results and failures

- `status: "ok"` — applied as one undo step. `data.createdRefs` maps each
  plan ref to its new layer id; `revision` is the comp's new revision: use
  it as `expectRevision` for the next plan in the same comp without
  inspecting again. A plan in one comp does not force you to inspect another
  comp again. A warning may name layers someone else changed: inspect those
  before editing them. Project plans always need the current `projectRevision`.
- Created text is center-justified on its baseline, so `position` places the
  baseline, not the visual middle. To center it, set `anchorPoint` to the
  middle of the inspected `sourceRect`.
- `status: "error"` with `partialChanges: false` — nothing changed. Fix the
  plan (inspect again for `STALE_STATE` or `LAYER_NOT_FOUND`) and retry.
- `status: "partial"` or `partialChanges: true` — AE may have changed. Do not
  repeat the plan. Inspect again and tell the user; one Ctrl+Z reverts the
  partial undo group.
- `AE_BUSY` — a previous request is still running in AE. Wait, then inspect.
  When `aeDetail` starts with `AE dialog open:`, AE is showing a modal dialog:
  ask the owner to close it in After Effects, then inspect and retry. Nothing
  was changed unless the error reports `partialChanges`.
- `CANCELLED` — the user stopped the plan. `operationIndex` is the first
  operation that did not run; earlier ones stay applied in one undo step. Tell
  the user what completed and do not re-apply unless they ask.
- `PROTOCOL_MISMATCH` or `connected: false` from `ae_status` — follow the
  returned hint or `recovery` steps and tell the user; do not retry blindly.

## Rules

- Only delete or change layers the user asked about. Layers this tool created
  are marked `owned: true`.
- Never claim the project was saved; this tool never saves, closes or replaces
  the user's project.
- If a request needs something not in `ae_capabilities` (expressions when
  disabled, third-party effects), say so instead of approximating it.
