# Keys and timing

Read this when you change the timing or easing of existing keys, layer time or markers, or need motion paths.

`ae_motion_graph` shows a property's value and speed curve;
`ae_analyze_motion` measures the user's own comps (`save: true` only when they
ask you to remember their style). The eases, `custom` curves and stagger are in `using-motion-mcp`.

## Keys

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
- Shift all keys of a layer: `{"op": "offsetKeys", "layer": {"id": 12}, "frames": 10}`
  moves every keyframe of that layer (transform, effects, masks, shapes, text,
  time remap; not markers) and keeps its easing. Use `setTiming` `startFrame`
  instead to move the whole layer bar with its keys.
- Speed up or slow down: `{"op": "scaleKeyTiming", "layer": {"id": 12}, "factor":
0.8, "anchorFrame": 0}` scales key times around the anchor (0.8 = 25% faster)
  and snaps them to whole frames; add a trim-only `setTiming` (`inFrame`,
  `outFrame`) for the same layer if its bar should shrink too. A retimed layer
  takes no other key, start-time, duplicate or delete edit in the same plan.

## Copy a CSS curve

For one segment from value `v1` to `v2`, with `S = (v2 - v1) / seconds` and
`cubic-bezier(x1, y1, x2, y2)`, use `custom` eases:

- start key `outgoing`: influence `100 * x1`, speed `(y1 / x1) * S`
- end key `incoming`: influence `100 * (1 - x2)`, speed `((1 - y2) / (1 - x2)) * S`

Example: `cubic-bezier(0.16, 1, 0.3, 1)`, `positionY` 640 to 440 in 0.5 s, so `S`
is -400: outgoing speed -2500, influence 16; incoming speed 0, influence 70.

- Influence stops at 0.1: treat `x1 = 0` as 0.001 and `x2 = 1` as 0.999.
- Unseparated `position` takes speed along the path: use the distance, always
  positive. A curve with `y1` or `y2` outside 0–1 overshoots, so separate the
  dimensions first or add a key.
- Work out `S` per dimension for `scale`; where the value does not change, use
  speed 0.

## Markers and beats

- Markers (add them before stretching: a stretched layer refuses them):
  `{"op": "addMarkers", "target": {"comp": true}, "markers": [{"frame":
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

## Layer time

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
