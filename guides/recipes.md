# Recipes for product videos

Read this when you build glass, a card with depth, a button that fits its label,
a click, text that eases in or rises from a line, a camera push into a screen, a button that becomes the next scene, a cut
with movement, or a soft moving background.

Every recipe was rendered in After Effects 2026 in a 1920×1080, 60 fps comp. At
30 fps halve the frame counts, not the seconds. Adapt sizes, colours and names to
the scene; colours here are placeholders. Recipes with `setExpression` need
expressions enabled; without them use keys. An expression that names a layer
breaks when two layers share that name, so give each one its own.
`content("Group 1")` is the default group of a `createShape` rectangle; check
`vectors` in `ae_inspect_layers` on artwork you did not make.

## Glass pane

The background bends only near the edge, stays readable in the middle, and the
pane can move. Order from top to bottom: rim, tint, shadow, glass, background.

```json
{
  "operations": [
    { "op": "createAdjustment", "ref": "glass", "name": "Glass" },
    {
      "op": "createShape",
      "ref": "shadow",
      "name": "Glass shadow",
      "shape": "rect",
      "size": [760, 380],
      "roundness": 96,
      "fill": "#26324A",
      "position": [700, 450]
    },
    {
      "op": "createShape",
      "ref": "tint",
      "name": "Glass tint",
      "shape": "rect",
      "size": [760, 380],
      "roundness": 96,
      "fill": "#FFFFFF",
      "position": [700, 420]
    },
    {
      "op": "createShape",
      "ref": "rim",
      "name": "Glass rim",
      "shape": "rect",
      "size": [757, 377],
      "roundness": 94.5,
      "fill": "#FFFFFF",
      "position": [700, 420]
    },
    {
      "op": "createShape",
      "ref": "shape",
      "name": "Glass shape",
      "shape": "rect",
      "size": [760, 380],
      "roundness": 96,
      "fill": "#FFFFFF",
      "position": [700, 420]
    },
    {
      "op": "addEffect",
      "layer": { "ref": "glass" },
      "effect": "ADBE Gaussian Blur 2",
      "params": { "Blurriness": 6, "Repeat Edge Pixels": true }
    },
    {
      "op": "addEffect",
      "layer": { "ref": "glass" },
      "effect": "CC Glass",
      "params": {
        "Bump Map": { "ref": "shape" },
        "Property": "Alpha",
        "Softness": 70,
        "Height": 60,
        "Displacement": -200,
        "Light Intensity": 100,
        "Ambient": 100,
        "Diffuse": 0,
        "Specular": 0
      }
    },
    {
      "op": "addEffect",
      "layer": { "ref": "shadow" },
      "effect": "ADBE Gaussian Blur 2",
      "params": { "Blurriness": 80, "Repeat Edge Pixels": false }
    },
    { "op": "setProperty", "layer": { "ref": "shadow" }, "property": "opacity", "value": 26 },
    { "op": "setProperty", "layer": { "ref": "tint" }, "property": "opacity", "value": 16 },
    {
      "op": "setFill",
      "layer": { "ref": "rim" },
      "vector": [1, 2],
      "fill": { "opacity": 0 }
    },
    {
      "op": "setStroke",
      "layer": { "ref": "rim" },
      "group": [1],
      "index": 2,
      "stroke": { "color": "#FFFFFF", "width": 3 }
    },
    {
      "op": "addEffect",
      "layer": { "ref": "rim" },
      "effect": "ADBE Ramp",
      "params": {
        "Start of Ramp": [960, 230],
        "Start Color": "#FFFFFF",
        "End of Ramp": [960, 850],
        "End Color": "#3A3A3A"
      }
    },
    { "op": "setBlendMode", "layer": { "ref": "rim" }, "mode": "screen" },
    {
      "op": "setTrackMatte",
      "layer": { "ref": "glass" },
      "matte": { "ref": "shape" },
      "type": "alpha"
    },
    {
      "op": "setTrackMatte",
      "layer": { "ref": "shadow" },
      "matte": { "ref": "shape" },
      "type": "alphaInverted"
    },
    {
      "op": "setParent",
      "layer": { "ref": "shadow" },
      "parent": { "ref": "shape" },
      "keep": "world"
    },
    {
      "op": "setParent",
      "layer": { "ref": "tint" },
      "parent": { "ref": "shape" },
      "keep": "world"
    },
    {
      "op": "setParent",
      "layer": { "ref": "rim" },
      "parent": { "ref": "shape" },
      "keep": "world"
    }
  ]
}
```

- Animate only `Glass shape`; the bend, the cut-out and the other layers follow it.
- `Displacement` sets the strength of the bend, `Softness` its width. Raise
  `Blurriness` to 20–40 for frosted glass, and for text on top.
- Keep the shadow **above** the glass layer: below it, the glass bends its own
  shadow into a dark inner line. The inverted matte keeps it out of the pane.
- Glass needs something behind it. On a flat colour it is only a tint.
- The rim's ramp points are comp coordinates. For a pane that travels far, drive
  them as in "Gradient that stays on a moving card".

## Card with a real shadow

A tight contact shadow plus a wide faint one. When the card lifts, the tight one
fades and the wide one drops and softens. On `Card` add an `ADBE Slider Control`
named `Lift` (0 resting, 100 lifted) and key it. Under the card put two copies of
its rectangle, `Contact` above `Ambient`, both parented to it (`keep: "world"`),
in a dark version of the background's hue, never pure black. Each gets
`ADBE Box Blur2` with `Repeat Edge Pixels` false.

| `Lift` 0 to 100 | Lower by, px | `Blur Radius` | Opacity  |
| --------------- | ------------ | ------------- | -------- |
| `Contact`       | 2 to 12      | 4 to 20       | 24 to 0  |
| `Ambient`       | 8 to 46      | 18 to 64      | 16 to 11 |

```js
// position of Ambient; the same form for Contact
var l = thisComp.layer("Card").effect("Lift")("Slider") / 100;
add(value, [0, linear(l, 0, 1, 8, 46)]);
```

```js
// opacity of Ambient: parenting does not pass the card's opacity on
var c = thisComp.layer("Card"),
  l = c.effect("Lift")("Slider") / 100;
(linear(l, 0, 1, 16, 11) * c.transform.opacity) / 100;
```

`Blur Radius` takes `linear(thisComp.layer("Card").effect("Lift")("Slider"), 0, 100, 18, 64);`.
A card that never lifts needs only two `ADBE Drop Shadow` effects, the small one first.

## Gradient that stays on a moving card

Effect points on shape and text layers are comp coordinates, so a plain
`ADBE Ramp` stands still while the card slides through it. Drive both points:

```js
// Start of Ramp; for End of Ramp use r.top + r.height
var r = sourceRectAtTime(time, false);
toComp([r.left + r.width / 2, r.top]);
```

One quiet light sweep over a card: `CC Light Sweep` with `Width` 90,
`Sweep Intensity` 7 (18 already burns out a light card), `Edge Intensity` 0,
`Direction` -20, a slider `Sweep` keyed 0 to 100 over about 0.7 s, and on `Center`:

```js
var r = sourceRectAtTime(time, false),
  k = effect("Sweep")("Slider") / 100;
toComp([r.left - 500 + (r.width + 1000) * k, r.top + r.height / 2]);
```

On solids and precomps these points are layer coordinates: leave `toComp()` out.

## Button that fits its label

`Label` is centred text with `setTextKeys`; `Button` is a rectangle below it with
sliders `Padding X` and `Padding Y`. The box opens just before a longer word
arrives and closes just after a shorter one, so the text never pokes out. The
height comes from the font size: measured height would jump at every "g" or "y".

```js
// size of the rectangle (vector [1, 1])
var t = thisComp.layer("Label"),
  s = t.text.sourceText,
  glide = 0.3,
  f = thisComp.frameDuration;
function w(at) {
  return t.sourceRectAtTime(at, false).width;
}
var n = 0,
  width = w(time),
  k;
if (s.numKeys > 0) {
  n = s.nearestKey(time).index;
  if (s.key(n).time > time) n--;
}
if (n > 1) {
  k = s.key(n).time;
  if (w(k - f) > w(k)) width = ease(time, k, k + glide, w(k - f), w(k));
}
if (n < s.numKeys) {
  k = s.key(n + 1).time;
  if (w(k) > w(k - f)) width = ease(time, k - glide, k, width, w(k));
}
[
  width + 2 * effect("Padding X")("Slider"),
  s.style.fontSize * 0.72 + 2 * effect("Padding Y")("Slider")
];
```

```js
// position of the button
var t = thisComp.layer("Label"),
  r = t.sourceRectAtTime(time, false);
t.toComp([r.left + r.width / 2, -t.text.sourceText.style.fontSize * 0.36]);
```

```js
// rotation of the button, only when the label rotates
var t = thisComp.layer("Label"),
  a = t.toComp([0, 0]),
  b = t.toComp([100, 0]);
radiansToDegrees(Math.atan2(b[1] - a[1], b[0] - a[0]));
```

One line of text only. Leave more than `glide` seconds between two changes.

## One marker drives the click

Add a layer marker on `Cursor` at the contact frame, with the button's name as
its comment: `{"op": "addMarkers", "target": {"layer": {"ref": "cursor"}},
"markers": [{"frame": 44, "comment": "Buy"}]}`. Move the marker and the whole
click moves. On `scale` of the cursor (`dip` 14, `who` empty) and of the button
(`dip` 6, `who` its name):

```js
var who = "Buy",
  dip = 6,
  down = 0.067,
  up = 0.267;
var m = thisComp.layer("Cursor").marker,
  a = 0;
for (var i = 1; i <= m.numKeys; i++) {
  var k = m.key(i),
    d = time - k.time;
  if (who != "" && k.comment != who) continue;
  if (d > -down && d <= 0) a = Math.max(a, ease(d, -down, 0, 0, 1));
  if (d > 0 && d < up) a = Math.max(a, ease(d, 0, up, 1, 0));
}
mul(value, 1 - (a * dip) / 100);
```

A ring, if the click needs one: an ellipse with only a stroke, in a colour that
shows on the button.

```js
// position: where the cursor was at the last click
var c = thisComp.layer("Cursor"),
  m = c.marker,
  p = value;
for (var i = 1; i <= m.numKeys; i++)
  if (m.key(i).time <= time) p = c.toComp(c.anchorPoint, m.key(i).time);
p;
```

```js
// scale; for opacity start from s = 0, use easeOut(d, 0, 0.45, 35, 0) and return s
var m = thisComp.layer("Cursor").marker,
  s = 25;
for (var i = 1; i <= m.numKeys; i++) {
  var d = time - m.key(i).time;
  if (d >= 0) s = easeOut(d, 0, 0.45, 25, 100);
}
[s, s];
```

The cursor's anchor point belongs on its tip, the button's in its middle.

## Camera push that never shows the edge

For a full-frame screen: a 2D precomp, anchor point in its centre, `scale` keyed
freely. Add an `ADBE Point Control` named `Focus`, in the screen's own pixels,
with `hold` keys on what matters. On `position`:

```js
var w = 7,
  N = 24; // w: 5 is calm, 10 is quick
var f = effect("Focus")("Point"),
  s = [transform.scale[0] / 100, transform.scale[1] / 100];
var a = anchorPoint,
  C = [thisComp.width, thisComp.height],
  S = [width, height];
function place(p, k) {
  var lo = C[k] - (S[k] - a[k]) * s[k],
    hi = a[k] * s[k];
  if (lo > hi) return (lo + hi) / 2;
  return clamp(C[k] / 2 - (p[k] - a[k]) * s[k], lo, hi);
}
var sum = 0,
  x = 0,
  y = 0,
  dt = 8 / w / N;
for (var i = 0; i < N; i++) {
  var t = (i + 0.5) * dt,
    g = t * Math.exp(-w * t),
    p = f.valueAtTime(time - t);
  x += place(p, 0) * g;
  y += place(p, 1) * g;
  sum += g;
}
[x / sum, y / sum];
```

The move starts at the key, so place it a little before the click it shows. Above
100% scale a raster screen softens: build it at double size.

## Button that becomes the next scene

1. `Morph`: a rectangle at the button's place. Key its `size` and `roundness`
   with `setShapeGeometry` and its `position` over the same 0.6 s, two keys each.
2. `Body`: the same rectangle in the button's colour, below. Its `size` and
   `roundness` (`vector`) and its `position` read `Morph`, for example
   `thisComp.layer("Morph").content("Group 1").content("Rectangle Path 1").size;`.
3. The next scene as a precomp above `Body`, anchor point at its top centre,
   `setTrackMatte` alpha with `Morph` as the matte, and these two expressions:

```js
// scale: covers the shape in both directions
var s = thisComp.layer("Morph").content("Group 1").content("Rectangle Path 1").size;
var k = Math.max(s[0] / width, s[1] / height) * 100;
[k, k];
```

```js
// position: glued to the top edge of the shape
var m = thisComp.layer("Morph");
var s = m.content("Group 1").content("Rectangle Path 1").size;
m.toComp([m.anchorPoint[0], m.anchorPoint[1] - s[1] / 2]);
```

4. Parent the old label to `Morph` (`keep: "world"`) and fade it out in the first
   0.13 s. Fade the new scene in from about 30% of the move, over 0.2 s. Never
   show both readable at once.

## Text that eases in letter by letter

Range selectors move a soft edge over the text; they cannot give every letter its
own ease. An expression selector can. Add three `ADBE Slider Control` effects to
the text layer, in seconds: `Start` 0.1, `Stagger` 0.03, `Duration` 0.7. Then two
animators with this Amount, where 100 means fully displaced and 0 means settled:

```js
var start = effect("Start")("Slider"),
  stagger = effect("Stagger")("Slider"),
  length = effect("Duration")("Slider");
var t = clamp((time - start - (textIndex - 1) * stagger) / length, 0, 1);
100 * Math.pow(1 - t, 4);
```

- Movement: `{"op": "addTextAnimator", "layer": {"ref": "title"}, "properties":
{"position": [0, 70]}, "selector": {"basedOn": "charactersExcludingSpaces",
"expression": "..."}}`.
- Fade: the same with `{"opacity": 0}` and `length` multiplied by 0.6, so each
  letter is solid before it stops moving.
- For words use `basedOn` `words` and a `Stagger` near 0.08. The power sets the
  curve: 2 is calm, 4 starts fast and settles long. Distance about half the font
  size. To animate out, use `100 * Math.pow(t, 4)` with a later `Start`.

## Text rising from behind an invisible line

The text comes up out of nothing with a clean edge. Do not move the layer: its
mask would move along. A text animator moves the letters inside the mask instead.

1. The three sliders and the movement animator above, on `words` (or `lines`),
   without the fade, and with a distance larger than the line is high: about 1.3
   times the font size.
2. `{"op": "addMask", "layer": {"ref": "title"}, "ref": "line", "mask": {"shape":
{"rect": {"x": -400, "y": -100, "width": 800, "height": 140}}}}`; the size does
   not matter.
3. `{"op": "setExpression", "layer": {"ref": "title"}, "mask": {"ref": "line"},
"property": "path", "expression": "..."}` with this, which fits the mask to the
   settled text and follows a new wording, font or size:

```js
var t = effect("Start")("Slider") + effect("Duration")("Slider") + 60 * effect("Stagger")("Slider");
var r = sourceRectAtTime(t, false),
  pad = 12;
var L = r.left - pad,
  T = r.top - pad,
  R = r.left + r.width + pad,
  B = r.top + r.height + pad;
createPath(
  [
    [L, T],
    [R, T],
    [R, B],
    [L, B]
  ],
  [],
  [],
  true
);
```

One line of text per layer: lower lines would show through the space of the upper
ones. The 60 covers up to 60 words or letters.

## Cut with movement on both sides

The old shot speeds up, the cut falls at full speed, the new shot arrives moving
and settles. `Mirror Edges` fills the empty border. Here the cut is at frame 60:
all keys follow from it.

```json
{
  "operations": [
    { "op": "createAdjustment", "ref": "cut", "name": "Cut move" },
    {
      "op": "setTiming",
      "layer": { "ref": "cut" },
      "timing": { "inFrame": 46, "outFrame": 86 }
    },
    {
      "op": "addEffect",
      "layer": { "ref": "cut" },
      "effect": "ADBE Tile",
      "params": { "Output Width": 300, "Output Height": 100, "Mirror Edges": true }
    },
    {
      "op": "addEffect",
      "layer": { "ref": "cut" },
      "effect": "ADBE Geometry2",
      "effectRef": "move",
      "params": { "Use Composition’s Shutter Angle": false, "Shutter Angle": 180 }
    },
    {
      "op": "setEffectKeys",
      "layer": { "ref": "cut" },
      "effect": { "ref": "move" },
      "param": "Position",
      "keys": [
        {
          "frame": 46,
          "value": [960, 540],
          "ease": "custom",
          "incoming": [{ "speed": 0, "influence": 33 }],
          "outgoing": [{ "speed": 0, "influence": 60 }]
        },
        {
          "frame": 59,
          "value": [260, 540],
          "ease": "custom",
          "incoming": [{ "speed": 7200, "influence": 30 }],
          "outgoing": [{ "speed": 0, "influence": 33 }]
        },
        {
          "frame": 60,
          "value": [1660, 540],
          "ease": "custom",
          "incoming": [{ "speed": 0, "influence": 33 }],
          "outgoing": [{ "speed": 7200, "influence": 16 }]
        },
        {
          "frame": 85,
          "value": [960, 540],
          "ease": "custom",
          "incoming": [{ "speed": 0, "influence": 75 }],
          "outgoing": [{ "speed": 0, "influence": 33 }]
        }
      ]
    }
  ]
}
```

Both sides must travel the same way at the same speed, or the cut stutters. For a
vertical cut swap the axes and the output sizes. Mirrored text can flash by at the
border: shorten the distance when it does. Use it where the story moves on, not
on every cut.

## Line that stays connected to two cards

A `path` shape with a stroke and no fill, below the cards. Key a Trim Paths `end`
0 to 100 to draw it. On its `path`:

```js
var A = thisComp.layer("Card A"),
  B = thisComp.layer("Card B");
var a = A.sourceRectAtTime(time, false),
  b = B.sourceRectAtTime(time, false);
var p = fromComp(A.toComp([a.left + a.width, a.top + a.height / 2]));
var q = fromComp(B.toComp([b.left, b.top + b.height / 2]));
var bend = Math.max(60, Math.abs(q[0] - p[0]) * 0.5);
createPath(
  [
    [p[0], p[1]],
    [q[0], q[1]]
  ],
  [
    [0, 0],
    [-bend, 0]
  ],
  [
    [bend, 0],
    [0, 0]
  ],
  false
);
```

## Liquid neck between two circles

A dot pulls out of a button, the neck stretches and snaps, and the edges stay
sharp. Ellipses `Ball A` and `Ball B` animate normally; `Neck` is a closed `path`
shape in the same flat colour at position [0, 0]. Set the two radii; `reach` is
the gap in px at which it snaps. On the `path` of `Neck`:

```js
var A = thisComp.layer("Ball A"),
  B = thisComp.layer("Ball B");
var rA = 120,
  rB = 80,
  reach = 180,
  v = 0.5,
  h = 2.4;
function pt(L) {
  return fromComp(L.toComp(L.anchorPoint));
}
var a = pt(A),
  b = pt(B);
var r1 = (rA * A.transform.scale[0]) / 100,
  r2 = (rB * B.transform.scale[0]) / 100;
var dx = b[0] - a[0],
  dy = b[1] - a[1],
  d = Math.sqrt(dx * dx + dy * dy);
var gap = d - r1 - r2,
  zero = [0, 0],
  P = [a, a, a, a],
  I = [zero, zero, zero, zero],
  O = I;
if (d > Math.abs(r1 - r2) + 0.5 && gap < reach && r1 >= 1 && r2 >= 1) {
  var u1 = 0,
    u2 = 0,
    q = Math.PI / 2;
  if (gap < 0) {
    u1 = Math.acos((r1 * r1 + d * d - r2 * r2) / (2 * r1 * d));
    u2 = Math.acos((r2 * r2 + d * d - r1 * r1) / (2 * r2 * d));
  }
  var k = v * Math.sqrt(1 - Math.max(gap, 0) / reach);
  var base = Math.atan2(dy, dx),
    t = Math.acos((r1 - r2) / d);
  var s1 = u1 + (t - u1) * k,
    s2 = Math.PI - u2 - (Math.PI - u2 - t) * k;
  function vec(ang, r) {
    return [Math.cos(ang) * r, Math.sin(ang) * r];
  }
  function on(c, ang, r) {
    var o = vec(ang, r);
    return [c[0] + o[0], c[1] + o[1]];
  }
  P = [on(a, base + s1, r1), on(b, base + s2, r2), on(b, base - s2, r2), on(a, base - s1, r1)];
  var span = Math.sqrt(Math.pow(P[0][0] - P[1][0], 2) + Math.pow(P[0][1] - P[1][1], 2));
  var m =
    Math.min(k * h * (1 - (0.45 * Math.max(gap, 0)) / reach), span / (r1 + r2)) *
    Math.min(1, (2 * d) / (r1 + r2));
  O = [vec(base + s1 - q, r1 * m), zero, vec(base - s2 - q, r2 * m), zero];
  I = [zero, vec(base + s2 + q, r2 * m), zero, vec(base - s1 + q, r1 * m)];
}
createPath(P, I, O, true);
```

The curve is adapted from Paper.js (MIT, see `THIRD_PARTY_NOTICES.md`).

## Soft moving background

Three to five very large ellipses (1000–1300 px) in close, light colours on a
light solid, each drifting slowly with this on `position`:

```js
var speed = 1,
  reach = 260,
  s = index * 1.7;
value + [Math.sin(time * speed + s) * reach, Math.cos(time * speed * 0.8 + s * 2) * reach * 0.7];
```

Above them one `createAdjustment` with `ADBE Box Blur2` (`Blur Radius` 130,
`Repeat Edge Pixels` true) and then `ADBE Noise2` (`Amount of Noise` 3,
`Noise Type` false). The noise hides the bands an 8-bit project shows in wide
gradients.

## Loading card that turns into a picture

A light placeholder card, the picture above it and a white blurred ellipse
(`ADBE Box Blur2`, `Blur Radius` 60, `Repeat Edge Pixels` false, opacity about 60) above both. One rounded rectangle is the alpha matte of
the picture and of the ellipse. The picture has `ADBE Linear Wipe`
(`Wipe Angle` 180, `Feather` 260) with `Transition Completion` 100 to 0; the
ellipse travels up through the card over the same second, so the light seems to
paint the picture.

## Picture that appears by depth

Matte the picture with a greyscale map (`setTrackMatte` alpha) that has
`ADBE Extract`. A depth map of the picture makes it build up from front to back;
a radial `ADBE Ramp`, white in the middle, opens it from the centre. Key
`Black Point` 255 to 0. Key `Black Softness` 0, then 60 for the soft edge, then 0
at the end, or the first and last frames are half-visible.
