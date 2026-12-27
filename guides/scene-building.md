# Scene building

Use `ae_build_scene` to make a whole new comp from one SceneSpec, for requests
like "make a 5-second intro" or "build an explainer slide". For edits to an
existing comp, use `ae_apply_plan` instead.

## Shape of a SceneSpec

```json
{
  "schemaVersion": 1,
  "comp": { "name": "Intro", "size": [1920, 1080], "frameRate": 30, "durationFrames": 150 },
  "style": "midnight",
  "elements": [
    { "id": "bg", "type": "solid" },
    {
      "id": "title",
      "type": "text",
      "text": "BUILD SOMETHING GREAT",
      "size": 140,
      "role": "display",
      "maxWidth": 1600,
      "layout": { "align": { "h": "center", "v": "center" } }
    }
  ],
  "animations": [
    {
      "target": "title",
      "property": "opacity",
      "curve": "out",
      "keys": [
        { "frame": 0, "value": 0 },
        { "frame": 12, "value": 100 }
      ]
    }
  ]
}
```

- **Order:** elements are listed bottom to top; put the background first.
- **Ids** start with a letter (letters, digits, `_`, `-`) and become the layer
  refs; `name` is what the user sees (default: the id). Give every layer a
  clear name.
- **Comp settings:** never choose them yourself. If the user has not given
  the resolution, frame rate and duration, ask for all three in one short
  question before building. Skip it only when the request states them or says
  to match an existing comp (use its inspected settings).

## Style and color

- `style`: `midnight` (dark, blue/pink accents), `daylight` (light), `bold`
  (black, yellow/red, condensed display font), `pastel`, `mono`. Default
  `midnight`.
- Colors are `#RRGGBB` or palette roles: `background`, `text`, `muted`,
  `accent`, `accent2`. Prefer roles so the scene stays consistent.
- Text uses `role: "display"` (headlines) or `"body"`; the style picks an
  installed font. Use `font` only with an exact PostScript name from
  `ae_list_fonts`.

## Elements

- `text`: `text`, `size` (px), `role`/`font`, `fill`, optional `maxWidth`.
- `shape`: `rect`/`ellipse` with `size`, `polygon` with `points` and `radius`,
  `path` with `geometry`; `fill`, optional `fillOpacity` (0 for outlines) and
  `stroke` `{ "color", "width" }` (rings, lines, outlined boxes).
- `solid`: full-comp by default (backgrounds); `fill` defaults to `background`.
- `image`: `file` = the absolute local path the user gave (PNG/JPEG, e.g.
  `C:\Users\Name\Desktop\logo.png` or `/Users/Name/Desktop/logo.png`), optional `size` fit box. Never invent a
  path; ask the user for it. An image cannot be a `parent`: use a group.
- `group` / `null`: an invisible parent; children set `parent` to its id.
  Opacity keys on a group are copied to each visible child (AE itself never
  fades children through a null), so do not also key opacity on those
  children; that is refused.
- Any element may carry `confidence` (`high`, `medium`, `low`) and `fallback`
  (`native`, `approximation`, `image`, `placeholder`) when recreating a
  reference image; see the recreation-workflow guide.
- `rig`: ready-made animated parts built from ordinary layers:
  - `bicycle`: a rider on a bicycle travelling across the comp (wheels turn,
    crank spins, legs pedal). Options: `scale`, `color`, `accent`, `travel`
    `[fromX, toX]` (default: from off the left edge to off the right edge).
    It exits the frame at the end by design.
  - `loader`: pulsing dots that loop seamlessly. Options: `dots` (3–8),
    `loopFrames`, `scale`, `color`, `accent`.
    A rig's id can be a `parent` or an animation `target` (it means the rig's
    group).

## Layout

- `layout.position` is the element's center in comp pixels (text: its visual
  middle), or `layout.align` `{ h: left|center|right, v: top|center|bottom }`
  places it inside the safe area (default 5% margins; `safeMargin` changes
  it). `offset` nudges either form. A rig, and an image without `size`, take
  `position` only.
- Text sizes are estimated at first. After building, the tool measures every
  text and shrinks any that exceeds its `maxWidth` or the safe width, and
  re-aligns static text (parented text too) to its intended spot. Set
  `maxWidth` for headlines.
- Children of a group are placed in comp pixels like everything else, but
  **position keys of a parented element are relative to its parent**.
- Text position keys, like `layout.position`, name the text's visual middle.

## Animation

- Each animation is a keyframe track: `target`, `property` (`anchorPoint`,
  `position`, `scale`, `rotation`, `opacity`) and `keys` at integer frames.
- Prefer `curve`: then keys are `{ "frame", "value" }` only and the curve
  shapes every segment between them. Give one name for all segments or a list
  with one name per segment:

  | Curve                                            | Motion                                       | Use for                                         |
  | ------------------------------------------------ | -------------------------------------------- | ----------------------------------------------- |
  | `outSoft`, `out`, `outStrong`, `outExpo`         | fast start, soft landing (gentle → dramatic) | entrances, things arriving                      |
  | `inSoft`, `in`, `inStrong`, `inExpo`             | slow start, fast finish                      | exits, things leaving                           |
  | `inOutSoft`, `inOut`, `inOutStrong`, `inOutExpo` | S-curve                                      | moves from A to B on screen, camera-like drifts |
  | `overshoot`                                      | passes the target by 10%, then settles       | pops and playful entrances (not opacity)        |
  | `linear`                                         | constant speed                               | spins, loops, scrolling, slow drifts            |

- Choose by the brief: clean UI or corporate → `out` and `inOut`; punchy
  intros and titles → `outStrong`/`outExpo`, with `overshoot` for things that pop rather than text; calm explainers →
  `outSoft` and `inOutSoft`. Keep one family per scene so it feels consistent,
  and follow the user's words ("snappier" → stronger curves and shorter moves,
  "smoother" → softer and longer).
- Without `curve`, keys carry plan eases (`linear`, `hold`, `ease`, `easeIn`,
  `easeOut`, `custom`). `easeOut` on a key eases _leaving_ it, so never put it
  on a landing key; a curve avoids that mistake.
- Before timing, decide what leads, what follows and what stays still. Give
  every move a reason (where it came from, what changed, what comes next);
  otherwise leave it out.
- Starting values at 30 fps, tuned by eye and overruled by the user or a
  reference: entrances 10–24 frames, exits 8–12, moves across the screen 20–30,
  2–4 frames between related items. Bigger or farther moves take a step longer.
  Let moves overlap slightly.
- Stagger shows order or rhythm. Items that change place and must be followed, or
  must read as one group, move together. A stagger finishes before the next beat.
- Text that must be read holds still for about 0.35 s per word plus 0.3 s, at
  least 1.2 s. The background or camera may drift slowly meanwhile.
- Cuts: either let the move land and wait about 5 frames, or cut in the middle of
  a move and have the next shot already moving the same way on its first frame.
- Fade from `opacity` 0 (a shorter `out` than the move), slide by animating
  `position` over 60–200 px, pop with `scale` from 0 using `overshoot`.

Example entrance (slide up and fade in):

```json
[
  {
    "target": "title",
    "property": "position",
    "curve": "outStrong",
    "keys": [
      { "frame": 0, "value": [960, 640] },
      { "frame": 16, "value": [960, 540] }
    ]
  },
  {
    "target": "title",
    "property": "opacity",
    "curve": "out",
    "keys": [
      { "frame": 0, "value": 0 },
      { "frame": 10, "value": 100 }
    ]
  }
]
```

## After building

The result maps element ids to layer ids, lists `fitted` texts, and says how
many Ctrl+Z revert the scene (comp, layers and animation, and an optional
text fit). Then follow the self-check guide: read the `Check:` warnings,
render the key frames (`ae_render_frame` with `fromLastPlan: true`), fix at
most twice with `ae_apply_plan`, and stop. A layer that is off-screen at the
last frame because it exits on purpose (for example the bicycle) is fine;
say so instead of fixing it.
