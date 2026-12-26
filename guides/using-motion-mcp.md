# Using Motion MCP

Read this first; then open only the topic guide your task needs.

You control the user's open After Effects project through validated EditPlans.
You never send scripts, and expressions only through `setExpression` when the
user has turned them on; the server validates every plan, applies
it as one undo step, and refuses anything stale, unsupported or unsafe.

## Workflow

1. `ae_status` — connection, active comp, and the `projectRevision` that
   project-targeted plans (createComp) need.
2. `ae_inspect_comp` — comp settings, `revision`, and a compact layer list:
   ids, names, types, parents, selection, timing, keyed property counts and
   text strings. Comps over 50 layers come in pages (`paging.nextOffset`). A
   field that is left out is at its default (the tool description lists them),
   so no `locked` means unlocked; zeros and unknown values are always shown.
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
items, keyable).

## Which guide to open

Read `motion-mcp://guides/<name>` before you write that kind of plan.

| When you need                                                                                                                        | Guide                 |
| ------------------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| Text style, box text, typewriter, word reveal, animators, font swap                                                                  | `text`                |
| Shapes, dashes, Trim Paths, repeaters, gradients, masks, mattes                                                                      | `shapes-and-masks`    |
| Re-ease, shift keys, motion paths, markers and beats, remap, speed                                                                   | `keys-and-timing`     |
| Background, comp settings, blend, parent, align, precompose, `recolor`                                                               | `layers-and-comps`    |
| 3D layers, card flips, cameras, lights, shadows, depth of field                                                                      | `cameras-and-3d`      |
| Folders, import, file swaps, placing comps, copying between comps, duplicating a comp, exporting a video, checkpoints, project check | `project-and-assets`  |
| Effects, adjustment layers, glow, shadow, layer styles                                                                               | `effects`             |
| Glass, eased letters, click, moving cut, button to scene, camera push, soft background                                               | `recipes`             |
| Motion basics, using the user's templates, and saving an animation as one                                                            | `templates`           |
| `setExpression`, springs, hops, `.ffx` presets                                                                                       | `expressions`         |
| A whole new comp from one SceneSpec                                                                                                  | `scene-building`      |
| Layers that follow a leader, react to a layer, or form a carousel                                                                    | `owner-tools`         |
| Recreating a reference image or video                                                                                                | `recreation-workflow` |
| Checking the result after a visual change                                                                                            | `self-check`          |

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
  with `createComp` operations (what else project plans take: the `project-and-assets` guide),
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
- 3D layers take `[x, y, z]` for `position`, `anchorPoint` and `scale` (a
  two-value write is refused); read the `cameras-and-3d` guide first.
- Colors are `"#RRGGBB"`.
- Properties: `anchorPoint`, `position`, `scale`, `rotation`, `opacity`;
  `positionX`/`positionY`/`positionZ` once separated (`keys-and-timing`); the
  3D, camera, light and material options are in `cameras-and-3d`.
- Ease: `linear`, `hold`, `ease`, `easeIn`, `easeOut`, or `custom` with explicit
  `incoming`/`outgoing` speed and influence. Names follow AE and describe one
  key: `easeOut` eases _leaving_ that key (slow start), `easeIn` eases
  _arriving_ at it (soft landing). The named eases are AE's gentle 33%.
- Stronger curves use `custom` with speed 0 and influence 0.1–100 per side:
  the start key's `outgoing` shapes the start, the end key's `incoming` the
  landing. A typical entrance: start `outgoing` 0.1 (fast start), end
  `incoming` 70 (soft landing; 90 is punchier); an exit mirrors it; an S-curve uses 60–85
  on both. Give one entry per temporal dimension (scale 3, others 1).
- `easeOut` on a start key therefore looks like CSS `ease-in`. To copy a CSS
  `cubic-bezier(x1, y1, x2, y2)` on one segment, read the `keys-and-timing` guide.

## Common edits

- Find a comp: `ae_list_comps` with a `query` from the user's words; `usedIn: 0`
  marks top-level comps, `active` the open one.
- Move without animation: `setProperty` with the new value per layer (read
  current values with `ae_inspect_layers`).
- Slide or fade in: `setKeyframes` on `position` or `opacity`. A property
  that already has keys must have them removed (`removeKeyframes`) before a
  static `setProperty` — or replace them wholesale in one step with
  `setKeyframes` and `"replace": true`.
- Change keyed values but keep the user's easing: read each key's `planEase`
  from `ae_inspect_layers` and pass it unchanged with the new value in
  `setKeyframes` (same frames). A key whose `planEase` is null has a curve no
  plan ease reproduces (mixed linear/Bézier sides, auto-Bézier, continuous,
  influence below 0.1); say that its easing will change before rewriting it.
- Stagger: `{"op": "stagger", "layers": [{"id": 12}, {"id": 14}], "stepFrames": 2,
"order": "topToBottom"}`. The first layer in order keeps its in-point; each
  next one moves whole (keys included) to begin `stepFrames` later. Use
  `bottomToTop`, or `given` with your own order (for example sorted by inspected
  position). Selection click order is not inspected by plans; the panel names
  selected layers in click order when the user attaches them. Put `stagger` before other
  timing or order edits of the same layers; result indices refer to the
  expanded `setTiming` operations listed in the warnings.
- Recolor a shape or animate its colour: `setFill`/`setStroke` with the `vector`
  path from the layer's inspected `vectors` (`fill.color` for static, or
  `fill.colorKeys` for `[{frame, value, ease}]` keyframes).
  A text layer: `setTextStyle` with `style: {"fill": "#RRGGBB"}`. A solid, or
  one colour everywhere: `recolor` (`layers-and-comps`).
- Create centered text: `createText` with `style.justify: "center"` and a font
  from `ae_list_fonts`, then `centerAnchor` on `{"ref": "..."}` in the same
  plan, then `setProperty` on `position` to `[width / 2, height / 2]` (for a
  slide-in or slide-up animation, use `setKeyframes` on `position` after
  `centerAnchor` with `[width / 2, height / 2]` as the final key).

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
  are marked `owned: true`; no `owned` means it is not ours.
- Never claim the project was saved; this tool never saves, closes or replaces
  the user's project.
- If a request needs something not in `ae_capabilities` (expressions when
  disabled, third-party effects), say so instead of approximating it.
