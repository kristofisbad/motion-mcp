# Effect recipes

Read this when you add, change or animate an effect or a layer style.

Built-in AE effects work both inside `ae_build_scene` (`element.effects[]`) and in
`ae_apply_plan` (`addEffect`, `setEffectParams`, `setEffectKeys`). Check exact
parameter names and ranges with `ae_describe_effect` when in doubt.

## When to use each

- **Soft glow** (`ADBE Glo2`) — subtle bloom or neon highlight on text, accents
  or logos.
- **Drop shadow** (`ADBE Drop Shadow`) — separate foreground text or cards from
  busy or similar-tone backgrounds.
- **Gradient background** (`ADBE Ramp` / `ADBE 4ColorGradient`) — two-tone
  linear/radial backdrops (`ADBE Ramp`) or four-corner ambient backdrops
  (`ADBE 4ColorGradient`) on a `solid` layer. Use these instead of shape
  gradients, whose colours are not reliably scriptable.
- **Displacement map** (`ADBE Displacement Map`) — organic wave, heat shimmer
  or glitch warp driven by another layer's channels; hide the map layer with
  `setLayerEnabled` (`enabled: false`).
- **Colorama colour cycle** (`APC Colorama`) — remap a whole comp's luminance
  or cycle colours across everything underneath via an adjustment layer
  (`createAdjustment`). Pick a built-in `Use Preset Palette`, or set your own
  colours with `addEffect` `outputCycle`, and key `Phase Shift`.
- **Motion blur look** (`ADBE Motion Blur`) — deterministic directional speed
  streak during fast slides (or `CC Force Motion Blur` / `ADBE OFMotionBlur`
  when motion is already keyed).
- **Light sweep** (`CC Light Sweep`) — specular sheen sweeping across a logo,
  card or headline.
- **Linear Wipe on text** (`ADBE Linear Wipe`) — directional reveal; **for
  comp-sized text layers, `Transition Completion` (0–100%) maps to comp x**.
- **Gradient Wipe** (`ADBE Gradient Wipe`) — soft reveal driven by a gradient
  layer. Its values are 0–1 (not 0–100), and it ignores the effects on its
  gradient layer: precompose a filtered copy of that layer instead.

## Add and edit effects in a plan

- Add an effect: `{"op": "addEffect", "layer": {"ref": "card"}, "effect":
"ADBE Glo2", "effectRef": "glow", "params": {"Glow Radius": 40, "Glow Colors":
"A & B Colors", "Color A": "#FF8800"}}`. Name parameters by matchName or exact
  name; values use the native units and ranges from `ae_describe_effect`
  (numbers, `true`/`false` checkboxes, dropdown item names or 1-based indexes,
  `"#RRGGBB"`, `[x, y]` layer-space points (comp-space on shape and text
  layers), `{"id"}`/`{"ref"}`/`null` for layer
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

## Soft glow (`ADBE Glo2`)

```json
{
  "id": "title",
  "type": "text",
  "text": "NEON",
  "size": 120,
  "effects": [
    {
      "effect": "ADBE Glo2",
      "params": {
        "Glow Threshold": 180,
        "Glow Radius": 28,
        "Glow Colors": "Original Colors",
        "Composite Original": "Behind"
      },
      "keys": {
        "Glow Intensity": [
          { "frame": 0, "value": 0, "ease": "linear" },
          { "frame": 15, "value": 1.2, "ease": "easeOut" }
        ]
      }
    }
  ]
}
```

## Drop shadow (`ADBE Drop Shadow`)

`Opacity` uses AE's native `0..255` scale (not `0..100`).

```json
{
  "id": "card",
  "type": "shape",
  "shape": "rect",
  "size": [480, 260],
  "effects": [
    {
      "effect": "ADBE Drop Shadow",
      "params": {
        "Shadow Color": "#000000",
        "Opacity": 140,
        "Direction": 135,
        "Distance": 14,
        "Softness": 24
      }
    }
  ]
}
```

## Gradient background (`ADBE Ramp` / `ADBE 4ColorGradient`)

Ramp points on a shape or text layer are comp-space coordinates, not
layer-space. Two-stop ramp on a full-comp `solid`:

```json
{
  "id": "bg",
  "type": "solid",
  "effects": [
    {
      "effect": "ADBE Ramp",
      "params": {
        "Start of Ramp": [960, 0],
        "Start Color": "#0E0F14",
        "End of Ramp": [960, 1080],
        "End Color": "#1B2848",
        "Ramp Shape": "Linear Ramp",
        "Ramp Scatter": 16
      }
    }
  ]
}
```

Four-corner ambient gradient on a full-comp `solid`:

```json
{
  "id": "bg4",
  "type": "solid",
  "effects": [
    {
      "effect": "ADBE 4ColorGradient",
      "params": {
        "Point 1": [0, 0],
        "Color 1": "#0E0F14",
        "Point 2": [1920, 0],
        "Color 2": "#1B2848",
        "Point 3": [0, 1080],
        "Color 3": "#2A173B",
        "Point 4": [1920, 1080],
        "ADBE 4ColorGradient-0008": "#0E0F14",
        "Blend": 120
      }
    }
  ]
}
```

## Displacement map with hidden map layer (`ADBE Displacement Map`)

In `SceneSpec`, a layer-type parameter names another element by its `id`:

```json
{
  "id": "title",
  "type": "text",
  "text": "WAVE",
  "size": 140,
  "effects": [
    {
      "effect": "ADBE Displacement Map",
      "params": {
        "Displacement Map Layer": "map",
        "Use For Horizontal Displacement": "Luminance",
        "Max Horizontal Displacement": 24,
        "Use For Vertical Displacement": "Luminance",
        "Max Vertical Displacement": 12,
        "Displacement Map Behavior": "Stretch Map to Fit"
      }
    }
  ]
}
```

Hide the map layer in the follow-up `EditPlan` (or build both in `ae_apply_plan`):

```json
{
  "op": "setLayerEnabled",
  "layer": { "id": 101 },
  "enabled": false
}
```

## Colorama colour cycle on an adjustment layer (`APC Colorama`)

```json
{
  "schemaVersion": 1,
  "target": { "compId": 12, "expectRevision": "r1-..." },
  "intent": "Add Colorama colour cycle on adjustment layer",
  "assumptions": [],
  "operations": [
    { "op": "createAdjustment", "ref": "grade", "name": "Colorama Grade" },
    {
      "op": "addEffect",
      "layer": { "ref": "grade" },
      "effect": "APC Colorama",
      "effectRef": "cycle",
      "params": {
        "Get Phase From": "Intensity",
        "Use Preset Palette": "Hue Cycle",
        "Blend With Original": 25
      }
    },
    {
      "op": "setEffectKeys",
      "layer": { "ref": "grade" },
      "effect": { "ref": "cycle" },
      "param": "Phase Shift",
      "keys": [
        { "frame": 0, "value": 0, "ease": "linear" },
        { "frame": 60, "value": 360, "ease": "linear" }
      ]
    }
  ]
}
```

### Colorama with your own colours (`outputCycle`)

`addEffect` for `APC Colorama` takes `outputCycle`: 2-64 stops sorted by `pos`
(0-1), each `{pos, color, alpha?}`. The cycle cannot be set by a parameter, so
the server bakes it into a copy of AE's own preset (a whole effect stack, so
`applyPreset` refuses that file; only this route keeps just the Colorama); the
effect arrives with
default-like values plus your `params`. It cannot be read back (inspect shows
no cycle): render a frame to check, and to change the cycle remove the effect
and add it again.

- Position 0 and 1 are the same point of the cycle, so pure white takes the
  first colour: end the ramp at 95 % or repeat the last stop.
- A negative `Phase Shift` turns flat black into the last colour.
- `Cycle Repetitions` must be a whole number.
- Turn `Modify Alpha` off for feathered masks.

```json
{
  "op": "addEffect",
  "layer": { "ref": "grade" },
  "effect": "APC Colorama",
  "effectRef": "cycle",
  "params": { "Get Phase From": "Intensity", "Phase Shift": 0 },
  "outputCycle": [
    { "pos": 0, "color": "#FF3B30" },
    { "pos": 0.5, "color": "#FFFFFF" },
    { "pos": 1, "color": "#0A84FF" }
  ]
}
```

## Motion blur look (`ADBE Motion Blur`)

```json
{
  "id": "banner",
  "type": "shape",
  "shape": "rect",
  "size": [600, 120],
  "effects": [
    {
      "effect": "ADBE Motion Blur",
      "params": { "Direction": 90 },
      "keys": {
        "Blur Length": [
          { "frame": 0, "value": 40, "ease": "easeOut" },
          { "frame": 12, "value": 0, "ease": "linear" }
        ]
      }
    }
  ]
}
```

## Light sweep (`CC Light Sweep`)

```json
{
  "id": "badge",
  "type": "shape",
  "shape": "rect",
  "size": [400, 140],
  "effects": [
    {
      "effect": "CC Light Sweep",
      "params": {
        "Direction": -30,
        "Shape": "Smooth",
        "Width": 90,
        "Sweep Intensity": 60,
        "Edge Intensity": 25,
        "Light Color": "#FFFFFF"
      },
      "keys": {
        "Center": [
          { "frame": 0, "value": [360, 540], "ease": "easeIn" },
          { "frame": 24, "value": [1560, 540], "ease": "easeOut" }
        ]
      }
    }
  ]
}
```

## Layer styles (`setLayerStyle` in `ae_apply_plan`)

Layer styles (Layer > Layer Styles) live under `"ADBE Layer Styles"` on the
layer and are added by fixed menu command, not by effect params. Nine styles
are supported: `stroke`, `colorOverlay`, `dropShadow`, `innerShadow`,
`outerGlow`, `innerGlow`, `bevelEmboss`, `satin`, `gradientOverlay`. Each takes
only its own fields plus `enabled`, and each style has its own native ranges:
`size` 0–250, `opacity`/`spread`/`noise`/`choke`/`highlightOpacity`/
`shadowOpacity` 0–100, `angle` -360–360, `distance` 0–30000 for the shadows
but 1–250 for `satin`, `depth` 1–1000, `softness` 0–16, `scale` 10–150,
`reverse` boolean, `color` `#RRGGBB`. `gradientOverlay` colour stops (`colors`)
refuse `UNSUPPORTED` — gradient stops are not scriptable; use an `ADBE Ramp`
effect instead. Disable a style with `{"enabled": false}` (it is never
deleted).

Neon glow on a headline (outer glow, warm):

```json
{
  "op": "setLayerStyle",
  "layer": { "id": 101 },
  "style": "outerGlow",
  "color": "#FFAA00",
  "opacity": 70,
  "size": 24,
  "spread": 40,
  "noise": 15
}
```

Pressed-in card (inner shadow + bevel):

```json
[
  {
    "op": "setLayerStyle",
    "layer": { "id": 102 },
    "style": "innerShadow",
    "color": "#000000",
    "opacity": 55,
    "angle": -45,
    "distance": 8,
    "size": 6,
    "choke": 20
  },
  {
    "op": "setLayerStyle",
    "layer": { "id": 102 },
    "style": "bevelEmboss",
    "size": 9,
    "depth": 80,
    "softness": 8,
    "highlightOpacity": 60,
    "shadowOpacity": 45
  }
]
```

Soft inner light and a gradient sheen:

```json
[
  {
    "op": "setLayerStyle",
    "layer": { "id": 103 },
    "style": "innerGlow",
    "color": "#00FFFF",
    "opacity": 65,
    "size": 14,
    "choke": 10
  },
  {
    "op": "setLayerStyle",
    "layer": { "id": 103 },
    "style": "gradientOverlay",
    "opacity": 85,
    "angle": 15,
    "scale": 120,
    "reverse": true
  }
]
```
