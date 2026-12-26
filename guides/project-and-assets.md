# Project and assets

Read this when you organize the Project panel, import or replace files, place comps, or copy between comps.

## Project housekeeping (folders, move, rename)

Discover project item IDs and `projectRevision` with `ae_list_items` (filter by `query`, `type: comp|footage|folder|solid`, `folderId`, `offset`, `limit ≤ 200`). Footage entries also report `footageKind` (`video|audio|still|sequence|vector|missing|placeholder`), `durationFrames`, `frameRate`, `hasVideo`, `hasAudio`, `width` and `height` (audio-only items without a frame duration report `durationSeconds` and `frameRate: null` instead). In a project-targeted plan (`target: {project: true, expectRevision}`), organize items with `createFolder`, `moveItems` (1–200 unique items, `to: Folder`), and `renameItem` (`Item = {id} | {ref}` from earlier `createComp`/`createFolder`/`importFile`; `Folder = Item | {root: true}`; names 1–255 printable; no delete). Moving a folder into itself/descendants or moving/renaming root refuses before mutating; moving an item already in the destination is a no-op.

```json
{"op": "createFolder", "ref": "comps", "name": "01 Comps"}
{"op": "moveItems", "items": [{"id": 12}], "to": {"ref": "comps"}}
{"op": "renameItem", "item": {"id": 12}, "name": "Main Comp"}
```

`rename` and `renameItem` refuse (`UNSUPPORTED`) when an expression quotes the
old name, and list the places: After Effects does not rewrite them. Keep the
name, or pass `expressions: "keep"` and then set the new expression text.

## Import and assets (video, audio, sequences, SVG, layered PSD/AI, source swaps)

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

## Place existing comps (Figma to AE screens)

Screens from Figma to AE arrive as comps: find them with `ae_list_comps`, look
inside with `ae_inspect_comp`/`ae_inspect_layers` on that comp, place them in
the main comp with `placeComp`, then animate the placed layer
(position/scale/opacity keys, effects) like any layer; edit inside the screen
comp with a plan targeting that comp.

```json
{ "op": "placeComp", "ref": "screen", "comp": 42, "startFrame": 15, "above": { "id": 10 } }
```

## Copy animation and effects across comps

Use a project plan (`target: {project: true, expectRevision}` from
`ae_status`) and address layers as `{compId, id}`:

```json
{"op": "copyAnimation", "from": {"compId": 12, "id": 431},
 "to": {"comps": [13, 14], "match": "restaurant-*"}, "timing": true}
{"op": "copyEffects", "from": {"compId": 12, "id": 431},
 "to": [{"compId": 13, "id": 502}], "replace": true}
```

Keys, eases, tangents and roving are copied exactly; expressions only with
`"expressions": true` when the user enabled them (see the `expressions` guide). Inside one comp
the same ops work in a comp plan with `{id}` layers. Copy in a later plan when this one already
renames or creates layers a name pattern can match, or changes the structure, separation or
expressions of what is copied. `copyAnimation` of anchor,
position, scale or the whole transform needs both layers 2D or both 3D.

## Copy whole layers into another comp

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

## Duplicate a whole comp

`duplicateComp` (project plans) makes a new version of a comp that can be changed
without touching the original:

```json
{ "op": "duplicateComp", "ref": "v2", "comp": { "id": 12 }, "name": "Promo DE" }
```

- Every comp inside it, at any depth, is copied once, and the copies use each
  other. `"nested": false` copies only the comp itself; its precomp layers then
  still show the original inner comps, so a change inside one changes both.
- Footage and solids stay shared. Layer names, keys, parents, mattes and effect
  layer links stay. `comp("name")` in the copies' expressions is pointed at the
  copied comps; a result with `expressionsOnOriginal` names links that could not
  be, so tell the user.
- `data.duplicatedComps` lists `sourceId`, `compId` and `name` of every copy: use
  those ids to rename the inner comps or edit them in later plans. Copies land in
  the originals' folders; `moveItems` with the `ref` moves the new comp.
- At most 100 comps and 3000 layers in one operation.

## Check the whole project

`ae_check_project` reads every comp once and changes nothing. Use it when the
user asks what is broken or unused, before a handover or export, or after a big
restructuring. `counts` holds every total; each list shows the first `limit`
entries (default 20, up to 200).

- `expressionErrors`: After Effects' own message, from evaluating each expression
  at the first, middle and last frame of its layer. An expression that fails only
  in between is not found.
- `missingFiles`: path and comps; `placeholder: true` is a stand-in made on
  purpose. `replaceFootage` links a new file once the user names it.
- `missingFonts`: the PostScript name and its layers. Offer installed fonts from
  `ae_list_fonts`; never pick a substitute yourself. `null` means this After
  Effects version cannot list them.
- `unusedItems`: footage, solids and empty folders. `inExpressions` means an
  expression still reads that name, so it is not really unused. This tool deletes
  nothing: the user can use File > Dependencies > Remove Unused Footage.
- `duplicateLayerNames`: harmless until an expression looks the name up
  (`inExpressions`), because After Effects then takes the top layer.
- `namesInExpressions`: layer, comp and footage names written in expressions, so
  a rename would break them. `found: false` means nothing has that name;
  `sameName` that several do. Names built from variables are not seen.
- `topLevelComps` are used in no other comp. These are usually the finished
  videos: never call them unused, only mention `empty` ones.

Tell the user the broken things first, in plain words, and ask before fixing
any. With `complete: false`, say what was not checked (`notes`).

## Take a checkpoint before risky work

`ae_checkpoint` copies the saved project file into a `Checkpoints` folder beside
it. Offer one before work that one Ctrl+Z will not undo: several plans in a row,
large deletions, a restructured project.

- `action: "save"` (default) with a short `label` ("before retiming"). It
  refuses a project that was never saved or has unsaved changes: ask the user to
  press Ctrl+S, never save it yourself. `lastSaved: true` copies the last saved
  version without the changes; only when the user wants that.
- `action: "list"` shows the copies with date and label. The newest 10 are kept;
  older ones are removed only while nobody changed them.
- Going back is the user's step: File > Open Project on the copy, then
  File > Save As outside the `Checkpoints` folder.

## Export a video

`ae_export_video` renders a comp to an MP4 in the background through Adobe's own
renderer (aerender); After Effects stays usable while it runs.

- Needs: a saved project with no unsaved changes (the export reads the saved
  file; ask the user to press Ctrl+S, never save it yourself), a comp name
  without `'` or `"` that is unique in the project (the renderer finds comps by
  name only), and Windows with After Effects installed.
- `action: "start"` (default): optional `compId` (the active comp otherwise),
  `quality` `small|standard|high` (H.264 at 5/15/40 Mbps, default `standard`),
  `fromFrame`/`toFrame` (default the whole comp, never the work area), and
  `path` (a `.mp4` file name or an existing folder; default an `Exports` folder
  beside the `.aep`). A taken file name gets a number; nothing is overwritten.
  The reply names the folder — tell the user where the file will appear.
- Progress: `action: "status"` returns state, framesDone, percent and
  remainingSeconds. Do not poll in a loop: pass `waitSeconds` (1-50) to wait
  for the end in one call, and ask again only when the user asks or a turn
  needs the file.
- `action: "cancel"` stops the render. Status and cancel work while After
  Effects is busy or closed.
- One export runs at a time on the whole computer; a start during another
  render is refused. A finished export can carry warnings about missing fonts
  or footage, or about render settings that are not Best/Full.
