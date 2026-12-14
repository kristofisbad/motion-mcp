# Operation and host contracts

Binding rules for plans, batches and inspection. Code in
`packages/contracts` (`plan.ts`, `batch.ts`, `inspection.ts`) and the ES3
host must match these; change both together with tests.

## Identity and addressing

- **Layers:** addressed by native `Layer.id` and `app.project.layerByID()`,
  verified on AE 26.5. IDs are scoped to the current project; index and name
  are display hints only. Reorder preserves IDs, duplicates receive new IDs,
  and save/reopen preserves the resulting IDs. **Precompose replaces moved
  layers' IDs.** Return the new IDs and invalidate stale references/revisions;
  subsequent plans inspect again rather than recover targets by name. A stale
  or missing ID fails with `LAYER_NOT_FOUND`, never "closest match".
- **Comps / items:** addressed by `item.id`.
- **Properties:** addressed by **matchName paths**, never localized display
  names. Example: `["ADBE Transform Group", "ADBE Position"]`. The compiler
  owns a table of friendly aliases → matchName paths (`position`, `scale`,
  `rotation`, `opacity`, `anchorPoint`, `fill.color`, `text.sourceText`...).
- **Separated dimensions:** if Position has separated X/Y (D27), the
  `positionX`/`positionY` aliases target `ADBE Position_0`/`_1`; while joined
  they refuse with a clear error; never write the wrong property silently.
- **Time:** plans use **frames** (integers). The host converts with
  `comp.frameDuration`. Comp frame rate is always read, never assumed.

## Ownership marker

Layers and backing project resources created by this tool get a comment marker:
`AEMotionAgent:v1 task=<taskId> tpl=<templateId?>`. Rules:

- Created layers are always marked; user layers are never re-marked.
- Existing non-owned comment text is preserved.
- "Remove what the agent created" only touches marked layers. Layer deletion
  never implicitly deletes backing footage/folders; those may be shared.
- Native null/solid creation tags only new backing footage and newly created
  native source folders. Never tag, rename or adopt existing project items.
- Editing user layers is allowed only through explicit edit operations the
  user asked for, inside the undo group.

## EditPlan

The unit the AI submits for create/edit work.

```json
{
  "schemaVersion": 1,
  "target": { "compId": 12, "expectRevision": "r1-inspected" },
  "intent": "Create HELLO and slide it up over 15 frames",
  "assumptions": ["Using active comp 'Main' 1920x1080 30fps"],
  "operations": [
    {
      "op": "createText",
      "ref": "t1",
      "text": "HELLO",
      "style": { "font": "Inter-Bold", "size": 120, "fill": "#FFFFFF" },
      "position": [960, 700]
    },
    {
      "op": "setKeyframes",
      "layer": { "ref": "t1" },
      "property": "position",
      "keys": [
        { "frame": 0, "value": [960, 700], "ease": "easeOut" },
        { "frame": 15, "value": [960, 500], "ease": "easeIn" }
      ]
    }
  ]
}
```

- `ref` names layers created in the same plan; `{ "id": 431 }` addresses
  existing layers.
- `expectRevision` (from the last inspect) lets the host reject a plan built
  against stale state (`STALE_STATE`).
- `target` is either `{compId, expectRevision}` (edit layers in that comp) or
  `{project: true, expectRevision}` from the read-only `inspectProject` (also
  returned as `projectRevision` by `ae_status`, `ae_list_comps`, and
  `ae_list_items`). Project plans contain only `createComp`, `createFolder`,
  `moveItems`, `renameItem`, `copyAnimation`, `copyEffects`, `recolor` and
  `createImage` (only together with `like: {compId, id}`) (D11, D25);
  comp plans can never create comps or run project housekeeping ops. The AI
  inspects a new comp and fills it with a following comp plan (two undo steps).
- Operation set v1: `createText`, `createShape` (rect/ellipse/polygon/path),
  `createNull`, `createSolid`, `createImage` (absolute PNG/JPEG path; see runtime.md "Scenes"), `setProperty`, `setKeyframes`, `removeKeyframes`,
  `setText`, `setTextStyle`, `setFill`, `setStroke`, `setRoundness`, `setTrimPaths`,
  `setParent`, `centerAnchor`, `setOrder`, `setTiming` (in/out/start), `rename`, `duplicate`,
  `delete` (owned layers only unless the user explicitly asked), `createComp`,
  `placeComp`, `precompose`.
- Macros: `stagger`, `sequenceLayers`. Key retiming: `offsetKeys`,
  `scaleKeyTiming`. Time: `setTimeRemap`, `freezeFrame`, `setTimeStretch`.
  Convert to shapes (D35): `convertToShapes`. Effects,
  masks, layer switches, comp settings and transform control (D27): see their
  sections below.
- Ease classes: `linear`, `hold`, `ease`, `easeIn`, `easeOut`, plus
  `custom` (speed/influence).

### Base operations

- Implemented: text, rect/ellipse/polygon/path shapes, native `createNull`/
  `createSolid`, the five transform aliases in "Identity and addressing", static assignment, merge/
  update/removal of exact keys, `setParent`, owned `delete`, `setText`,
  `setTextStyle`, `rename`, `setOrder`, `setTiming`, `duplicate`, `setFill` and
  `setStroke`, `createComp` and `precompose`. Colors are exactly `#RRGGBB`; optional
  creation/clone/comp names default to ref. Unknown operations (including later
  additions) refuse `VALIDATION_FAILED`; nothing is approximated or run as code.
- `createShape` retains the original rect/ellipse `size` format; `rect` also
  accepts optional `roundness` (0–16000 px). A `polygon`
  requires integer `points` (3–128) and `radius` (1–16000 px); it is a native
  editable polystar in polygon mode, centered with zero geometry rotation and
  roundness, not a path approximation. Layer rotation remains a separate transform.
  A `path` requires `geometry: {vertices, inTangents, outTangents, closed}`:
  explicit 2D pairs, 2–256 vertices (at least 3 when closed), equal-length tangent
  arrays and a boolean closed flag. Tangents are offsets relative to each vertex,
  not absolute control points; all coordinates/offsets are in layer-local space
  and bounded to ±16000 px, so vertices plus handles stay within ±32000 px.
  AE silently overflows larger coordinates such as ±100000 px. Native readback
  uses subpixel precision (verified <0.002 px at these bounds), not JS-double
  equality. Open-path endpoint tangents are preserved, not zeroed or inferred.
  Geometry is one contour with a solid fill; no compound-path parsing, SVG/code
  or implied size/roundness. Polygon/path shapes create no backing footage or
  folders. Node/ES3 validate the same discriminated fields, cardinality and bounds;
  missing native Shape/addShape support refuses before earlier mutations.
- `createNull` is a real 2D native null, not a shape substitute: 100×100 source,
  zero anchor and native 0% opacity. `createSolid` requires explicit integer
  `[width, height]` pixels (each 4–30000) and hex fill; its native anchor is the
  source center. Both require a 2D position, start at 0 and span the actual comp.
  Read native comp timing/PAR; refuse invalid values before mutation. Their
  distinct backing SolidSource footage is still (duration 0), with the comp's
  pixel aspect; never reuse a source by matching its name, dimensions or color.
  This deliberately uses native null/solid assets rather than the shared skill's
  usual shape-only helper rule, because these are explicit product operations.
- Before source creation, inventory at most 10000 existing project items once
  and include the root folder identity. No whole-project inventory is needed for
  other operations. Tag/record new source footage and only new native folders;
  preserve any default comment text and leave all existing items untouched.
  Batch data always includes `createdSourceRefs` (layer ref → native item ID),
  `createdItemIds` (sources plus new folders), and `createdFolderIds`, empty when
  nothing was created. Record IDs before metadata/configuration writes, including
  indexed partial failures. The executor checks successful identities/counts;
  malformed callbacks mean unknown changes, not success/replay. Source inventory
  and native PAR remain host authority, so dry run is not native approval.
  Deleting an owned layer retains its source; no production asset-pruning
  operation is introduced. Native tests remove only this run's recorded,
  unchanged, unreferenced footage and exact empty new folders after scratch comps.
- `createImage {ref, name?, file, position?, size?, like?}`: imports an absolute
  local Windows or macOS PNG/JPEG path (no UNC/device paths or `.`/`..`, ≤ 260 chars,
  ≤ 50 MB) into one owned "Motion MCP Assets" folder. `position` is
  required unless `like` is given. With `like` (`{id}`, `{ref}`, or in a
  project-targeted plan `{compId, id}`): places the new footage layer directly
  above `like`; copies its transform (static values and keys with eases, spatial
  tangents, roving, and separated Position unless `position` overrides it),
  parent (set before transform so local values/keys match), timing
  (`startTime`/`inPoint`/`outPoint`; refuses reversed/empty timing or negative
  stretch), blend mode, and track matte (matte layer and type when `like` has
  one). Refuses 3D layers, cameras and lights (`UNSUPPORTED`). With `size`
  absent and `like` being footage (not a solid), scales by
  `coverFactor = Math.max(likeW / newW, likeH / newH)` (and maps Anchor Point
  around the source center) so the new image covers the same box as `like`'s
  source. `data.createdImages` reports `{operationIndex, ref, compId, layerId,
likeLayerId, scale: [sx, sy], coverFactor}` for each `createImage` with `like`.
  In project-targeted plans, `createImage` is allowed only together with
  `like: {compId, id}`.
- `setText` replaces static Source Text (empty text is allowed). `setTextStyle`
  is a nonempty patch of exact PostScript `font`, `size`, hex `fill`,
  `tracking` (-1000–10000) and/or `justify` (`left`/`center`/`right`), with
  no invented defaults or bold/font substitution; `createText.style` also
  accepts optional `tracking` and `justify`. Both refuse non-text, locked,
  keyed or expression-driven targets before mutation. Update the existing
  TextDocument; keep unrequested fields/stroke, comments and visible layer names.
  If AE auto-renames text, preserving its name may make that name explicit.
  `ae_inspect_layers` reports `tracking`, `justify` (`null` for other
  paragraph justification modes), `stroke` (`{color, width}` or `null`),
  `inkWidth`/`inkHeight` (from `sourceRectAtTime` at the inspected frame), and
  when Source Text is keyed, `keys[]` (bounded to 60 with `keysTruncated: true`
  when truncated) with per-key `timeSeconds`, `frame`, `text`, `font`, `size`,
  `fill`, `stroke`, `tracking`, `justify`.
- `rename` is an explicit nonempty display name, never an identity lookup.
  `setOrder.index` is the final one-based stack index in the current comp at
  that operation. Validate bounds using the simulated live count after prior
  creations/deletions, then move only the targeted layer before/after the native
  destination. Index shifts of other layers are the intended ordering effect;
  their contents, transforms and selected IDs are not edited.
- `setTiming` uses a nonempty `timing: {inFrame?, outFrame?, startFrame?}` patch
  of signed integer comp-relative frames. Convert with actual frameDuration;
  resulting native start/in/out must stay within ±10800 seconds. A start change
  moves the whole native layer: keys, markers and both trim points shift by the
  start delta, preserving source-relative timing, values, easing, expressions,
  roving modes and stretch. Explicit in/out then override the shifted interval;
  trimming does not delete keys, even outside the visible trim or comp. Simulate
  inspected/new key times and custom-speed states in operation order, including
  properties first addressed after a shift. Do not silently clamp/rebuild keys.
  Forward-time trims require in < out and a safe native setter order: widen only
  when needed, assign in, then out, and verify exact native readback. Native
  reversed intervals (in > out) are valid inspected state and permit start-only
  offsets; reverse-time trim is `UNSUPPORTED` because native setters proved
  unstable. Never assume reverse stretch starts at the comp's end: capture the
  actual endpoints, including native tick offsets. Key write/removal frames retain
  their existing nonnegative, inside-comp bounds; timing can move existing keys
  outside those bounds without implicitly retargeting or deleting them.
- `duplicate`: `{op: "duplicate", layer: {id}|{ref}, ref, name?}` duplicates
  one explicitly addressed unlocked 2D layer at that
  operation, immediately above its source. The clone name defaults to its ref,
  not AE's auto-incremented name. Return a distinct native ID through the usual
  created refs/IDs and count it against the same 100-created-layer/live-layer
  limits. Copy native content, keys/controls, expressions, timing/stretch and
  parent; do not clone children, backing footage/comps or other project items.
  Shared sources remain untouched and do not appear as newly created resources.
  Preserve the original, including its comments/ownership/selected state; on the
  clone only, replace complete current-version ownership lines with this plan's
  marker while retaining all other comment lines. Duplication itself may copy
  separated/expression/roving/keyed text state without rewriting it; later edits
  still enforce their ordinary guards. Simulate independent cloned key/custom-
  speed/timing/parent state in operation order, including copy-of-copy and source
  deletion after copying. Record the clone ID before metadata writes; native
  API/metadata failures report indexed partial changes without replay. Directly-
  above insertion necessarily shifts stack indices; copied expressions retain
  native behavior, not rebased name/index/layer references.
- Detailed inspection of every shape layer reports `vectors: {complete, items,
keyed?, keyedTruncated?}` (null for other layer types; older builds without it
  fail closed). Items are a bounded pre-order list of the layer's shape
  contents: one-based native `path` (root index, then indices inside each nested
  group's Contents), `matchName`, display-only `name`/`enabled` hints, and for
  solid fills/strokes their 3-component `color`, `opacity` (and stroke `width`),
  for `rect` its `roundness`, `size` and `position`, for `ellipse` its `size`
  and `position`, for `ADBE Vector Filter - Trim` its `start`, `end` and
  `offset`, and for strokes their `lineCap`/`lineJoin` as named values
  (`butt`/`round`/`projecting`, `miter`/`round`/`bevel`), their `miterLimit` and
  their `dashes` (null when no slot is active, otherwise
  `{pattern: [{dash, gap}], offset, keyed, expressionEnabled}`: the pattern runs
  to the highest active pair with null for an inactive dash or gap, and is empty
  when only Offset is active; an inactive Offset reads null; the flags cover the
  active slots only), each with
  `keyed`/`expressionEnabled` (and
  `keys` count when `keyed` is true). `vectors.keyed` lists every keyed property under Contents at any
  depth (bounded to 100, `keyedTruncated: true` if exceeded) by matchName `path`
  and enclosing `vectorPath`, with keys in the same format as transform keys
  (including eases); `SHAPE` path values are summarised as `{vertices, closed}`.
  When any inspected transform, shape-content, effect or text property has an
  enabled expression, inspection includes `expression: true` and
  `preExpressionValue` (`valueAtTime(t, true)`), plus `expressionError` whenever
  AE reports one.
  More than 256 items or deeper than 16 levels inspects as `complete: false` with
  no items; paint/roundness/trim edits on such a layer refuse `LIMIT_EXCEEDED`, other edits work.
  The plan context keeps only path/matchName/paint data, never names.
- `setFill`/`setStroke` address one inspected item, never "the first fill":
  `{layer, vector: [..], fill|stroke: patch}` patches a nonempty subset of
  `color` (or `colorKeys`: 1–60 `{frame, value, ease}` with named eases,
  mutually exclusive with `color`), `opacity` (and stroke `width`);
  `{layer, group: [..], index, fill|stroke}` adds a new solid item to that
  group (`[]` is the root contents) at its final one-based `index` (at most
  count + 1). Additions require `color` (and stroke `width`); `opacity` defaults
  to AE's native 100. A stroke patch (and a stroke addition) may also set
  `lineCap` (`butt`/`round`/`projecting`), `lineJoin` (`miter`/`round`/`bevel`),
  `miterLimit` (1-100; only under a resulting static `miter` join, else
  `INVALID_VALUE`: AE resets the limit to 4 under round/bevel, so a keyed or
  expression-driven join is refused too, and a later join change in the same or
  another plan resets the limit to 4) and `dashes`: null deactivates every dash,
  gap and offset slot, or `{pattern: [{dash, gap}, ..] (1-3 pairs), offset?}`
  replaces the whole set. The dashes group always holds seven fixed slots
  (Dash 1, Gap 1 .. Dash 3, Gap 3, Offset); a slot is active only while its
  `canSetExpression` is true, and a replacement deactivates the unwanted slots,
  then activates the wanted ones and writes them, so it never merges with the old
  pairs. Every dash, gap and offset is either a static number (dash and gap
  0-16000 px, `|offset|` <= 16000) or 1-60 named-ease keys
  `{frame, value, ease}`, the `setTrimPaths` key format and budget. A set
  replaces every slot it writes: a slot that is keyed today has its keys removed
  before the static value or the new keys are written, and a keyed slot the set
  deactivates has its keys removed first (AE 26.5 can keep keys on an inactive
  slot). An expression-driven dash, gap or
  offset slot refuses the whole set (`UNSUPPORTED`). Keyed dash slots are keyed
  paint: they cannot share a layer with `offsetKeys`/`scaleKeyTiming` in one plan,
  and their frames are `Check:` render frames. Plans and batches name caps and
  joins; the host writes AE's native 1/2/3. They compile to batch
  `setFill`/`setStroke`/`addFill`/`addStroke`, one per plan operation. Opacity is
  0–100 and width 0–16000 px (AE itself has no maximum and stores unclamped
  colors, so both validators bound them). Paint applies to paths above it in the
  same group, so the index is an explicit design choice, not inferred.
- `setRoundness {layer, vector, roundness}` patches an inspected (or same-plan
  created) rectangle's `ADBE Vector Rect Roundness` (0–16000 px); refuses
  non-rect vectors (`INVALID_VALUE`), keyed roundness (`INVALID_VALUE`),
  expression-driven roundness (`UNSUPPORTED`), missing paths
  (`PROPERTY_NOT_FOUND`), and non-shape layers (`UNSUPPORTED`).
- `setTrimPaths` patches an existing `ADBE Vector Filter - Trim` (`{layer,
vector, trim}`) or adds one (`{layer, group, index, trim}` -> batch
  `addTrimPaths`). `trim` is a nonempty subset of `start` (0–100), `end`
  (0–100) and `offset` (-360000–360000), each either a static number or 1–60
  named-ease keys `{frame, value, ease}` (replacing all keys on that property).
  Static writes refuse keyed trim properties (`INVALID_VALUE`); expression-driven
  properties refuse `UNSUPPORTED`; keyed `setFill`/`setStroke`/`setTrimPaths`
  cannot share a layer with `offsetKeys`/`scaleKeyTiming` in one plan.
- Paint writes only requested fields: native alpha, blend/composite/fill-rule,
  taper, names and visibility are preserved (cap/join/miter/dashes change only
  when the patch names them); hidden items remain writable. Gradient fills/strokes refuse `UNSUPPORTED` in `setFill`/`setStroke` (naming `setGradient` in the hint), another kind or a
  group `INVALID_VALUE`, keyed properties `INVALID_VALUE` (AE throws on static
  writes), expression-driven properties `UNSUPPORTED`, missing paths
  `PROPERTY_NOT_FOUND` and non-shape layers `UNSUPPORTED`; only the patched
  properties' keys/expressions matter. Core and the native preflight simulate
  additions in operation order (later sibling indices shift by one), created
  shapes (`[1]` group holding geometry `[1, 1]` and fill `[1, 2]`) and copies,
  whose contents are independent of their source after duplication. Natively,
  `addProperty` appends and `moveTo(index)` places the item; indexed wrappers are
  reacquired from the layer root after every addition/move (AE 26.5 probes).
- `inspectProject` returns `{itemCount, activeItemId}` and an opaque project
  revision (host load/session, project identity epoch, native project revision,
  mutation serial, item count/active item). Any native project edit invalidates it.
- `createComp`: `{ref, name?, size, frameRate, durationFrames, pixelAspect?,
background?}`. Integer 4–30000 px sizes, 1–999 fps (fractional rates allowed),
  integer frames with at most 120 seconds, PAR 0.01–100 (default 1) and a hex
  background (default black); AE refuses values outside its own ranges, the
  product adds the 120-second bound. The empty comp is created in the root folder
  with the ownership marker; it is not opened or made active. The host records
  its ID before metadata writes and verifies native size/PAR/fps/exact frame count.
  Results carry `createdCompRefs` (ref → comp ID); comp IDs are `createdItemIds`.
  Verified in a genuinely empty owner project (zero items).
- Project housekeeping (project-target plans only, D25; no delete operation):
  `Item = {id: int}` (project item ID from `ae_list_items`) or `{ref: string}`
  (a comp or folder created earlier in the same plan); `Folder = Item | {root: true}`;
  names are 1–255 printable characters (no ASCII control characters `\x00–\x1f`
  or `\x7f`). Unknown item/folder IDs refuse `COMP_NOT_FOUND`; non-folder
  `parent`/`to` refuses `INVALID_VALUE`; comp-target plans refuse
  `VALIDATION_FAILED`. Every applied plan bumps `mutationSerial` and returns a
  fresh `projectRevision`.
  - `createFolder {ref, name, parent?}`: creates a folder via
    `app.project.items.addFolder(name)`, writes `AEMotionAgent:v1 task=...` to
    `item.comment`, and moves it to `parent` (default `{root: true}`). Limit:
    at most 50 `createFolder` per plan (`LIMIT_EXCEEDED`). Reported in
    `createdFolderRefs` (ref → folder ID) and `createdItemIds`.
  - `moveItems {items: Item[] (1–200, unique), to: Folder}`: sets each item's
    `parentFolder`. Items already in `to` are a no-op. Preflight simulates
    parent links in operation order and refuses moving the root folder or moving
    a folder into itself or any of its descendants (`INVALID_VALUE`) before any
    write.
  - `renameItem {item: Item, name}`: sets `item.name` on any comp, footage,
    solid or folder. Refuses renaming the root folder (`INVALID_VALUE`).
- `placeComp {ref, comp, name?, position?, startFrame?, above?}` (comp-target
  plans only, D18): adds an existing project `CompItem` by numeric `comp` id to
  the target comp (`comp.layers.add(item)`) as an owned `precomp` layer (`ref`
  returned in `createdRefs`, addressable by `{ref}` later in the same plan).
  Defaults: `name` = source comp's name, `position` = target comp centre,
  `startFrame` = 0 (integer frames at the target comp's frame rate, inside the
  target comp duration), stack order = top (or directly above `above`, which may
  be an existing `{id}` or same-plan `{ref}`). Never modifies the source comp
  (layers, settings, comment) and creates no project items (`createdItemIds` /
  `createdSourceRefs` / `createdFolderIds` stay empty). Refuses before mutation:
  unknown id (`COMP_NOT_FOUND`), non-comp item (`INVALID_VALUE`), `startFrame`
  outside target comp duration (`INVALID_VALUE`), missing/deleted `above`
  (`LAYER_NOT_FOUND`), target comp itself or any comp containing the target comp
  directly or through nested precomps (`UNSUPPORTED`), and cycle-check recursion
  exceeding `compNestDepth: 16` or `compNestComps: 256` (`LIMIT_EXCEEDED`).
  Placed layers whose source comp holds non-owned layers at any depth cannot be
  deleted by `delete` (`UNSUPPORTED`).
- `precompose`: `{layers: [targets], ref, name?}` moves all attributes of 1–1000
  explicit, distinct, unlocked 2D layers into a new comp with the original comp's
  size/PAR/fps/duration and folder. Moved layers keep stack order, comments, keys,
  timing and inner parenting but get **new native IDs**; results return
  `movedLayerIds` (old ID → new ID) and the old IDs no longer resolve. The new
  comp layer replaces them at the topmost moved index, centered and spanning the
  comp; `ref` names it (owned, type precomp, editable later in the plan) and the
  new comp (`createdCompRefs`). AE copies the original comp's comment into the new
  comp: keep its other lines, replace complete ownership lines with this plan's
  marker. Refuse parent links crossing the moved set (AE silently re-parents or
  jumps them, probe-verified), any track matte link (native-only check: mattes are
  not in the normalized inspection), locked/3D/missing targets, and later use of a
  moved target in the same plan (`LAYER_NOT_FOUND`). Expressions referring to
  moved layers by name/index keep AE's native behavior and are not rewritten.
  "Leave all attributes" is offered as `moveAttributes: false` (D30): AE accepts
  it for exactly one layer whose source is a single footage item or comp, so the
  layer keeps its transform, keys, masks, effects and native ID, gains the new
  comp as its source and stays where it is (the layer reports as `changed`, not
  `created`; `movedLayerIds` stays empty while AE keeps the ID). Native
  precompose can **invalidate the layer wrapper it was given** — reading it after
  the call throws "Object is invalid" (real AE 26.5) — so the host resolves the
  layer again by ID, falls back to a comp scan for the layer whose source is the
  new comp, and reports a replaced native ID as `movedLayerIds[oldId] = newId`
  instead of assuming the old one still resolves. Several layers refuse
  `INVALID_VALUE`; text, shape, null, camera and light layers refuse `UNSUPPORTED`
  (AE has no single source to sample); project plans refuse `VALIDATION_FAILED`.
  Omitting the field keeps AE's default `true`.
- Named easing uses zero-speed Bezier endpoints with 1/3 influence on eased
  sides; non-eased sides remain genuinely linear. Spatial properties use one
  KeyframeEase per side; native Scale requires three even on 2D layers (verified
  by AE 26.5's refusal of two entries and passing three-entry readback). Plan
  values remain two-component. Disable auto/continuous temporal flags only on
  explicitly updated eased keys; preserve all unspecified keys.
  Custom keys use `ease: "custom"` plus `incoming`/`outgoing` arrays of explicit
  `{speed, influence}` descriptors, both sides Bezier. Speeds use native property
  units per second, bounded to 0–1,000,000; influence is 0.1–100. Require one entry for spatial,
  rotation and opacity properties and three for native Scale. No descriptors
  on named easing, inferred dimensions or arbitrary easing code.
  Native AE reports zero speed for the first key's incoming side and the last
  key's outgoing side. Require zero whenever no neighboring key exists after
  this operation's value writes (existing plus newly merged keys); never silently
  discard a nonzero request. Write every requested key value before applying its
  easing: subsequent value insertion can otherwise reset earlier Scale speeds.
  Native merge/removal can reparameterize existing control handles. Capture and
  restore unrequested manual temporal easing and spatial tangents/flags inside
  the same undo group. Refuse unrequested automatic/continuous temporal keys or
  automatic spatial keys rather than freezing or silently recalculating their
  controls; explicitly target them in that operation. Existing spatial automatic
  controls remain enabled on explicit value/temporal writes and are simulated
  for subsequent operations. New spatial keys have zero tangents and manual
  spatial flags, independent of owner preferences; existing controls are kept.
  Removing a neighbor must not discard a surviving nonzero custom speed:
  explicitly zero the now-unused side first. Core simulates speeds introduced
  in the plan; native preflight additionally checks existing handles/modes,
  which are not present in the normalized inspection. Dry run is not native
  approval. These rules pass the guarded native suite.
- `setParent {layer, parent, keep?: "world" | "values"}`: `"values"` (default,
  the original contract; native `setParentWithJump`) preserves local transform
  values, so AE never rewrites user keys, and may move the layer on screen.
  `"world"` (native `layer.parent = parent`, AE's UI parenting) keeps the
  layer's on-screen position and lets AE rewrite its transform values
  (including keyed values). The default stayed `"values"` (2026-11-24) because
  existing plans and scenes rely on parent-space positions; when `"values"` moves a layer's world anchor at frame 0 by more
  than 50 px, the host appends a `Check:` warning. Both modes report the target
  in `changedLayerIds` and detect cycles in the simulated parent graph.
- `centerAnchor {layer, frame?: int}` (default `frame: 0`, never comp current
  time; compiled batch carries integer `frame`): moves `ADBE Anchor Point` to
  the centre of `sourceRectAtTime(frame * frameDuration, false)` and compensates
  `ADBE Position` (static, every key, or separated `ADBE Position_0`/`_1`
  static/keyed) by `R(rot) * S(scale / 100) * (newAnchor - oldAnchor)` so the
  layer stays motionless on screen. Refuses `UNSUPPORTED` for 3D layers, keyed
  or expression-driven Anchor Point, Scale or Rotation, expression-driven
  Position (including separated X/Y), or layers whose transform expressions
  changed earlier in the same plan, and `INVALID_VALUE` for frames outside the
  comp duration. Each copied text layer centres on its own content.
  Delete refuses non-owned layers, use-after-delete, and parents with live
  children; detach or delete children explicitly first. It also refuses an
  owned precomp layer (or a copy of one) whose comp holds a non-owned layer at
  any depth, so precomposing user layers never makes them deletable: core tracks
  this within a plan, the host also checks the native comp for `{id}` targets. No plan-controlled
  user-layer deletion override. Restore the captured surviving selected IDs
  after every attempted batch inside its undo group, including property/key/text-
  only edits and partial failures. Native key writes can select an existing
  unselected target without any create/delete/reorder operation.
- `capturePlanContext` reads a complete bounded comp/property snapshot and exact
  fonts with one pinned host session and unchanged revision throughout. Reject
  mixed revisions, malformed paging and missing capability fields from older
  builds. Font context is bounded to 10,000 names; existing payload/inspection
  limits still apply. Missing/separated/expression/roving/non-animatable targets
  fail before dispatch; the native preflight remains authoritative.
- `compilePlan` emits canonical byte-stable batches and deterministic task IDs
  without clocks/randomness. Frames remain integers until the native host
  converts using frameDuration. One compiled operation equals one source index.
  Direct callers cannot smuggle sparse arrays, accessors, custom prototypes,
  non-finite numbers, executable values or oversized/deep data.
- `applyPlan` snapshots before awaits and rechecks the pinned revision. Dry run
  returns compiled data, never native IDs or an undo group, and does not claim
  native preflight passed. Applied results preserve indexed errors/actual IDs;
  dispatched uncertainty or inconsistent success/unchanged callbacks reports
  partial/unknown changes without replay.

### Key retiming

- `offsetKeys {layer: {id}, frames: nonzero integer}` and `scaleKeyTiming {layer:
{id}, factor: 0.01–100 (not 1), anchorFrame: integer}` retime **every keyed
  property** of one inspected layer in place: transform, effects, masks, shape
  contents, Source Text, Time Remapping. Layer markers do not move. Offsets keep
  sub-frame times; scaling maps `anchor + (frame − anchor) × factor`, rounds to
  whole comp frames and divides Bézier ease speeds by the factor.
- Host algorithm and preserved attributes follow the native rules in runtime.md "Editing, explain and comp listing":
  values, interpolation, eases, continuity and auto-Bézier flags, spatial
  tangents, roving, labels, key selection and expressions survive; AE derives
  auto-Bézier/roving eases and linear/hold side speeds itself.
- Refused before mutation: no keyed property (`INVALID_VALUE`); keys merging onto
  one frame or leaving ±10800 s (`INVALID_VALUE`); time-stretched layers, value
  types outside 1D/2D/3D/spatial/color/shape/text, and Bézier sides with
  influence below 0.1 (`UNSUPPORTED`); locked/3D layers as for every write.
- A retimed layer is exclusive within one plan: no other operation on it may
  key, write Time Remapping keys (`setTimeRemap` with `keys`, `freezeFrame`),
  re-time its start (`setTiming` with `startFrame`), duplicate, delete,
  precompose or retime it again (`VALIDATION_FAILED`). Trim-only `setTiming`,
  rename, parenting, order and paint edits may accompany it.

### Time operations (D30)

- `setTimeRemap {layer, enabled, keys?: [{frame, sourceFrame, ease?}]}` switches
  AE's Time Remapping switch and replaces its keys in one step. Native shape (AE
  26.5): Time Remapping is a single **property** directly on the layer, matchName
  `ADBE Time Remapping`, the property `layer.timeRemap` returns; it is not a
  property group and has no `ADBE Time Remap` child, so both the host and the
  native harness address it directly. The property is **hidden** while the switch
  is off: a wrapper resolved then reports no keys and refuses `setValueAtTime`
  with "the property or a parent property is hidden" (real AE 26.5), so every
  write path resolves the property again after switching remapping on. AE remaps
  only a source with **duration**:
  a precomp layer or timed video/audio footage. Solids, stills, adjustment, text,
  shape and null layers report `canSetTimeRemapEnabled` false (AE 26.5 probe) and
  refuse `UNSUPPORTED`, so a plan remaps a comp layer (`placeComp`) or real
  footage; a same-plan created solid, still or adjustment layer is refused by the
  core, and the host refuses every other layer before mutation when
  `canSetTimeRemapEnabled` is not true (inspection reports solids as footage, so
  the host stays authoritative for layers that already exist). Enabling lets AE
  create its own two keys (the layer's in and out point showing its own source);
  a submitted `keys` list replaces them, and `keys` without `enabled: true`
  refuse `INVALID_VALUE`. Switching remapping off leaves no remapping keys — AE
  drops them with the switch — so there is no hidden remap state to reuse.
- A remap key's `frame` is the comp key time and its `sourceFrame` is the source
  time in whole comp frames of the plan's comp (`sourceFrame × frameDuration`
  seconds, 0–10800 s native bound; a source frame past the footage holds AE's
  last frame, which is what AE itself does). Keys are 1–`keys` limit, ascending,
  distinct, and each side is `linear` or `hold` — no Bézier, since Time Remapping
  eases are not part of this contract. The host verifies each key's native time
  and value within 1e-7 s and fails `HOST_EXCEPTION` otherwise; a key time that
  AE rounds away refuses too instead of being moved. Removing the **last** Time
  Remapping key switches remapping off and hides the property again (real AE
  26.5.4: the next `setValueAtTime` refused as hidden), so the host writes the
  requested keys first, then removes every other key, and checks that exactly
  the requested keys remain with remapping still on.
- Retiming stays exclusive per layer inside one plan: remap keys (or a
  `freezeFrame`, which writes a key) refuse together with `offsetKeys` and
  `scaleKeyTiming` on the same layer (`VALIDATION_FAILED`, refused by the node
  batch as well); key retiming of a time-stretched layer refuses `UNSUPPORTED`
  as before, so reset the stretch first. Enabling or disabling remapping alone
  writes no keys and may accompany retiming.
- `freezeFrame {layer, frame}` enables remapping, writes one
  `hold` key at the layer's visible in-point showing source frame `frame` for the
  whole layer. `frame` is a non-negative integer inside the 10800 s bound; the
  layer must be remappable like any `setTimeRemap` (a comp layer or timed
  footage). Verified natively as exactly one key, on the in-point
  (`HOST_EXCEPTION` otherwise).
- `setTimeStretch {layer, percent}` sets native `layer.stretch`: `percent` is
  nonzero with an absolute value of 0.1–10000, negative reverses the layer. 0 is
  refused `INVALID_VALUE` because AE's 0% is a single-frame hold, which
  `freezeFrame` expresses with a source frame the AI chose. Native fact (real AE
  26.5.4 readback): a raw stretch rescales the layer's time around a point AE
  chooses, the bar length scales by `|new| / |old|` (50 halves it and plays
  twice as fast, 200 doubles it, a bar may run past the comp end) and a negative
  percent reads back reversed with native `in > out`; 25% → -100% on a layer
  starting at 0 read `in 0, out -2 s`, i.e. the reversed bar ran before the comp
  start. The host therefore records the bar's earlier edge, sets the stretch and
  shifts the native start so that edge stays put (like AE's "hold in place:
  layer in-point"): the result is `earlier + length` / `earlier` for a negative
  percent and `earlier` / `earlier + length` otherwise, with length
  `|out − in| × |new| / |old|`, both points checked within half a frame
  (`HOST_EXCEPTION` otherwise, also when AE does not store the percent). The
  start shift moves the layer's keys and markers with it. The anchor probe
  (`Time-stretch-probe`, AE 26.5.4) showed a raw stretch keeps `startTime` and
  scales in/out around it by the signed new / old ratio; a negative percent
  also lands one native tick (1/3000 s per 100%) before the start, e.g. start
  0.5, -100 → in 0.49967 / out -1.50033. Because the native
  start AE ends at is not modelled, a later `setTiming` (core and host), a
  `sequenceLayers`/`stagger` (core expansion) or a keyed property first read
  (host) of the same layer in the same plan refuses `UNSUPPORTED`, as does a
  stretch after key edits of that layer in one batch: stretch in its own plan.
  The native harness asserts the raw 50 → 25 → -100 → 100 chain (length and
  orientation only) and the host's 50 → -100 → 25 → 100 chain on a placed comp
  layer (in 2 / out 0 within half a frame at -100, start back at 0 at 100).
  A **time-remapped** layer takes its duration from its remap keys instead of its
  source, so its stretched out-point cannot be stated exactly: stretching it
  refuses `UNSUPPORTED` ("reset Time Remapping first"), by the core for a remap
  in the same plan and by the host before mutation for a remap the layer already
  had. Stretch a layer first, then remap it. Stretch is a layer switch, not a key
  operation: AE carries existing keys along with the layer's time, which is not
  modelled (key retiming of a stretched layer refuses).
  Applies to any live, unlocked 2D AV layer.
- `sequenceLayers {layers: [{id}...] (2–1000 unique inspected IDs, no refs),
overlapFrames?: integer |·| ≤ 1000000, startFrame?: integer}` is the Keyframe
  Assistant > Sequence Layers macro. The first layer starts at `startFrame`
  (default 0); each next layer starts where the previous visible bar ends minus
  `overlapFrames` (negative overlap leaves gaps), so durations and trims are
  preserved. It expands like `stagger`: one `setTiming {startFrame}` per layer
  after the first, and one for the first only when it has to move, so re-running
  the same sequence changes nothing. Refusals before mutation: unknown layer
  (`LAYER_NOT_FOUND`), an earlier `setTiming`, `setOrder`, `delete`, `precompose`,
  `stagger` or `sequenceLayers` of the same layers, or any layer whose start or
  trim points are off whole comp frames (`UNSUPPORTED`); native timing bounds
  (`INVALID_VALUE`); locked/3D layers as for every write.

### Convert to shapes (D35)

- `convertToShapes {layer, ref?}` turns **one** text layer or **one** vector
  footage layer into an editable shape layer, in one plan step, by running
  exactly one whitelisted menu command chosen by layer kind: text →
  "Create Shapes from Text", vector footage → "Create Shapes from Vector
  Layer". The command ids are looked up natively with
  `app.findMenuCommandId(<English name>)`; a 0 (not found, e.g. a localized AE)
  refuses `UNSUPPORTED` **before any mutation**. No other command is ever
  executed and Undo is never run.
- Vector footage means `layer.source instanceof FootageItem` whose file
  extension is ai/eps/pdf/svg (not a solid, raster or video file); the
  inspection omits the source file, so the host preflight is authoritative for
  this check. The core allows inspected `text` and `footage` layers and refuses
  every other kind (shape, null, precomp, camera, light) `UNSUPPORTED`, plus
  locked (`LAYER_LOCKED`) and 3D layers as for every write. Keyed or
  expression-driven Source Text is **fine**: AE converts the text as it stands
  on the current frame.
- Menu commands act on the selected layers of the active viewer's comp, so the
  op saves the user's selection, makes the target comp the active viewer when it
  is not already (`comp.openInViewer()` — the op's only UI side effect),
  selects only the target, runs the command and restores both the selection and
  the previously active comp.
- Result: the host compares layer ids before and after; **exactly one new layer
  of kind shape** must exist, else it fails `HOST_EXCEPTION` with partial-change
  reporting (the batch may be partially applied; inspect, do not replay). The
  new layer is inserted directly above the source, is named
  "<source name> Outlines" (text produces one group per character), gets the
  ownership marker, and is reported as `{createdLayerId, sourceLayerId}` in the
  batch data's `converted` list; `ref` resolves to it for later operations in
  the plan. The **source layer stays** in the comp — AE turns its video switch
  off — and is never deleted. One plan = one undo group: the command's change
  sits inside the plan's undo group (one manual Ctrl+Z reverts it); the native
  harness asserts this only informationally and never executes Undo.
- The Node model of the created shape layer (when `ref` names one) assumes the
  **comp centre for both position and anchor** until the layer is inspected;
  vector contents are unknown (`vectors: null`), so fill/stroke edits on the
  ref refuse. Later operations on the ref that depend on its current transform
  should inspect first.
- A same-plan `{ref}` source converts only when that ref was created by
  `createText` (kind text); any other created kind — including `createImage`,
  which is raster, never vector — refuses `UNSUPPORTED` in the core validator
  and in the host preflight alike. Every conversion, ref or not, counts against
  the batch's `createdLayers` limit.
- A layer retimed by `offsetKeys`/`scaleKeyTiming` earlier in the same plan
  refuses (`VALIDATION_FAILED`, key-retiming exclusivity), like duplicate.

### Effect operations

- `addEffect {layer, effect, effectRef?, name?, params?, outputCycle?}` (the
  Colorama Output Cycle, see "Expressions and presets"), `setEffectParams
{layer, effect, params}`, `setEffectKeys {layer, effect, param, keys}`,
  `removeEffect`, `setEffectEnabled {enabled}` and `setEffectOrder {index}`
  (final one-based index among the layer's effects at that operation).
  `effectRef` is a separate namespace from layer refs, bound to its layer.
- Effects are addressed by `{ref}` from an earlier `addEffect` on the same
  layer, or by `{index, matchName}` from the layer's inspected `effects`
  (inspected layer IDs only). Inspected indices are identities at plan start:
  earlier removes/moves in the plan do not renumber them; a removed effect or
  a matchName mismatch refuses `PROPERTY_NOT_FOUND`. Effects copied by
  `duplicate` are not addressable in the same plan.
- The core resolves `effect` (catalog matchName, else a unique display name)
  and parameter names (matchName, else a unique name) against the captured
  catalog before validation, and checks values by captured type: number within
  min/max (whole when `integer`), checkbox `true`/`false`/0/1, dropdown 1-based
  index or item name, `[x, y]`/`[x, y, z]`, `#RRGGBB`, and
  `{id}`/`{ref}`/`{self: true}`/`null` for layer parameters (a live layer of the
  comp at that operation, locked allowed; `{self: true}` resolves to the
  effect's own layer). AE samples a control layer's source without its masks
  and effects (Adobe's documented behaviour), so a `{self: true}` reference reads
  the layer's source; precompose to include effects. Non-catalog or blocked effects refuse `UNSUPPORTED`; ambiguous
  names, out-of-range values and unknown dropdown items `INVALID_VALUE`;
  unknown parameters `PROPERTY_NOT_FOUND`; mask, custom and button parameters
  `UNSUPPORTED`. Params are written in the given object order (a dropdown can
  enable later parameters). Every structural check (the MCP pre-check
  included) runs on the resolved plan, so names never reach the batch check; a
  batch-level value refusal names the parameter and the plan's operation
  (`addEffect`, never its internal `applyPreset` step).
- Batches carry matchNames and self-describing values (number, boolean,
  `#RRGGBB`, point, layer target or null). The ES3 host adds only matchNames in
  `BATCH_CONTRACT.effects.matchNames` (generated `effect-names.json`, the
  unblocked catalog, PLAN.md §6.12) that `app.effects` still lists and
  `canAddProperty` accepts. For inspected effects its preflight checks the
  native parameter type, `hasMin`/`hasMax` range, dropdown integrality,
  expressions and `canVaryOverTime`; parameters of effects added in the same
  batch rely on the catalog, so a native mismatch there is an indexed partial
  failure. Wrappers are reacquired from the layer after every add, rename,
  remove and move.
- `setEffectParams` writes static values and removes that parameter's keys;
  `setEffectKeys` replaces all keys of one keyable parameter with 1–60 keys
  (named eases only: linear, hold, ease, easeIn, easeOut; checkboxes and
  dropdowns require hold). Eased keys use zero speed and 1/3 influence with
  AE's own ease-array length per key; new spatial keys get straight tangents.
  Expression-driven parameters refuse `UNSUPPORTED`. A key-retimed layer
  takes no `setEffectParams`/`setEffectKeys` in the same plan.
- Inspection: `ae_inspect_layers` lists every non-camera/light layer's
  `effects: {complete, items}` with `index`, `matchName`, `name`, `enabled` and,
  for catalog effects, settable parameters (matchName, name, plan-form value,
  keys with `{timeSeconds, frame, value}` plus the same ease fields as transform
  keys, `expressionEnabled`, and `expression`/`preExpressionValue`/
  `expressionError` when present); third-party effects
  report `params: null` and can only be removed, toggled or moved. More than 32
  effects inspect as incomplete with no items and refuse every effect edit
  (`LIMIT_EXCEEDED`). The plan context keeps only matchNames and per-parameter
  keyed/expression flags. `ae_explain_comp` effect entries carry `index`.
- Bundling: `packages/core` and `packages/contracts` are `sideEffects: false`,
  so the panel bridge, UI and query client do not bundle the catalog.

### Expressions and presets (D15, D16)

- `setExpression {layer, property, expression, effect?}`: `property` is a
  transform alias (`anchorPoint|position|scale|rotation|opacity`), or with
  `effect` (`{ref}` or `{index, matchName}`) a parameter name/matchName of that
  effect (custom, button and layer parameters refuse `UNSUPPORTED`).
  `expression` is 1-4000 characters, or `null` to remove the expression
  (`INVALID_VALUE` when there is none). Separated Position refuses
  `UNSUPPORTED` (use its X/Y). Keys stay; the expression overrides them.
- **Off by default.** The operation exists only while the owner enabled it with
  `npm run settings -- expressions on`, which writes `{"expressions": true}` to
  `settings.json` in the per-user data folder (`%APPDATA%\ae-motion-agent` on
  Windows, `~/Library/Application Support/ae-motion-agent` on macOS) that the
  in-panel agent, the HTTP endpoint and the stdio server all read;
  `AE_MOTION_EXPRESSIONS=1|0` and the launchers' `--expressions` /
  `--expressions=off` override it. While
  off, the core refuses `setExpression` and `copyAnimation expressions: true`
  `UNSUPPORTED` with that hint, and `ae_apply_plan`'s description omits
  `setExpression` while `ae_capabilities` omits it from its list and refuses it
  in `ops`.
- Guards (Node `expressionTextProblem`, mirrored by ES3 `expressionTextProblem`
  and run again in the host): at most 4000 characters; token matches outside
  string literals and comments for `system callSystem eval Function File Folder
Socket XMLHttpRequest require import $ app executeCommand writeln prototype
__proto__ constructor` refuse `UNSUPPORTED`; so do `#`/`@` directives outside
  strings and comments, backslash-u/x escapes anywhere, template literals and
  regular-expression literals (a `/` after anything that is not clearly a value
  is refused rather than guessed, so a regex cannot hide code from the scan).
  The project must use the JavaScript expression engine
  (`app.project.expressionEngine` is `"javascript-1.0"`); the legacy
  ExtendScript engine refuses `UNSUPPORTED` in preflight, before any write.
- Readback: after setting, the host evaluates the property at the layer's in
  point and the comp middle and reads `expressionError`; a non-empty error (or
  an expression AE disabled) removes the expression again and fails the
  operation `INVALID_VALUE` with AE's text (300 characters) and the operation
  index, so the plan reports `partial`. Later static writes to the property
  refuse like any expression-driven property.
- Inspection (`ae_inspect_layers`, properties and effect parameters): an
  expression-driven property reports `expression: true`, `expressionText` (first
  500 characters), `expressionLength`, `preExpressionValue` and `expressionError`.
- `applyPreset {layer, file}` runs `layer.applyPreset(File)`. `file` is an
  absolute `.ffx` path (Windows `C:\...` or macOS `/...`) under one of three roots: the running AE's
  `Support Files/Presets` (Windows) or `/Applications/Adobe After Effects <year>/Presets` (macOS), `Documents/Adobe/After Effects <year>/User Presets`
  and the server's generated-preset folder (`%LOCALAPPDATA%/ae-motion-agent/presets` on Windows, `~/Library/Application Support/ae-motion-agent/presets` on macOS);
  `..`, `%` (URI-decoded by ExtendScript `File`), aliases/links, other roots
  (re-checked on `file.fsName` after `new File(path)`) and non-FFX content
  refuse `UNSUPPORTED` or `INVALID_VALUE` in preflight, a missing file
  `PROPERTY_NOT_FOUND`. A plan `applyPreset` naming `generated:<hash>`
  refuses `UNSUPPORTED` with a hint to `addEffect` `outputCycle`: the file is
  a patched copy of AE's whole `CD Back` stack. At the batch level (Node and
  host) a generated file needs `keep: ["APC Colorama"]`
  (`BATCH_CONTRACT.presets.generatedKeep`).
- Preset readback: the host records the layer's effect stack and the layer's
  expression-driven properties before, then compares. Effects the preset added
  whose matchName is outside the effect catalog are removed again together with
  every other effect the preset added, and the operation fails `UNSUPPORTED`
  listing them. Expressions the preset added are removed unless expressions are
  enabled (then they stay and are reported). `data.presets[i]` is
  `{operationIndex, file, added: [{index, matchName}], removed: [matchName],
expressionsRemoved, expressionsKept}`; the one-based `index` addresses the
  effects in a later plan as `{index, matchName}`. A plan cannot address those
  effects itself: later effect operations on that layer in the same plan refuse
  `UNSUPPORTED` ("inspect it again"), so apply presets last on a layer.
- Colorama Output Cycle: `addEffect {effect: "APC Colorama", outputCycle:
[{pos: 0..1, color: "#RRGGBB", alpha?: 0..1}], ...}` with 2-64 stops sorted by
  `pos` (`setEffectParams` takes no `outputCycle`: the cycle is baked in when the
  effect is added). The executor (not a dry run) reads the running AE's
  `Presets/Synthetics/CD Back.ffx` (the install folder comes from `status.installPath`, resolved to the parent of `.app` on macOS),
  parses the RIFX chunk tree (big-endian sizes, padding), locates exactly one
  `aRbp` of 520 bytes in the `aRbs` list after the `tdbs` list after the `tdmn`
  `APC Colorama-0012`, writes the cycle there (64 entries of 8 bytes: u32
  position 0..65535, then A R G B; then a u32 count and 4 zero bytes) and saves
  the copy as `%LOCALAPPDATA%/ae-motion-agent/presets/colorama-<hash>.ffx` (Windows) or `~/Library/Application Support/ae-motion-agent/presets/colorama-<hash>.ffx` (macOS). A
  different layout refuses `UNSUPPORTED` before any mutation. The compiled batch
  is still one operation per plan operation: `applyPreset {file:
"generated:<hash>", keep: ["APC Colorama"], expressions: false, effectRef, name,
params}`. The host keeps only that Colorama, removes every other effect and every
  expression the preset brought (the Phase Shift expression), registers
  `effectRef`, names it and writes `params`. The Output Cycle value cannot be read
  back through scripting (a custom parameter), so inspection does not report it;
  verify by rendering.
- Batch form: `applyPreset {layer, file, keep: string[]|null, expressions: bool,
effectRef: string|null, name: string|null, params}` (an effect operation:
  `effectRef` is bound like `addEffect`'s) and `setExpression {layer, effect:
EffectTarget|null, property: path|string, expression: string|null}`.

### Mask operations (D22)

- `addMask {layer, ref?, mask: MaskSpec}`, `setMask {layer, mask, patch}`,
  `setMaskKeys {layer, mask, property: "path"|"feather"|"opacity"|"expansion",
keys: [{frame, value, ease?}]}` and `removeMask {layer, mask}` operate on
  `"ADBE Mask Parade"` of any live, unlocked 2D AV layer in a comp-targeted
  plan; camera and light layers (no parade) refuse `UNSUPPORTED`. At most 32
  masks may be added per plan/batch and a layer cannot exceed 32 total masks
  (existing + added − earlier removals, `LIMIT_EXCEEDED`).
- `MaskSpec`: `shape` is exactly one of `{rect: {x, y, width, height}}`,
  `{ellipse: {x, y, width, height}}` (4 vertices, cubic tangent factor `0.5523`),
  or `{path: {vertices: [[x, y]..] (3–1000), inTangents?, outTangents?
(relative, same length; omitted defaults to zero), closed: boolean}}`, in
  layer-space px with coordinates and box far corners bounded by
  `±BATCH_CONTRACT.geometryCoordinate` (`±16000`) and `width > 0`, `height > 0`.
  Optional fields: `mode` (`add`/`subtract`/`intersect`/`lighten`/`darken`/
  `difference`/`none`, default `add`), `inverted` (boolean, default `false`),
  `feather` (`[x, y]`, each `0–1000`, default `[0, 0]`), `expansion`
  (`-16000..16000`, default `0`), `opacity` (`0–100`, default `100`), `name`
  (1–64 printable characters; omitted keeps AE's auto name).
- Identity and refs: `addMask` appends at the end of `"ADBE Mask Parade"` (`"ADBE
Mask Atom"`) and binds its optional `ref` in a plan-wide mask-ref namespace
  (mask refs are unique across the whole plan, separate from layer/effect refs).
  `mask` is `{ref}` from an earlier `addMask` on the same layer or a
  1-based inspected `{index}` (1–32) on an inspected `{id}` layer, fenced by
  `expectRevision`. Like effects, inspected indices identify the mask at plan
  start so an earlier `removeMask` does not renumber surviving masks; removed
  targets refuse `PROPERTY_NOT_FOUND`. Masks copied by `duplicate` are not
  addressable in the same plan, while new `addMask` refs on the duplicate still
  resolve to their native indices.
- `setMask` writes a nonempty subset of `MaskSpec` fields statically; a keyed
  target property (`shape`/`feather`/`opacity`/`expansion`) refuses
  `INVALID_VALUE` ("Remove keys before setting a static value.") and an
  expression-driven target property refuses `UNSUPPORTED`. Only patched
  properties are checked, and unrequested fields stay untouched. A mask's
  `locked` flag (`atom.locked === true`) is not carried in inspection and is
  checked only by the host, refusing `LAYER_LOCKED` in preflight before any
  change.
- `setMaskKeys` replaces all existing keys of one keyable child property
  (`ADBE Mask Shape`, `ADBE Mask Feather`, `ADBE Mask Opacity`, `ADBE Mask
Offset`) with 1–60 strictly ascending keys (`ease` defaults to `linear`;
  named eases `linear`/`hold`/`ease`/`easeIn`/`easeOut`). `path` key values use
  the `MaskShape` forms and all `path` keys in one call must share the same
  vertex count and `closed` flag (`INVALID_VALUE`). Expression-driven targets refuse `UNSUPPORTED`.
  `setMaskKeys` and `removeMask` cannot share a layer with `offsetKeys`/
  `scaleKeyTiming` in one batch (`VALIDATION_FAILED`).
- Native enum mapping (`MaskMode`: `none` 6812, `add` 6813, `subtract` 6814,
  `intersect` 6815, `lighten` 6816, `darken` 6817, `difference` 6818) and
  `ellipseKappa: 0.5523` live in `BATCH_CONTRACT.masks`; the ES3 host reads
  them from `contract.batch` and reacquires indexed wrappers from the layer
  after every addition/removal.
- Inspection: `ae_explain_comp` keeps the per-layer `masks` count (and no longer
  lists masks as read-only); `ae_inspect_layers` adds per-layer `maskItems`
  (`null` for camera/light; `{complete, items}` bounded to 32 for AV layers,
  with `complete: false, items: []` beyond 32, refusing mask edits
  `LIMIT_EXCEEDED`). Each item carries `{index, name, mode, inverted, path:
{vertices, closed, keyed, expressionEnabled, keys?}, feather, opacity,
expansion}` (validated in `packages/contracts/src/inspection.ts`). `maskItems`
  is selectable via `ae_inspect_layers` `fields`.

### Align and distribute (D26)

- `align {layers: Layer[] (1-100 unique), to: "comp" | "selection", x?:
"left" | "center" | "right", y?: "top" | "center" | "bottom", frame?: int}`
  (comp-target plans; at least one of `x`/`y`, `INVALID_VALUE` otherwise).
  `to: "comp"` moves each layer's world bounding box onto the comp frame
  (`[0, 0, width, height]`); `to: "selection"` aligns to the union box of the
  listed layers and needs 2 or more (`INVALID_VALUE`). `x`/`y` left out leaves
  that axis alone.
- `distribute {layers: Layer[] (3-100 unique), axis: "x" | "y", by?:
"centers" | "gaps", frame?: int}` (default `by: "centers"`): the two
  outermost layers by box centre on the axis (ties by the given order) stay;
  the rest are spaced evenly between them, by equal centre steps or by equal
  gaps between boxes (a negative gap overlaps boxes, never refused). The
  other axis is untouched.
- Both default `frame: 0` (like `centerAnchor`, never comp current time; the
  compiled batch carries `x`/`y` as `null` and integer `frame`). The box is the
  one `ae_inspect_layers` reports as `world` at that frame (`sourceRectAtTime`
  corners through the layer matrix, axis-aligned bounds). The comp-space delta
  is added to `ADBE Position`; a keyed Position moves every key by the same
  delta (the animation shape is kept), so the box moves by the delta at every
  frame only when the layer is unparented (which v1 requires).
- Refusals, all in preflight before any change: `LAYER_LOCKED`;
  `LAYER_NOT_FOUND`; `UNSUPPORTED` for 3D, camera and light layers, **parented**
  layers (v1), separated Position dimensions, expression-driven Position
  (including one set earlier in the same plan), layers written by
  `copyAnimation` earlier in the same plan, and layers with no box (null
  layers, also a `createNull`/ownerAction ref); `INVALID_VALUE` for a frame
  outside the comp, duplicate layers or bad counts. Layers created earlier in
  the same plan (`{ref}`) are allowed. Zero deltas write nothing; every listed
  layer is still reported in `changedLayerIds`. Conflicts with `offsetKeys`/
  `scaleKeyTiming` on the same layer in one plan, like `fitFont`.
- Math lives in `layoutDeltas` (ES3, `batch.jsx`) and `alignDeltas` /
  `distributeDeltas` (`packages/core/src/geometry.ts`, used by the fake AE);
  reuse them for layout templates (Stage 13 grid, row, column).

### Transform control (D27)

- `setKeyframes {layer, property, keys, replace?}`: `replace: true` removes every
  existing key of that property first, inside the same operation, then writes the
  new keys (default `false` keeps existing keys and merges by frame, as before).
  The key budget restarts at the replace op; retime/keys exclusivity rules are
  unchanged.
- `setKeyEase {layer, property, frames?, ease, incoming?, outgoing?}`: re-eases
  existing keys in place; values and times never change. `frames` omitted
  targets every key; a named frame without a key, or a keyless property, refuses
  `INVALID_VALUE` before any write. The ease vocabulary is the plan ease set
  (`linear`, `hold`, `ease`, `easeIn`, `easeOut`, or `custom` with
  `incoming`/`outgoing` `{speed, influence}` arrays), same rules as
  `setKeyframes` keys.
- `setEffectKeys` keys accept the same ease vocabulary as `setKeyframes`
  (including `custom`); the host replicates one descriptor per side across AE's
  own per-key ease-array length.
- `setSeparateDimensions {layer, separate}`: toggles the Position leader's
  separated X/Y dimensions. While separated, the aliases `positionX` /
  `positionY` are accepted by `setProperty`, `setKeyframes`, `removeKeyframes`
  and `setKeyEase` (they compile to `ADBE Position_0`/`_1`); while joined they
  refuse `UNSUPPORTED`/`VALIDATION_FAILED`, and the separated leader itself is
  refused in favour of the children. Inspection reports
  `dimensionsSeparated`. Native key migration: separating moves the leader's keys
  onto the X/Y children and joining merges them back, so after either toggle
  the target is keyed and a static `setProperty` still refuses `INVALID_VALUE`
  until `removeKeyframes` removes those keys (the remove-keys-before-a-static-
  value rule is unchanged). Position edits in the same plan as a separation
  refuse `VALIDATION_FAILED`; edit Position in a later plan after inspecting
  again. Refusals: 3D, camera/light and locked layers, expression-driven or
  roving-keyed Position (`UNSUPPORTED`).
- Spatial key fields on `setKeyframes` keys, position/anchorPoint only: optional
  `spatial: "linear" | "bezier" | "auto" | "continuous"` plus optional
  `inTangent`/`outTangent` `[x, y]` pairs (only with `spatial: "bezier"`).
  `"linear"` zeroes the tangents manually, `"bezier"` writes the given tangents,
  `"auto"`/`"continuous"` let AE derive them (flags read back; AE may also
  report an auto key as continuous). Native fact (AE 26.5): Position tangents
  are 3-element arrays, also on 2D layers (the host writes `[x, y, 0]` and reads
  back the first two elements), while effect Point tangents are 2-element: the
  host pads to the property's own dimension; native spatial
  key values likewise read back as 3-element arrays (inspection truncates to the
  plan's dimensions). Tangent fields on a non-spatial property refuse
  `INVALID_VALUE`.
- `setAutoOrient {layer, mode: "off" | "alongPath"}`: sets the layer's native
  auto-orientation (2D layers only, like every write). The host maps the mode
  to AE's `AutoOrientType` enum (`NO_AUTO_ORIENT` 4212, `ALONG_PATH` 4213) and
  verifies the readback; a build without the enum refuses `UNSUPPORTED`.

### Layer switch operations

- `createAdjustment {ref, name?}` adds a comp-size white solid with Adjustment
  Layer on, centered and spanning the comp; its solid source is recorded like
  `createSolid`'s (`createdSourceRefs`).
- `setBlendMode {layer, mode}`: 38 camelCase modes mapped in
  `BATCH_CONTRACT.blendModes` to AE's `BlendingMode` keys (AE's own spelling,
  e.g. `SILHOUETE_ALPHA`); a key the running AE lacks refuses `UNSUPPORTED`.
- `setLayerEnabled {layer, enabled}` is the video switch. Hidden layers still
  serve as mattes and effect layer inputs (Displacement Map Layer).
- `setGuideLayer {layer, guide}` toggles `layer.guideLayer` on a live, unlocked
  2D layer. Guide layers never render in a parent comp or the render queue;
  `ae_render_frame` calls `comp.saveFrameToPng`, so rendering the comp itself
  shows its own guide layers like AE's viewer (while hiding guide layers inside
  nested precomps). Inspection (`ae_inspect_comp` and `ae_inspect_layers`)
  reports `guide: true` when enabled (omitted when false) and `source: {name,
width, height, kind, compId?}` (`"file"`, `"solid"`, `"other"`, or `"comp"`)
  for AV layers with a source.
- `setLayerSwitches {layer, switches}` patches any nonempty subset of:
  `motionBlur` (boolean, `AVLayer.motionBlur`), `shy` (boolean, `Layer.shy`),
  `locked` (boolean, `Layer.locked`), `solo` (boolean, `AVLayer.solo`),
  `collapseTransformation` (boolean, `AVLayer.collapseTransformation`),
  `adjustmentLayer` (boolean, `AVLayer.adjustmentLayer`), `quality`
  (`"best"|"draft"|"wireframe"`, `AVLayer.quality` via `LayerQuality`), and
  `label` (integer `0–16`, `Layer.label`). `samplingQuality` is omitted.
  3D AV layers are allowed; cameras and lights allow only non-AV switches
  (`shy`, `locked`, `label`) and refuse AV-only switches (`motionBlur`,
  `collapseTransformation`, `adjustmentLayer`, `quality`, `solo`) with
  `UNSUPPORTED`. `collapseTransformation` checks native
  `canSetCollapseTransformation` when present (otherwise allows only precomp
  and non-null solid layers). AE 26.5 reports it false on text and shape layers
  (always collapsed), so those, created images and nulls refuse `UNSUPPORTED`
  before any write; created solids and adjustment layers may set it. Locked layers refuse every write (`LAYER_LOCKED`) unless
  an earlier `setLayerSwitches` in the same plan unlocked them with
  `locked: false` (within one `setLayerSwitches`, `locked: false` writes first
  and `locked: true` writes last); setting `locked: true` must be the last
  operation targeting that layer in the plan (later ops on it refuse
  `LAYER_LOCKED`). AE 26.5 selects locked layers, so selection restore keeps a
  locked layer selected. Inspection
  (`ae_inspect_comp` and `ae_inspect_layers`) reports `shy`, `solo`,
  `motionBlur`, `collapseTransformation`, `quality` (`null` on cameras/lights)
  and `label` alongside the existing `locked`, `enabled`, `adjustment`,
  `blendMode`, `guide` and `trackMatte`; `ae_inspect_layers` also reports
  `canSetCollapseTransformation` on AV layers when available.
- `setLayerStyle {layer, style, enabled?, ...}` adds, edits, or disables a
  layer style under `"ADBE Layer Styles"` on a live, unlocked 2D non-camera/
  non-light layer. Supported styles and their parameters (all optional
  besides the rule below; each style validates against its own native range
  — probed on AE 26.5 — in TypeScript, the ES3 host and the batch contract
  alike): `stroke` (`size` 0–250, `color` `#RRGGBB`,
  `position` `outside|inside|center`, `opacity` 0–100), `colorOverlay`
  (`color`, `opacity` 0–100), `dropShadow` (`color`, `opacity` 0–100, `angle`
  -360–360, `distance` 0–30000, `size` 0–250), and — D31 — `innerShadow`
  (same fields as `dropShadow` plus `choke` 0–100), `outerGlow` (`color`,
  `opacity` 0–100, `size` 0–250, `spread` 0–100, `noise` 0–100), `innerGlow`
  (`color`, `opacity` 0–100, `size` 0–250, `choke` 0–100), `bevelEmboss`
  (`size` 0–250, `depth` 1–1000, `softness` 0–16, `highlightOpacity` 0–100,
  `shadowOpacity` 0–100), `satin` (`color`, `opacity` 0–100, `angle` -360–360,
  `distance` 1–250, `size` 0–250), and `gradientOverlay` (`opacity` 0–100,
  `angle` -360–360, `scale` 10–150, `reverse` boolean). Each style accepts
  only its own fields; any other field refuses `VALIDATION_FAILED`.
  `gradientOverlay` also accepts a
  `colors` array in the schema only to refuse it with `UNSUPPORTED`: gradient
  colour stops are a custom value that scripts cannot set, so they are never
  faked or approximated. Requires `enabled` or at least one style parameter.
  Adding a not-yet-present style runs the Layer > Layer Styles command by its
  fixed, locale-independent ID (`Stroke` 9008, `Color Overlay` 9006, `Drop
Shadow` 9000, and — D31, native-verified on AE 26.5 via `findMenuCommandId`
  and the self-test — `Inner Shadow` 9001, `Outer Glow` 9002, `Inner Glow`
  9003, `Bevel
and Emboss` 9004, `Satin` 9005, `Gradient Overlay` 9007) with only the target
  layer selected, inside the plan's undo group, then restores selection.
  Native-verified on AE 26.5 (D31): every style group (including Pattern
  Overlay's `patternFill/enabled`) ALWAYS exists as a child of
  `"ADBE Layer Styles"`; the command only makes its group active
  (`canSetEnabled`/`enabled`) and changes no other group. Satin's group
  matchName prefix is `chromeFX/` (`chromeFX/enabled`, `chromeFX/color`,
  `chromeFX/opacity`, `chromeFX/localLightingAngle`, `chromeFX/distance`,
  `chromeFX/blur`), not `satin/`; gradient overlay's group is
  `gradientFill/enabled` and its `reverse` flag is a OneD 0/1 number — the
  host writes 1/0 and inspection reports it back as a boolean. The
  command acts on the comp in the active viewer, so the host opens the comp in
  the viewer, calls `app.activeViewer.setActive()` (needed for a comp created
  in the same script) and reopens the previously active comp afterwards.
  Native-verified on AE 26.5 (2026-11-24): `app.findMenuCommandId("Stroke")`
  and `("Drop Shadow")` return the same-named **effects**, so name lookup is
  never used, and the command does nothing for a comp that is not the active
  viewer. In a freshly started AE the Layer Styles commands also do nothing
  until any Effect menu command has run in the session, so once per host load
  the host applies Effect > Generate > Stroke to the target layer, removes
  exactly that effect, re-selects the layer (removal leaves none selected) and
  then runs the style command; the layer's effect stack ends unchanged.
  Verified on AE 26.5 in a primed session; a cold-start run is still pending.
  No comp viewer refuses `UNSUPPORTED` before mutating. Removing a style sets
  `enabled: false` (never deletes). Inspection (`ae_inspect_layers`) reports
  enabled styles compactly in `styles` for all 9 styles (`stroke`,
  `dropShadow`, `outerGlow`, `innerShadow`, `innerGlow`, `bevelEmboss`,
  `colorOverlay`, `gradientOverlay`, `satin`), omitting `styles` when none are
  enabled.
- `setTrackMatte {layer, matte, type}` uses AE 23+ `setTrackMatte` (`alpha`,
  `alphaInverted`, `luma`, `lumaInverted`; the matte may sit anywhere in the
  stack); `{matte: null}` without a type uses `removeTrackMatte`. The matte is a
  live, unlocked 2D layer of the comp, never the layer itself, and links may
  not form a cycle (`INVALID_VALUE`). AE 26.5 turns the matte layer's video off
  when linking (native-verified); the matte layer is then reported in
  `changedLayerIds`.
- Matte links are inspected (`trackMatte: {layerId, type} | null` in the plan
  context and layer summaries, with `adjustment` and `blendMode`). Deleting a
  layer that another live layer uses as its matte refuses `INVALID_VALUE`;
  precompose refuses either end of a link (`UNSUPPORTED`), now in core as well
  as the native preflight. `duplicate` copies keep the source's matte link.

### Comp settings (D24)

- `setCompSettings {patch}` edits the plan's target comp — comp-target plans
  only (project plans refuse it, `VALIDATION_FAILED`). At most one
  `setCompSettings` per plan (`VALIDATION_FAILED`). The patch is a nonempty
  subset of:
  - `size: [int, int]`, each 4–30000 (the `createComp` bounds). Layers are
    **not** moved or scaled — that is native AE behaviour.
  - `pixelAspect`: number 0.01–100.
  - `frameRate`: number 1–999, fractional allowed (like `createComp`).
  - `durationFrames`: integer ≥ 1, at most 10800 seconds of frames at the
    comp's frame rate after the patch (`LIMIT_EXCEEDED`).
  - `background`: `#RRGGBB` (the comp's `bgColor`).
  - `workArea: {startFrame: int ≥ 0, endFrame: int}` with `endFrame >
startFrame` and `endFrame <= durationFrames` (the patched duration if
    present, else the inspected one); frames are at the post-patch frame rate.
  - `motionBlur`: boolean (the comp's "Enable Motion Blur" switch,
    `comp.motionBlur`).
  - `shutterAngle`: number 0–720; `shutterPhase`: number -360–360.
- Ordering rule: when the patch changes `frameRate` or `durationFrames`, the
  `setCompSettings` operation must be the **only** operation in the plan
  (`VALIDATION_FAILED`, hint "Change frame rate or duration in its own plan,
  then inspect again."), because every other op's frames depend on them.
  Otherwise it may be mixed with other ops anywhere in the plan.
- The host writes in this order: `frameRate`, `durationFrames`
  (`comp.duration = frames / frameRate`), `size` (`width`/`height`),
  `pixelAspect`, `background` (`bgColor` as 0–1 floats), `workArea`
  (`workAreaStart = start/fps`, `workAreaDuration = (end-start)/fps`),
  `motionBlur`, `shutterAngle`, `shutterPhase`. After writing it verifies
  natively — exact frame count via `Math.round(duration*fps)`, size, fps
  within 1e-6, work-area frames — and fails the plan with `INVALID_VALUE` plus
  the AE value when AE clamped a value; AE throwing on an out-of-range value
  is caught and mapped to `INVALID_VALUE`. Node validation and the ES3 host
  validate the same bounds; preflight checks the patch against the inspected /
  native comp state before any write. The result is the normal plan result
  (new revision).
- `ae_inspect_comp` reports `background` (`#RRGGBB`), `workArea`
  (`{startFrame, endFrame}` in frames), `motionBlur`, `shutterAngle` and
  `shutterPhase` in the comp settings (absent from older hosts), alongside
  the existing size/fps/duration.

### Shape modifiers (D29)

- `addShapeModifier {layer, type, params?, group?}`, `setShapeModifier {layer,
modifier, type, params}` and `removeShapeModifier {layer, modifier}` add, patch
  and remove one shape-layer path operator. Types, params and native bounds (a
  `*` param also takes 1–60 named-ease keys `{frame, value, ease}`; everything
  else is static):
  - `repeater`: `copies` int 0–1000\*, `offset` -1000–1000\*, `composite`
    `above`/`below`, `anchor` and `position` [x, y] ±16000, `scale` [x, y]
    ±1000, `rotation` ±360000\*, `startOpacity` 0–100\*, `endOpacity` 0–100\*.
  - `offsetPaths`: `amount` ±16000\*, `lineJoin` `miter`/`round`/`bevel`,
    `miterLimit` 1–100, `copies` int 0–1000\*, `copyOffset` ±16000\*.
  - `mergePaths`: `mode` `merge`/`add`/`subtract`/`intersect`/
    `excludeIntersections`.
  - `roundCorners`: `radius` 0–16000\*.
  - `wigglePaths`: `size` 0–16000\*, `detail` 0–100\*, `points`
    `corner`/`smooth`, `wigglesPerSecond` 0–100\*, `correlation` 0–100\*,
    `temporalPhase` ±360000\*, `spatialPhase` ±360000\*, `randomSeed` int
    0–10000.
  - `zigZag`: `size` 0–16000\*, `ridgesPerSegment` int 0–100\*, `points`
    `corner`/`smooth`.
  - `puckerBloat`: `amount` -100–100\*.
  - `twist`: `angle` ±360000\*, `center` [x, y] ±16000.
- The bounds above are the native ones the AE 26.5 probe measured, not product
  limits: the bound itself is accepted, one step outside refuses
  `INVALID_VALUE` before the host runs (a [x, y] point beyond ±16000 or an
  angle beyond ±360000 refuses `VALIDATION_FAILED` in the plan schema first).
  An omitted param keeps AE's own value on the freshly added filter — repeater
  `copies` 1, `composite` `above`, Offset Paths `amount` 10, `miterLimit` 4,
  `copyOffset` 1, Wiggle Paths `detail` 10 and `wigglesPerSecond` 2, Zig Zag
  `size` 5, `ridgesPerSegment` 10, Pucker & Bloat and Twist `amount`/`angle`
  10 — and the native harness reads every one back from a real filter
  (`runtime.md` D29 records the measured tree).
- **Insert position: the end of the group's contents.** AE applies a modifier to
  the paths above it inside its group, so a filter appended at the end acts on
  every path already there. `group` defaults to `[]`, the layer's root Contents;
  every step of that path must be an existing vector group
  (`PROPERTY_NOT_FOUND`), a non-shape layer refuses `UNSUPPORTED` and an
  incomplete inspection `LIMIT_EXCEEDED`. There is no index parameter: placing a
  modifier between existing items changes what the layer draws and is not
  inferred, and no operation moves or reorders modifiers.
- `setShapeModifier` addresses the inspected `vector` path and repeats the
  `type` inspection reports; a different type refuses `INVALID_VALUE` before
  anything runs, so params are always checked against the right type (unknown
  param `UNSUPPORTED`, wrong kind or out-of-range `INVALID_VALUE`). `params`
  must be nonempty on set; `addShapeModifier` may omit it and AE's own defaults
  apply (a native probe asserts them). A param the inspection left out (its
  native property was missing or unreadable) refuses `PROPERTY_NOT_FOUND`, an
  expression-driven param `UNSUPPORTED`, and a static value over a keyed param
  `INVALID_VALUE` (keys on that param replace its keys).
- Enum params are named in plans and batches and written as AE's native numbers
  (the same split as caps/joins). AE numbers popup items in UI list order:
  Repeater Composite 1 above, 2 below; Merge 1 merge, 2 add, 3 subtract,
  4 intersect, 5 excludeIntersections; Offset Paths Line Join 1 miter, 2 round,
  3 bevel; Points 1 corner, 2 smooth. The native harness writes and reads every
  one of those numbers back, so the order is confirmed rather than assumed.
  `miterLimit` needs the resulting join — the
  patch's own, else the inspected one, with a fresh Offset Paths defaulting to
  Miter — to be `miter`, else `INVALID_VALUE`, because AE hides Miter Limit
  under round/bevel joins (D20's rule). An unreadable join counts as unknown, so
  such a patch has to name `lineJoin: "miter"` itself.
- `removeShapeModifier` removes one supported modifier. A non-modifier item
  refuses `INVALID_VALUE`; a path that moved refuses `PROPERTY_NOT_FOUND`.
  Removing shifts the later sibling indices, and the validator simulates that in
  plan order (like the paint additions).
- At most 32 modifiers per batch (`LIMIT_EXCEEDED`). Keyed modifier params
  replace keys, so a layer carrying them cannot share a plan with
  `offsetKeys`/`scaleKeyTiming` (`VALIDATION_FAILED`).
- Inspection: a modifier item reports `modifier: {type, params}`, each param a
  `{value, keyed, expressionEnabled}` (plus a `keys` count when keyed). Enums
  report their names and a value the host cannot read reports `null`. A missing
  or unreadable param never makes the layer's `vectors` incomplete, so unrelated
  paint, roundness and trim edits keep working; the format accepts any subset of
  a type's params, and `vectorsProblem` refuses a `type` that does not match the
  item's native matchName or a param the type does not have.
- One data table drives everything (D29): `BATCH_CONTRACT.shapeModifiers.types`
  holds each type's filter matchName, its params' native property paths, kinds,
  bounds and defaults; the plan schema, batch gate, ES3 host, fake AE, native
  stub and the `ae_capabilities {ops}` text all read it.

### Shape geometry (D32)

- `createShape` kind `star`: native `ADBE Vector Shape - Star` in star mode
  (`ADBE Vector Star Type = 1`), centered at `[0, 0]`. Requires integer
  `points` (3–128), `outerRadius` and `innerRadius` (1–16000 px), plus optional
  `outerRoundness`/`innerRoundness` (0–100 %, default 0; native matchNames
  `ADBE Vector Star Outer Roundess` / `ADBE Vector Star Inner Roundess`, AE's
  own spelling) and `rotation` (±360000 deg, default 0).
- Inverted radii (`innerRadius > outerRadius`) are valid native state — AE just
  draws the star with the larger inner ring — so the refusal is asymmetric and
  deliberate. `createShape` refuses them (`INVALID_VALUE`) because the plan
  states both radii at once; `setShapeGeometry` refuses only a patch that sets
  both radii as static values (`INVALID_VALUE`). Patching one radius at a time
  therefore keeps an inspected inverted star editable, and keys are never
  compared across time.
- `createShape` kind `path` accepts either `geometry` (single contour) or
  `contours: [geometry, ..]` (2–32 contours, mutually exclusive with
  `geometry`, total vertices across contours ≤ 1024 -> `LIMIT_EXCEEDED`), plus
  optional `fillRule: "nonZero" | "evenOdd"` (`ADBE Vector Fill Rule` 1 / 2;
  defaults to `evenOdd` when `contours` is given so inner contours cut holes).
  All contours are placed in ONE vector group (`[1, 1]`..`[1, N]`) above one
  solid fill (`[1, N + 1]`).
- `setShapeGeometry {layer, vector, geometry}` patches or keys an inspected or
  same-plan rect (`size`, `position`, `roundness`), ellipse (`size`,
  `position`), polystar (`points`, `position`, `rotation`, `outerRadius`,
  `outerRoundness`, plus star-only `innerRadius`/`innerRoundness` — polygon
  mode refuses them with `INVALID_VALUE`, and a polystar whose Star Type could
  not be read refuses them with `UNSUPPORTED` ("unreadable star type") instead
  of guessing polygon mode), or path (`path`: `{vertices,
inTangents, outTangents, closed}`, same bounds as `createShape`). Every field
  accepts a static value or 1–60 strictly increasing named-ease keys
  `{frame, value, ease}` (`setTrimPaths` format and budget) that replace all
  existing keys of that property. Path morph keys require identical vertex
  counts and `closed` flags across every key (`INVALID_VALUE` otherwise). Static
  writes refuse keyed properties (`INVALID_VALUE`); expression-driven properties
  refuse `UNSUPPORTED`; fields that do not belong to the item kind refuse
  `INVALID_VALUE`; missing paths refuse `PROPERTY_NOT_FOUND`; non-shape layers
  refuse `UNSUPPORTED`; incomplete vectors refuse `LIMIT_EXCEEDED`. Keyed
  `setShapeGeometry` conflicts with `offsetKeys`/`scaleKeyTiming` on the same
  layer in one plan (`VALIDATION_FAILED`) and contributes its key frames to
  `Check:`. `setRoundness` stays unchanged.
- Inspection: `vectors` items also report `fillRule` (`nonZero`/`evenOdd`) on
  fills, `size`/`position` on rects and ellipses, polystar data (`starType`:
  `star`|`polygon`, absent when the host cannot read it; `points`, `position`,
  `rotation`, `outerRadius`,
  `outerRoundness`, plus `innerRadius`/`innerRoundness` in star mode), and a
  bounded `shape: {vertexCount, closed, keyed, keys?, expressionEnabled}`
  summary on path items (never full vertex arrays).

### Gradients (D33)

- `setGradient {layer, vector, gradient}` patches an existing
  `ADBE Vector Graphic - G-Fill` or `ADBE Vector Graphic - G-Stroke`;
  `{layer, group, index, kind: "fill" | "stroke", gradient}` adds one at
  one-based `index` in `group` (`[]` is root contents), compiling to batch
  `addGradientFill` or `addGradientStroke`. A same-plan created gradient is
  addressable by later ops in the plan (with sibling index shifts simulated in
  order), just like a same-plan created solid fill.
- `gradient` is a nonempty patch of: `type` (`linear` | `radial`, native
  `ADBE Vector Grad Type` 1 / 2), `start` and `end` (`[x, y]` in layer space
  relative to the group's transform, ±16000 px), `highlightLength` (-100..100 %) and
  `highlightAngle` (±360000 deg) — AE 26.5 hides both on linear gradients and
  `setValue` throws there, so a patch or add that writes either refuses
  `UNSUPPORTED` unless the type is radial after it: `type: "radial"` in the same
  patch, or an inspected static radial type (a keyed or expression-driven type
  refuses; added gradients start linear). Validator and host preflight both
  check it, before any change, `opacity` (0–100), plus stroke-only `width` (0–16000 px),
  `lineCap` (`butt`/`round`/`projecting`), `lineJoin` (`miter`/`round`/`bevel`)
  and `miterLimit` (1–100, reusing `setStroke`'s validation and static-miter-join
  rule). `start`, `end`, `highlightLength`, `highlightAngle`, `opacity` and
  `width` each accept a static value or 1–60 strictly increasing named-ease keys
  `{frame, value, ease}` (`setTrimPaths` format and budget) that replace all
  existing keys of that property.
- `colors` (`[{offset, color, opacity?}]`) is accepted by the schema only to
  refuse `UNSUPPORTED` with a hint to use a Gradient Ramp effect (`ADBE Ramp`)
  for two-colour gradients or let the user set colours in AE (shape gradient
  colour stops are a custom value). `setFill` and `setStroke` keep refusing
  gradients (`UNSUPPORTED`) and now name `setGradient` in the hint.
- Refusals: stroke-only fields on `G-Fill` or `kind: "fill"` (`INVALID_VALUE`),
  static writes on keyed properties (`INVALID_VALUE`), expression-driven
  properties (`UNSUPPORTED`), non-gradient targets (`INVALID_VALUE`), missing
  paths (`PROPERTY_NOT_FOUND`), non-shape layers (`UNSUPPORTED`), incomplete
  vectors (`LIMIT_EXCEEDED`). Keyed `setGradient`/`addGradientFill`/
  `addGradientStroke` conflict with `offsetKeys`/`scaleKeyTiming` on the same
  layer in one plan (`VALIDATION_FAILED`) and contribute their key frames to
  `Check:`.
- Inspection: `vectors` items for `G-Fill` and `G-Stroke` report `type`,
  `start`, `end`, `highlightLength`, `highlightAngle`, `opacity` (and for
  `G-Stroke`: `width`, `lineCap`, `lineJoin`, `miterLimit`), each with
  `keyed`/`keys`/`expressionEnabled` flags like solid paint.

### Text animators and detail (D28)

- `addTextAnimator {layer, ref?, name?, properties, selector?}` works on text
  layers only (any other layer type refuses `UNSUPPORTED`, as does a layer whose
  animator parade is missing). It appends one `ADBE Text Animator` at the end
  of the `ADBE Text Animators` parade under `ADBE Text Properties`, adds the
  requested properties to the animator's `ADBE Text Animator Properties` group
  and one range selector (`ADBE Text Selector`) to `ADBE Text Selectors`,
  applies the optional selector patch to it, and sets the atom name. At most 8
  animators may be added per batch and 16 may exist per layer (`LIMIT_EXCEEDED`).
- `properties` is a nonempty subset of: `opacity` 0–100, `position` [x, y]
  ±16000 and `scale` [x, y] ±10000 (written as the native 3D values
  [x, y, 0] and [x, y, 100]), `rotation` ±360000, `blur` [x, y] each 0–10000,
  `fillColor` #RRGGBB (Rgb in the batch) and `tracking` ±10000. The native
  property matchNames live in `BATCH_CONTRACT.textAnimators.props`
  (`ADBE Text Opacity`, `ADBE Text Position 3D`, `ADBE Text Scale 3D`,
  `ADBE Text Rotation`, `ADBE Text Blur`, `ADBE Text Fill Color`,
  `ADBE Text Tracking Amount`); the native harness writes and reads every one back.
  `ADBE Text Fill Color` is an AE colour value that reads back `[r, g, b, a]`:
  the host's per-property read-back check and the inspection use its RGB.
- `selector` patch fields: `basedOn` (`characters`/`charactersExcludingSpaces`/
  `words`/`lines`), `shape` (`square`/`rampUp`/`rampDown`/`triangle`/`round`/
  `smooth`), and `start`/`end`/`offset`, each a percent −10000..10000 or 1–60
  strictly ascending keys `{frame, value, ease?}` (ease defaults to `linear`).
  The enums are written as native numbers into the selector's
  `ADBE Text Range Advanced` group (probed AE 26.5.4): `basedOn` goes to
  `ADBE Text Range Type2` ("Based On": characters 1, charactersExcludingSpaces
  2, words 3, lines 4), shapes go to `ADBE Text Range Shape` (square 1,
  rampUp 2, rampDown 3, triangle 4, round 5, smooth 6), and
  `ADBE Text Range Units` is pinned to 1 (percentage) before any value write —
  Units is 1 percentage / 2 index (NOT characters/words), and the Start/End/
  Offset family hidden by the current Units value refuses writes. Start/End/
  Offset are the `ADBE Text Percent Start/End/Offset` properties (the
  `ADBE Text Index Start/End/Offset` family exists but is hidden while
  Units = percentage) and can be keyed; Units, Based On and Shape cannot
  vary over time. A static value over a keyed selector field refuses
  `INVALID_VALUE`; expression-driven selector properties refuse
  `UNSUPPORTED`; keying needs `canVaryOverTime` else `PROPERTY_NOT_ANIMATABLE`.
- `removeTextAnimator {layer, animator}` and `setTextAnimatorSelector {layer,
animator, selector? (default 1), patch}`: `animator` is `{ref}` of an earlier
  `addTextAnimator` on the same layer or a 1-based inspected `{index}` (1–16) on an
  `{id}` layer; inspected indices need an inspected layer id (`VALIDATION_FAILED`
  otherwise), refs are plan-wide unique and layer-bound (`VALIDATION_FAILED`).
  A removed or unknown animator refuses `PROPERTY_NOT_FOUND`; a selector index
  past the animator's selector count refuses `PROPERTY_NOT_FOUND`; an Expression
  or Wiggly selector refuses `UNSUPPORTED` (only Range selectors are writable); `patch` must
  be nonempty (`INVALID_VALUE`). Removing shifts later animator indices, simulated
  in plan order like paint additions.
- `setTextKeys {layer, keys: [{frame, text}]}` replaces every existing Source
  Text key with HOLD keys (1–60 keys, strictly ascending frames within the comp,
  text bounded like `setText`). Afterwards static `setText`/`setTextStyle`/
  `setTextRangeStyle` on that layer refuse `INVALID_VALUE` ("keyed Source Text"),
  expression-driven Source Text refuses `UNSUPPORTED`, and key retiming
  (`offsetKeys`/`scaleKeyTiming`) on the layer conflicts (`VALIDATION_FAILED`).
- Text style extensions on `setTextStyle {layer, style}` and
  `createText.style`: `leading` 0–10000 (0 is auto), `allCaps`, `smallCaps`,
  `baselineShift` ±10000, `applyStroke`, `strokeColor` #RRGGBB, `strokeWidth`
  0–1000, `strokeOverFill`. Setting any stroke field implies `applyStroke: true`
  unless the same patch sets `applyStroke` explicitly. `leading` 0 turns
  `autoLeading` on; any other value turns it off and writes `leading`.
  `TextDocument.allCaps`/`smallCaps` are read-only natively, so caps are one
  `fontCapsOption` state (AE 24.0+, older refuses `UNSUPPORTED`): a true field
  selects its state (`allCaps` wins when both are true in one patch), a false
  field clears only its own state; ranges follow the same rule. `createText` with
  `box: {width, height}` (each 1–30000) creates paragraph text via
  `layers.addBoxText([width, height], text)`; without `box` it creates point
  text via `layers.addText(text)`.
- `setTextRangeStyle {layer, start, length, style}` patches one character range:
  `start` is a 0-based character offset, `length` ≥ 1; the batch carries
  `start + 1` and the host calls native `TextDocument.characterRange(start,
start + length)` (0-based start, exclusive end; AE 24.3+, an older AE refuses
  `UNSUPPORTED`). A span past the end of the layer text refuses `INVALID_VALUE`
  before any write (native characterRange throws "Character index range is
  outside of TextDocument bounds"); the preflight knows the text of inspected
  layers and of `createText`/`setText` earlier in the plan. `font`, `justify` and `leading` cannot be changed on a
  range (`UNSUPPORTED`); all other style fields apply to the range only. Keyed
  Source Text refuses `INVALID_VALUE`; a patched `font` that is not installed
  refuses `FONT_MISSING`.
- Inspection: a text layer reports `textAnimators: {complete, items}` with each
  item `{index, name, properties: {key: {value, keyed, expressionEnabled, keys?}},
selectors: [{index, basedOn, units, shape, start, end, offset}]}` (enums by
  name, `null` when unreadable; `units` is `percentage` or `index` and says
  which Start/End/Offset family is visible; `properties` lists only added
  properties, those with `canSetExpression` true, with `fillColor` as RGB);
  every non-text layer reports `textAnimators: null`. An Expression or Wiggly
  selector has no percent Start/End/Offset: all three read
  `{value: null, keyed: false, expressionEnabled: false}` together, which the
  completeness check accepts (a rig with one once made a whole comp
  uneditable); a selector with only some of them absent is malformed.
  The field is required: an older host that omits it fails the inspection
  completeness check with `PROTOCOL_MISMATCH`. That refusal names the failing
  part (`layer <id>: text animators`, `shape contents`, `effects`, `masks`,
  a property's keys, the parent chain, the comp settings, ...). Beyond 16 animators the state is
  `complete: false` and animator edits refuse `LIMIT_EXCEEDED`.
- Native facts asserted by `tests/host/TextAnimators-SelfTest.jsx` in real AE
  2026/2027: all matchNames above resolve on a fresh text layer; `addProperty`
  binds the animator at the end of the parade (a new animator has 0 selectors);
  the animator properties group ALWAYS enumerates 103 children with every
  property dormant until `addProperty` activates it (there is no `hidden`
  attribute, it reads undefined: a dormant property has `canSetExpression`
  false, an added one true, which is the host's "added" marker), so added
  properties are verified individually, never by counting children, and
  references are re-fetched after every `addProperty`; `ADBE Text Fill Color`
  reads back `[r, g, b, a]`; every Units/Based On/Shape enum number
  writes and reads back; the hidden-family rule holds (with Units = index the
  percent Start/End/Offset refuse setValue/setValueAtTime and vice versa);
  selector Start/End/Offset are animatable with defaults 0/100/0; Source Text
  hold keys land at the requested frames and read back their texts; point vs
  box text is told apart by `TextDocument.boxText`; every TextDocument style
  field written above reads back, caps written via `fontCapsOption` read back
  as `allCaps`/`smallCaps` (also on a `characterRange`), and doc-level
  character fields (fill, caps) reflect the FIRST character, so a range patch
  at the start shows through them; `characterRange(0, 4)` round-trips the range
  patch while `characterRange(5, 6)` past it keeps the doc style;
  and each refusal leaves the revision and the native state unchanged.

### Marker operations

- `addMarkers {target, markers, replaceOwned?}` and `removeOwnedMarkers
{target}`. `target` is `{comp: true}` (comp markers, `comp.markerProperty`,
  AE 17.1+; older builds refuse `UNSUPPORTED`) or `{layer: LayerRef}` (an
  inspected `{id}` or a same-plan `{ref}`; the layer's `ADBE Marker`
  property). Cameras, lights and 3D layers are allowed (a marker is not a
  transform edit); locked layers refuse `LAYER_LOCKED`, missing or deleted ones
  `LAYER_NOT_FOUND`.
- `markers`: 1-1000 `{frame, comment?, duration?, label?}`. `frame` is an
  integer comp frame, `0 <= frame < durationFrames` (`round(duration /
frameDuration)`); `duration` integer frames >= 0 (default 0) with
  `frame + duration <= durationFrames`; `comment` string <= 255 characters
  without NUL (default `""`); `label` integer 0-16, AE's label colour (default
  0). Wrong type or range refuses `INVALID_VALUE`; two markers on one frame in
  one operation refuse `INVALID_VALUE`. The host batch carries every field
  (the plan's defaults are applied by `planOperations`) and `replaceOwned`
  (default `false`); a missing one is `VALIDATION_FAILED`.
- Time mapping: a marker lands at `frame * frameDuration` as comp time, written
  with `setValueAtTime` like every other key. Layer marker key times are comp
  time (they follow `setTiming` start changes; native-verified 2026-11-18 in AE
  26.5.3x9 and 27.0x78: a layer starting at frame 10 gets frame 20 at 0.667 s),
  so a layer whose start is not 0 needs no correction; the
  host reads each written marker back and fails `HOST_EXCEPTION` if its key time
  differs. `offsetKeys`/`scaleKeyTiming` do not move markers. Markers on layers
  with time stretch other than 100 refuse `UNSUPPORTED` (their key times are not
  modelled).
- Ownership: every created marker carries `MarkerValue.setParameters({"AEMotionAgent:v1":
"1"})`, separate from the layer comment marker. A marker is owned only if
  `getParameters()["AEMotionAgent:v1"] === "1"`. Markers of the user or other
  tools (for example `ae-auto-beats.jsx`, parameter key `ideas-beat-markers`)
  never carry it and are never replaced or removed.
- `replaceOwned: true` first removes the target's owned markers, then adds.
  `removeOwnedMarkers` removes only owned markers; none present is not an error.
- Collisions: a new marker whose time equals an existing marker's time on the
  target (within 1e-7 s) refuses `INVALID_VALUE`, because `setValueAtTime`
  would silently replace it. Only an owned marker that `replaceOwned` or an
  earlier `removeOwnedMarkers` in the plan removes first frees its frame. The
  native preflight models each target's markers in operation order (including
  start shifts from an earlier `setTiming`, clones, created layers) and refuses
  before any write; Node validation cannot see existing markers, so it checks
  only frames, durations and the layer. More than 10000 markers on a target
  refuse `LIMIT_EXCEEDED`.
- Result: a layer target is in `changedLayerIds` (also for a no-op
  `removeOwnedMarkers`); comp markers change no layer. Part of the plan's one
  undo group.
- Inspection: counts only. `ae_inspect_comp` `comp` carries `compMarkers` (all
  comp markers) and `ownedMarkers`; `ae_inspect_layers` and `ae_explain_comp`
  layers carry `markers` and `ownedMarkers`; the plan context mirrors them as
  optional fields (both present or both absent, `ownedMarkers <= total`). They
  stay out of the revision signature, so a user adding markers does not make a
  plan stale; the native collision check is the authority.

### Owner actions

- `OwnerAction` (`packages/contracts/src/owner-actions.ts`) describes each
  bundled owner script: `id`, `version`, `source {repo, commit, files}`,
  `description`, `params[] {name, type (number|integer|boolean|string|enum),
description, default, min?, max?, options?, maxLength?}`, `minTargets`,
  `maxTargets` and `covered`.
- `ae_capabilities` lists only actions with `covered: true`. Uncovered or
  unregistered actions refuse `UNSUPPORTED` in `planProblem`, `batchProblem`,
  `validatePlan`, `FakeAe` and the ES3 host.
- EditPlan operation: `ownerAction {action, targets: [{id}...], ref?, name?,
params?}`. `targets` are unique inspected 2D unlocked layer IDs bounded by
  `minTargets..maxTargets`. `params` are validated against declared types and
  bounds and normalized with `default` values in declaration order.
- Compiled batch carries `{op: "ownerAction", action, targets, ref: string |
null, name: string | null, params}`. Host dispatch runs inside the plan's
  single undo group (`ownerActionHandlers[op.action]`), marks created layers
  with `AEMotionAgent:v1`, binds `createdRefs[op.ref]` to the control layer ID
  when `ref` is non-null, and reports `createdLayerIds`, `changedLayerIds` and
  `data.ownerActions[] {operationIndex, action, controlLayerId, createdLayerIds,
changedLayerIds}`.
- Bundling: `OWNER_ACTION_BUNDLES` pins source repo commit hashes; `scripts/build.mjs`
  reads `git -C <repo> show <commit>:<path>` when the sibling repo is present
  and verifies parity with the ES3-linted snapshots under
  `apps/ae-panel/jsx/owner-actions/` (injected at `/* @OWNER_ACTIONS@ */`
  inside `host.jsx`'s private closure, with a build-time top-level name
  collision check against `host.jsx` and `batch.jsx`) and binary `.ffx` presets
  under `apps/ae-panel/ffx/` (copied to `dist/ae-panel/ffx/`).
- `autocarousel.create` (pinned to `autocarousel@59236f7a2eaf042eacc4e68a14ab3e51082dfbaa`):
  wraps `acCreateCarouselCore(comp, cards, options)` on 4–50 targets, setting
  `AC_FFX_ROOT` in `host.jsx` to the first folder that holds `Carousel 3D
Ellipse.ffx`: beside `$.fileName` (hosts loaded with `$.evalFile`, as the
  native suites do), else the installer's user, then all-users CEP folder
  `.../Adobe/CEP/extensions/local.ae-motion-agent/ffx`. The manifest's
  `ScriptPath` load leaves `$.fileName` empty, so the installed panel relies on
  the CEP folders. The rig's controls are a `Pseudo/...` effect outside the
  catalog: every setting is chosen in params (later plans cannot edit them),
  forwarding schema-valid params (`mode`, `shape`, `spacing`, `width`, `height`,
  `depth`, `arc`, `radius`, `frontCard`, `speed`, `otherScale`, `otherOpacity`,
  `otherZ`, `range`, `autoOrient`), refusing `2D` + `sphere` or `2D` +
  `autoOrient > 2` with `INVALID_VALUE`, refusing each unusable card by number,
  name and reason with `UNSUPPORTED` before any write (`carouselCardProblem` in
  `batch.jsx`: locked, null, adjustment, camera/light, 3D in `2D` mode, already
  in a carousel; the pinned core only says "Select at least four unlocked
  visual layers"), and returning `{controlLayer,
changedLayers: cardLayers}`. Shapes are `linear`, `ellipse`, `sphere`;
  `path` is not offered (it needs a path layer). The 2D combination rules are
  checked in contracts before anything runs (the host keeps the same refusal).
  Covered since its native suite passed (`test:ae:autocarousel`, AE 27.0x78).
- `cascade.create` (pinned to `cascade@afaef47f6696c31c2a078ee84653ccfc498c129e`):
  wraps `CASCADE_LIBRARY.createRigCore(comp, layers, orderId, loopId)` on 2–50
  targets (Cascade chooses the leader from the animated layer in `targets`),
  forwarding `order` (`left`, `right`, `center`, `edges`, `top`, `bottom`,
  `leader`, `random`), `loop` (`off`, `wave`, `seq`) and applying `delayFrames`
  (0–1000, default 4) to the controller's `Delay` slider in the same plan,
  returning `{controlLayer, changedLayers: memberLayers}`. Covered since
  `test:ae:cascade` passed (AE 27.0x78).
- `proxrig.create` (pinned to `proxrig@a87383731f7f697d063b7f0fa4b72c4cee2385fe`):
  wraps `PROXRIG_LIBRARY.createRigCore(comp, drivers, targets, propertyIds, null)`
  on 2–50 targets where the first `driverCount` (1–49, default 1, must be
  `< targets.length`) layers are drivers and the rest are reacting targets,
  forwarding boolean reaction flags (`position`, `scale` default `true`,
  `rotation`, `opacity`; `pose` is not offered). Contracts and host refuse
  `driverCount >= targets.length` or all reactions `false` with
  `INVALID_VALUE` before anything runs. Returns `{controlLayer, changedLayers:
targets}`. Covered since `test:ae:proxrig` passed (AE 27.0x78). The host
  reads `$.global.__PROXRIG_TEST_FAIL__` only while `AE_SELFTEST` is set, to
  force the suite's rollback case.
- Guide `guides/owner-tools.md` (MCP resource `motion-mcp://guides/owner-tools`,
  prompt `owner-tools`) documents when to use `autocarousel.create`,
  `cascade.create`, and `proxrig.create` instead of `stagger` or hand-keying,
  plus their limits and minimal EditPlan examples.

### Copy operations (D11)

- `copyAnimation {from, to, properties?, timing?, expressions?: boolean}` and
  `copyEffects {from, to, effects?, keys?, replace?}`. `from` is one layer;
  `to` is explicit layers or `{comps: int[], match: string}` (match is a layer
  name with `*` wildcards, applied in every listed comp). In a comp plan layers
  are `{id}`/`{ref}` and `comps` may list only the plan's comp; in a project
  plan (`{project: true, expectRevision}`) every layer is `{compId, id}` and
  the native project revision fences all comps (`STALE_STATE`). One plan is
  one undo group; selection is restored in every touched comp.
- Bounds: at most 50 target layers and 20 comps per op, 8 wildcards per
  pattern, 32 property paths of at most 16 segments. The source layer is never
  its own target (wildcard matches skip it; an explicit self target is
  `INVALID_VALUE`). Zero matches in a listed comp, or several matches without
  `*`, is `INVALID_VALUE` naming the comp. Existing per-plan key and effect
  budgets apply to the expanded writes.
- `copyAnimation`: `properties` are matchName paths under
  `ADBE Transform Group` (default), `ADBE Effect Parade/<index|matchName>/...`
  or `ADBE Root Vectors Group/...`; other roots are `INVALID_VALUE`. Every
  keyed property under a path is copied key by key (value, time, temporal
  ease speed/influence, in/out interpolation, spatial tangents, roving,
  temporal and spatial continuous/auto-bezier); existing target keys are
  replaced; unkeyed properties copy their static value. Expressions are not
  copied by default (a pre-expression value is read for the static value).
  `expressions: true` also copies the expression text of every expression-driven
  source property to its target (D15): it is `UNSUPPORTED` with the settings hint
  while expressions are off, each text passes the same guards as `setExpression`
  (blocked text refuses `UNSUPPORTED`), the project must use the JavaScript
  engine, and an expression that errors on the target is removed again and
  fails `INVALID_VALUE`; the report counts `expressions`. A target
  lacking a path, a dimension mismatch or an expression-driven target property
  refuses before any change.
- Timing: without `timing`, a key keeps its offset from the layer start, so it
  lands at `target.startTime + (key - source.startTime)` (what pasting at the
  same layer time does). With `timing: true` the target also takes the
  source's startTime, inPoint and outPoint (converted to the target comp's
  frame rate); reversed or empty timing (`inPoint >= outPoint`) on either the
  source or any destination refuses `UNSUPPORTED`. Across frame rates times
  convert by seconds; a key or timing value more than 0.01 frame off a whole
  frame is `INVALID_VALUE`.
- Same-plan sequencing: in host preflight, later operations of the same plan
  that write to a property copied by `copyAnimation` or edit effects on a layer
  written by `copyEffects` refuse `VALIDATION_FAILED` ("split into a later
  plan"); this includes a second `copyEffects` onto, or from, that layer,
  because copied effects are not in the plan's effect model. `fitFont` and
  `centerAnchor` refuse only after copies of Anchor Point, Position, Scale or
  Rotation; a same-plan duplicate keeps its origin's expression state.
  `copyEffects` also refuses source or destination layers sealed by an
  earlier `applyPreset` in the same plan (`UNSUPPORTED`).
- `copyEffects`: `effects` picks source effects by 1-based index or matchName
  (default all); catalog effects only (`UNSUPPORTED` otherwise). Copies are
  appended in order with every parameter and, unless `keys: false`, keys with
  eases. `replace: true` first removes target effects with the same matchNames.
  Layer parameters map to the layer with the same unique name in the target's
  comp; a reference to the source layer maps to the target itself; no match is
  `INVALID_VALUE`.
- The result's `data.copied[i]` lists per target `{compId, layerId, ...counts}`
  (keyedProperties, staticProperties, keys; effects, removedEffects, params,
  keys). For explicit `to` arrays, the executor verifies the host-reported
  `{compId, layerId}` pairs match the plan's resolved targets. The
  `changedLayerIds` are the targets.

### Recolor and fitFont

- `recolor {map: {"#RRGGBB": "#RRGGBB"} (1–32 pairs), comps?: int[],
skipComps?: int[], layers?: CopyLayer[]}` runs in a project-target plan (D11)
  or a comp-target plan (that comp only). In a comp plan `comps` may only name
  that comp, `skipComps` may not exclude it, and `layers` are `{id}`/`{ref}`.
  In a project plan `comps` omitted scans all project comps minus `skipComps`
  (or the comps of `layers` when `layers` is given), and `layers` are
  `{compId, id}`. Case-insensitive duplicate keys in `map` refuse
  `INVALID_VALUE`; identity pairs (`#A -> #A`) are no-ops; swaps are
  simultaneous.
- Exact 8-bit hex matching (`Math.round(c * 255)` for in-gamut `[0, 1]`
  channels) covers: shape solid fills and strokes (static and keys; gradient
  fills/strokes are reported as skipped with `reason: "gradient"`), effect
  colour parameters (`PropertyValueType.COLOR`, static and keys), text fill and
  stroke (static and every Source Text key, preserving layer names), enabled
  layer style colours (all 8 inspected Batch B styles, static and keys), and
  solid `SolidSource` colours only when every use of that solid is inside the
  chosen comps (and explicit `layers` if given; otherwise skipped with
  `reason: "sharedOutsideScope"`) and no layer sharing that solid in any chosen
  comp is locked (otherwise skipped with `reason: "locked"`, regardless of
  whether `layers` was given). Properties with expressions are never
  touched (`reason: "expression"`); locked layers encountered during whole-comp
  scans are skipped (`reason: "locked"`), while explicitly listed locked layers
  refuse `LAYER_LOCKED`.
- Bounded: preflight counts all writes and refuses `LIMIT_EXCEEDED` when more
  than 5000 writes would occur, before mutating. `data.recolored[i]` reports
  `{operationIndex, totalWrites, counts: {shapes, effects, text, layerStyles,
solids}, byComp: [{compId, writes, counts, changedLayerIds}], skipped:
[{compId, layerId, category, property?, reason}], skippedTruncated?}` (skipped
  capped at 200). The executor verifies every `byComp` entry and its
  `changedLayerIds` fall inside `recolor`'s chosen comps/layers and keeps the
  exact unexpected-change check for the rest of the plan. Selection is restored
  in every touched comp.
- `fitFont {layers: Layer[] (1–100 unique), font: PostScript, keep?: "width" |
"size", respace?: boolean, frame?: int}` (comp-target plans only, default
  `keep: "width"`, `respace: false`, `frame: 0`):
  - Refuses same-plan `{ref}` layer targets with `UNSUPPORTED` ("apply fitFont
    in a later plan").
  - Sets `font` on every listed text layer (including all Source Text keys;
    refuses `FONT_MISSING` if not installed, `UNSUPPORTED` for non-text, 3D,
    expression-driven Source Text, or text documents with multiple character
    styles).
  - `keep: "width"` scales `fontSize` (clamped to `1..1296`, scaling all Source
    Text keys proportionally) in two measurement iterations so `sourceRectAtTime`
    ink width at `frame` matches the pre-swap width; `keep: "size"` swaps font
    only.
  - Visual centre preservation: shifts `ADBE Position` (static, every key, or
    separated `ADBE Position_0`/`_1` static/keyed) by
    `-(R(rot) * S(scale / 100) * (newLocalCenter - oldLocalCenter))`; refuses
    keyed or expression-driven Scale or Rotation, expression-driven Position, or
    layers whose transform expressions changed earlier in the same plan
    (`UNSUPPORTED`), like `centerAnchor`. Also conflicts with `offsetKeys`/
    `scaleKeyTiming` on the same layer in one plan.
  - `respace: true` (requires ≥ 2 layers, `INVALID_VALUE` otherwise, ordered
    left to right): after the swap and centre compensation, shifts each layer's
    position (static or every key, mapped through the inverse parent matrix if
    parented) by a constant offset so consecutive horizontal ink-box gaps at
    `frame` equal the pre-swap gaps while keeping the group's horizontal
    midpoint centred.
  - `data.fitFonts[i]` reports `{operationIndex, font, keep, respace, frame,
layers: [{layerId, oldSize, newSize, oldWidth, newWidth}]}`.

### Import and assets (D34)

- `importFile {ref, file, as?, sequence?, frameRate?, folder?}` (project-targeted
  plans only; comp plans refuse `VALIDATION_FAILED`): imports a local
  file into the project via `ImportOptions`.
  - `file` must be an absolute local path (`C:\...` or `/...`, no UNC/device paths, no `.`/`..`
    traversal, max 260 chars, max 4 GB) whose extension is in the whitelist
    (matched case-insensitively, so camera files like `.MP4`/`.MOV` pass):
    video (`mp4`, `mov`, `m4v`, `avi`, `webm`, `mxf`), audio (`wav`, `mp3`,
    `aac`, `m4a`, `aif`, `aiff`), still/sequence image (`png`, `jpg`, `jpeg`,
    `tif`, `tiff`, `exr`, `psd`, `tga`, `bmp`, `gif`), vector (`ai`, `eps`,
    `pdf`, `svg`).
  - `as`: `"footage"` (default), `"comp"`, or `"compCroppedLayers"`. Layered
    comp modes accept only `psd` or `ai` (`INVALID_VALUE` otherwise) and are
    mutually exclusive with `sequence: true`.
  - `sequence: true` imports the numbered image sequence starting at `file`
    (`io.sequence = true`, `io.forceAlphabetical = false`); allowed only for
    image extensions (`INVALID_VALUE` otherwise). `frameRate` (1–120) sets
    `FootageItem.mainSource.conformFrameRate` and requires `sequence: true`.
  - Imported items land in the owned `"Motion MCP Assets"` root folder (shared
    with `createImage`) unless `folder` names an inspected folder `{id}`, a
    same-plan `createFolder` `{ref}`, or `{root: true}`. For layered PSD/AI comp
    imports, AE's auxiliary `<name> Layers` folder is also moved into the same
    destination folder, marked owned and reported in `layersFolderId` and
    `createdFolderIds`. Only items created by that one import (diffed against a
    snapshot of the project item ids taken immediately before the native
    `importFile` call) are moved, re-marked or reported; items created earlier
    in the same plan (earlier imports, `createComp`, `createFolder`) and the
    destination folder itself are never touched.
  - Preflight verifies `file.exists`, `0 < file.length <= maxBytes`, and
    `io.canImportAs(asEnum)` before any mutation; an AE build without SVG import
    refuses `UNSUPPORTED` cleanly without dialogs.
  - At most 50 `importFile` operations per plan (`LIMIT_EXCEEDED`). Result
    reports `data.importedItems[]` with `{operationIndex, ref, itemId, kind,
layerCount, layersFolderId, folderId}` plus `createdSourceRefs` /
    `createdCompRefs` / `createdFolderIds`.
- `placeItem {ref, item: {id}|{ref}, comp?, name?, position?, startFrame?,
above?}` adds an existing footage or comp item (or a same-plan `importFile`/
  `createComp` `{ref}` in a project-targeted plan) as an owned layer.
  - In comp-targeted plans, `comp` must be omitted or match the target comp,
    `item` must be `{id}` (never a comp-plan ref), and `above` works like
    `placeComp`. In project-targeted plans, `comp: {id}|{ref}` is required and
    `above` is refused (`VALIDATION_FAILED`).
  - Folders are refused (`INVALID_VALUE`); placing a comp inside itself or a
    descendant cycle is refused (`UNSUPPORTED`). `startFrame` defaults to 0 and
    must be inside the target comp duration (`INVALID_VALUE`).
  - Audio-only footage (`!hasVideo && hasAudio`) creates an audio layer; passing
    `position` for an audio-only item refuses `INVALID_VALUE`. Visual items
    default `position` to the comp centre. The Node validator models a placed
    item layer as footage-kind; transform writes on an audio-only layer are
    refused by the host's native failure late in the batch (by design).
  - Placing a comp into a comp that the same plan already placed into it
    (directly or through same-plan refs, including via `replaceSource`) is
    refused `INVALID_VALUE` with the offending operation index, before any
    mutation.
- `replaceSource {layer, item: {id}}` (comp-targeted plans only) runs
  `AVLayer.replaceSource(item, false)` on an existing footage or precomp layer
  (or same-plan `createImage`/`placeComp`/`placeItem` ref). Refuses locked
  layers (3D layers are allowed: replacing a source does not touch 3D state),
  text, shape, camera, light, null, solid and adjustment layers
  (`UNSUPPORTED`), folders (`INVALID_VALUE`), and any comp that is the target
  comp or contains it (`UNSUPPORTED`, including cycles created inside the same
  plan, refused `INVALID_VALUE` with the operation index).
- `replaceFootage {item: {id}|{ref}, file, sequence?}` (project-targeted plans
  only) runs `FootageItem.replace(file)` or `replaceWithSequence(file, false)`
  on a file-based `FootageItem` the plan explicitly targets (by id or same-plan
  ref). Refuses comps, folders, solids (`SolidSource`) and placeholders
  (`PlaceholderSource`) with `UNSUPPORTED`; enforces the same file path,
  whitelist, existence, size and `canImportAs(FOOTAGE)` preflight as
  `importFile` (`sequence: true` requires an image extension). The replacement
  may not change the footage kind: a video item refuses an audio-only extension
  and vice versa, and a still/sequence image refuses a video extension
  (`INVALID_VALUE`, comparing the extension class with the item's current file
  extension). Result reports `data.replacedFootage[]` with `{operationIndex,
itemId, usedIn}` where `usedIn` lists up to 100 comp ids using the item, so
  the caller can tell the user exactly what changed.
- Inspection (`ae_list_items`): footage entries (`type: "footage"`) include
  `footageKind` (`video` | `audio` | `still` | `sequence` | `vector` |
  `missing` | `placeholder`; a missing file or `PlaceholderSource` reports
  `missing`/`placeholder`, an animated GIF reports `video`), `durationFrames`,
  `frameRate`, `hasVideo`, `hasAudio`, `width` and `height`. Audio-only items
  report `durationFrames` from `item.duration` at the comp-independent rate
  `1/frameDuration` only when `frameDuration > 0`; otherwise `durationFrames`
  is null, `durationSeconds` carries `item.duration` and `frameRate` is null.

### Macro operations

- Macros exist only in submitted plans. `expandPlan` in core rewrites them from
  the same pinned inspection into ordinary operations; validation, compilation,
  the batch identity and every result index refer to the **expanded** plan, and
  each expansion adds a warning naming the macro's index and the expanded
  index range. The host and the batch contract never see a macro.
- `stagger {layers: [{id}...] (2–1000 unique inspected IDs, no refs),
stepFrames: integer, order: given | topToBottom | bottomToTop}`. The first
  layer in order keeps its visible in-point (the earlier of in/out, so
  reversed layers line up by where the bar begins); each next layer moves whole
  (start, in, out and keys together, one `setTiming {startFrame}` each) so its
  visible in-point is `stepFrames` after the previous one. Zero aligns,
  negative runs backward, and re-running the same stagger changes nothing.
  `topToBottom` follows the inspected stack order; selection click order is
  not inspected, so the AI passes `given` for any other order.
- Refusals before mutation: unknown layer (`LAYER_NOT_FOUND`), an earlier
  `setTiming`, `setOrder`, `delete`, `precompose`, `stagger` or `sequenceLayers`
  of the same layers in the plan, and start or visible in-point off whole comp
  frames (`UNSUPPORTED`); locked/3D layers and native timing bounds through the
  ordinary `setTiming` validation.
  A refusal of the macro itself carries its submitted index; every other
  index refers to the expanded plan.
- `sequenceLayers` is the second macro and follows the same expansion and index
  rules; its placement semantics are in "Time operations (D30)".

## ToolResult and errors

```text
ToolResult
- requestId, tool, status (ok|error|partial)
- data, warnings[], changedLayerIds[], createdLayerIds[]
- revision (state token after the call), durationMs
- error? { code, message, aeDetail?, retryable, partialChanges, hint }
```

Error codes: `AE_NOT_CONNECTED`, `AE_BUSY`, `AUTH_FAILED`,
`PROTOCOL_MISMATCH`, `NO_PROJECT`, `NO_ACTIVE_COMP`, `COMP_NOT_FOUND`,
`LAYER_NOT_FOUND`, `LAYER_LOCKED`, `PROPERTY_NOT_FOUND`,
`PROPERTY_NOT_ANIMATABLE`, `INVALID_VALUE`, `FONT_MISSING`, `STALE_STATE`,
`LIMIT_EXCEEDED`, `VALIDATION_FAILED`, `HOST_EXCEPTION`, `TIMEOUT`,
`RENDER_FAILED`, `UNSUPPORTED`, `CANCELLED`. `AE_BUSY`, `AUTH_FAILED` and
`PROTOCOL_MISMATCH` are transport codes: a busy host, pairing refusal and a
mismatched build. Errors name the operation index that failed.

## Low-level host batch (not EditPlan)

`applyBatch.params.batch` contains `schemaVersion: 1`, `taskId`, `summary`,
explicit `compId`, the last inspected opaque `expectRevision`, and a nonempty
`operations` array. It is a developer/core interface, not an AI-facing schema.
The plan compiler translates EditPlans into this format; the operation list
below is the original five-operation baseline, extended by every operation
above.

- Five whitelisted operations: `createText`, `createShape` (rect/ellipse),
  `setProperty`, `setKeyframes`, `removeKeyframes`. New layers use unique
  defined-before-use refs; existing layers use native IDs scoped to the comp.
- Creation requires a name and 2D position. Text requires an installed exact
  PostScript font, size and RGB fill; no substitute/fallback or font download.
  Shapes require a size and RGB fill. Contracts own verified shape matchNames.
- Writes use only the five 2D transform matchName paths (anchor, position,
  scale, Z rotation, opacity). Dimensions/ranges come from the shared table.
  Refuse locked, 3D/camera/light, missing, expression-driven, separated-position
  and roving-key targets rather than guess; each refusal names the property and
  its one cause. Static assignment requires no keys.
- Keys specify integer comp-relative frames, values and explicit temporal
  `linear`/`hold` interpolation. Merge/update preserves unspecified keys;
  removal names exact frames and refuses missing keys. Preflight simulates
  key state in operation order. Frames must be inside the actual comp duration.
  The 60-key budget is cumulative per target/property across the whole batch.
- Node and ES3 validate the same data-only descriptors, references, values and
  budgets. AE additionally preflights all native targets/fonts/timing before
  opening one undo group. Created IDs are recorded immediately; failure stops
  and reports zero-based operation index, completed count, IDs and partial
  changes without rollback. Restore captured layer selection inside the group;
  reach `endUndoGroup` through `finally`, including failure paths.
- Inspections return opaque `r1-` tokens combining host-load nonce, conservative
  project identity epoch, native `Project.revision`, host mutation serial and
  comp/ID/order/settings signature (D8: comp time and layer selection are
  excluded; execution captures the live selection and restores the surviving
  IDs). Missing native revision fails closed; no
  weak fingerprint-only fallback. AE 26.5 verification confirms stable repeated
  project-wrapper access, unchanged inspect tokens, and invalidation by native
  project edits or host reload. A new host load/session invalidates old
  state; native IDs never recover by name.
- Mutations require a pinned inspected `hostSessionId`. Transport protocol is
  `ae-motion-agent/3`, refusing other builds rather than assuming
  their mutation safety. Reinstall/reopen matching panel and client together.
  Timeouts/disconnects/malformed callbacks mark an already dispatched mutation's
  outcome as uncertain (`partialChanges: true`); explicit pre-dispatch refusals
  remain unchanged. No replay. Mutation request IDs are never evicted within a
  bridge lifetime; exhausting their capacity (8192) refuses new mutations and
  requires a new session. Read request IDs keep a rolling window of 8192.
- `ae:query` stays read-only. A single owner “ready” authorizes the current AE
  test session, with no repeated prompt or empty/clean/unsaved-project gate.
  Exactly one running AE 2026 or 2027 and the shared desktop lease remain required.
  Tests create/clean only newly marked scratch comps and verify preservation
  of original item IDs and render-queue count. Fault injection is an ignored,
  fixed test-source copy, not a production operation or runtime switch.
  No project reset/save/close/Undo.
