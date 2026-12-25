# Text

Read this when you style text beyond font, size and colour, animate characters,
words or lines, or swap a font.

Creating centered text is in `using-motion-mcp`; turning text into shapes is in
`shapes-and-masks`.

## Style

- Text tracking & justification: pass
  `tracking` and `justify` (`left`|`center`|`right`) in `createText.style` or
  `setTextStyle.style`. Text detail beyond that: `leading` (0 = auto),
  `allCaps` or `smallCaps` (one caps state: setting one true replaces the
  other), `baselineShift`, and a text stroke via `strokeColor`
  (#RRGGBB), `strokeWidth` (0–1000), `strokeOverFill` (`applyStroke` turns on
  automatically when you set any stroke field). Give `createText` a `box:
{width, height}` to make paragraph (box) text instead of a point.

## Animators

- Typewriter effect: one animator on the text layer hides characters and a keyed
  selector offset reveals them over time. Example plan:
  `{"op": "createText", "ref": "title", "text": "HELLO WORLD", "style": {"font":
"<from ae_list_fonts>", "size": 120, "fill": "#FFFFFF"}, "position": [960, 540]}`,
  then `{"op": "addTextAnimator", "layer": {"ref": "title"}, "ref": "type",
"name": "Typewriter", "properties": {"opacity": 0}, "selector": {"basedOn":
"characters", "shape": "square", "start": 0, "end": 100, "offset": [{"frame": 0,
"value": 0, "ease": "linear"}, {"frame": 24, "value": 100, "ease": "linear"}]}}`.
  The selected characters are the hidden ones, so the offset runs 0 to 100;
  100 to 0 erases the text from its end.
  `basedOn` is `characters`, `charactersExcludingSpaces`, `words` or `lines`;
  `shape` is `square`, `rampUp`, `rampDown`, `triangle`, `round` or `smooth`;
  `start`/`end`/`offset` are percents (-10000..10000) or ascending
  `{frame, value, ease?}` keys (they are always written on the selector's
  percent range, so writing one sets the range units to percentage). Animate the text itself with `setTextKeys`
  (`keys: [{"frame": 0, "text": "HELLO"}, {"frame": 30, "text": "HELLO WORLD"}]`
  writes hold keys on Source Text).
- Word reveal: words fade and rise in one after another, overlapping softly:
  `{"op": "addTextAnimator", "layer": {"ref": "title"}, "ref": "reveal",
"properties": {"opacity": 0, "position": [0, 40]}, "selector": {"basedOn":
"words", "shape": "rampUp", "start": 0, "end": 100, "offset": [{"frame": 0,
"value": -100, "ease": "linear"}, {"frame": 40, "value": 100, "ease":
"linear"}]}}`. With `square` and an offset from 0 to 100 the words appear one by
  one without overlap. A `fillColor` property next to `opacity` lets them arrive
  in another colour.
- An ease of its own for every letter or word: `"selector": {"basedOn": "words",
"expression": "..."}` replaces the range fields. The expression returns the
  Amount per unit (100 = the animator's properties fully applied, 0 = none) and
  can use `textIndex` (from 1), `textTotal` and `selectorValue`. Needs expressions
  enabled. The guide `recipes` has the letter-by-letter and rising-line builds.
- Restyle single characters without touching the rest with
  `{"op": "setTextRangeStyle", "layer": {"ref": "box"}, "start": 0, "length": 4,
"style": {"fill": "#FF5A36", "smallCaps": true}}` (`start` is 0-based; font,
  justify and leading cannot change inside a range). Edit or remove an existing
  animator with `setTextAnimatorSelector {layer, animator: {"ref": "reveal"},
"patch": {"shape": "triangle", "end": 80}}` or `removeTextAnimator {layer,
animator: {"ref": "reveal"}}`; `ae_inspect_layers` lists a text layer's
  `textAnimators` (name, properties, selectors) so you can address existing ones
  by `{index}` on `{id}` layers. Ask `ae_capabilities {ops: ["addTextAnimator"]}`
  for the full signature and bounds.

## Font swap

- `fitFont {layers, font, keep?: "width"|"size", respace?: bool, frame?: int}`
  swaps the PostScript font on one or more text layers (including all Source
  Text keys), scales size to match the old ink width at `frame` (default 0)
  when `keep: "width"` (default), and compensates Position (static or every
  key) to keep the visual centre. Set `respace: true` (≥2 layers, left to
  right) to preserve horizontal ink-box gaps across separate letter-group
  layers. Refuses multi-style text documents and keyed/expression Scale or
  Rotation.

```json
{
  "op": "fitFont",
  "layers": [{ "id": 10 }, { "id": 11 }],
  "font": "Inter-Bold",
  "keep": "width",
  "respace": true
}
```
