# Expression recipes: spring, hop, squash, follow-through

Only when `setExpression` is offered (the user enabled expressions). For a plain
entrance or move, keys with an ease or the scene curve `overshoot` are simpler
and stay editable by hand. Use these when keys cannot do it well: a spring that
settles naturally, a ball that obeys gravity, a part that lags behind its parent.

Paste a recipe as it is and change only the numbers at its top. After
applying, check the curve with `ae_motion_graph` (expressions are included).

## Spring between keys

Every key is a new **target**; the value springs to it from the key's time. Key
the times where a move **starts**, with `"ease": "hold"` (what lies between the
keys is ignored). Works on position, scale, rotation, opacity, sliders and other
number values. Leave time after the last key: the spring still moves there.

| Feel                            | `w` | `z`  | Passes the target by | Settled after |
| ------------------------------- | --- | ---- | -------------------- | ------------- |
| Glide (camera, large panels)    | 8   | 1    | 0%                   | 0.83 s        |
| Morph (default)                 | 14  | 0.82 | 1.1%                 | 0.43 s        |
| Impact (pops, playful landings) | 18  | 0.65 | 6.8%                 | 0.36 s        |
| Leading edge (snappy)           | 22  | 0.9  | 0.2%                 | 0.23 s        |
| Trailing edge (follows late)    | 10  | 0.95 | 0%                   | 0.59 s        |

```js
var w = 14,
  z = 0.82;
function spring(t) {
  if (t <= 0) return 0;
  if (z >= 1) return 1 - Math.exp(-w * t) * (1 + w * t);
  var d = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(d * t) + ((z * w) / d) * Math.sin(d * t));
}
var v = value;
if (numKeys > 1) {
  v = key(1).value;
  for (var i = 2; i <= numKeys; i++)
    v = add(v, mul(sub(key(i).value, key(i - 1).value), spring(time - key(i).time)));
}
v;
```

A shape that stretches as it travels: put two Slider Controls on it for its two
edges, key both at the same times, spring the front edge with the leading preset
and the back edge with the trailing one, and drive size and position from them.

## Hops between contact points

On `position`. Every key is a **contact**: the layer leaves one key and lands on
the next exactly at its time. `g` is gravity in px/s²: 3000 floaty, 4000 lively,
6000 heavy (for a 1080p comp). A hop of `T` seconds between equal heights rises
`g * T * T / 8` px: 125 px for 0.5 s at 4000. Keep one `g` for the whole video.
A layer marker with the comment `slide` on a key makes the part after it slide.

```js
var g = 4000;
function slides(t) {
  var m = thisLayer.marker;
  for (var j = 1; j <= m.numKeys; j++)
    if (Math.abs(m.key(j).time - t) < thisComp.frameDuration / 2 && m.key(j).comment == "slide")
      return true;
  return false;
}
var v = value;
if (numKeys > 1 && time > key(1).time && time < key(numKeys).time) {
  var i = 1;
  while (key(i + 1).time <= time) i++;
  var a = key(i),
    b = key(i + 1),
    T = b.time - a.time,
    t = time - a.time;
  if (slides(a.time)) v = ease(time, a.time, b.time, a.value, b.value);
  else {
    var up = (b.value[1] - a.value[1] - 0.5 * g * T * T) / T;
    v = add(a.value, mul(sub(b.value, a.value), t / T));
    v[1] = a.value[1] + up * t + 0.5 * g * t * t;
  }
}
v;
```

## Squash on contact, stretch in flight

On `scale`, together with the hops: it reads the position keys as contacts and
keeps the area constant. Put the anchor point on the contact edge first (bottom
centre for a ball), or the squash lifts it off the ground.

```js
var squash = 0.25,
  stretch = 0.15,
  topSpeed = 2500;
var pos = transform.position,
  since = 1e9;
for (var i = pos.numKeys; i >= 1; i--)
  if (pos.key(i).time <= time) {
    since = time - pos.key(i).time;
    break;
  }
var e = squash * Math.exp(-since * 30) * Math.cos(since * 35);
var vel = pos.velocity,
  speed = length(vel);
e -=
  ((1 - Math.exp(-since * 25)) * stretch * Math.min(speed / topSpeed, 1) * Math.abs(vel[1])) /
  Math.max(speed, 1);
var out = value;
out[0] = value[0] * (1 + e);
out[1] = value[1] / (1 + e);
out;
```

## Follow-through

On `rotation` of a child (an ear, a tag, a coat tail): it lags behind its
parent's swing and settles a moment later.

```js
var delay = 0.06,
  amount = 0.8;
var p = thisLayer.parent.transform.rotation;
value + amount * (p.valueAtTime(time - delay) - p.value);
```
