# Motion basics and the user's templates

Read this when something should come in, leave, loop or be arranged, or when the
user wants to save an animation or use a saved one.

## Motion basics

- Keep moves small and let them settle: in a 1080p comp about 17 px of travel (half
  for small text) over 0.5 s, a start size of 82–96%, an overshoot of 3%, and most
  of the time spent slowing down. Long travel in a short time looks rushed. Go
  bigger only when the user wants a big move.
- An arriving layer starts fast and slows down for long: `custom` ease, outgoing
  influence 0.1 on the first key, incoming 90–100 on the last, speed 0 on both.
  Fade it in over the first 0.13 s with `ease`.
- A leaving layer does the reverse, takes less time than its entrance and fades
  over its last 0.13 s.
- Move layers in the order the eye should read them, about 0.07 s apart.
- One playful move at a time: overshoot only on the one thing that matters.
- Keep the same entrance for the same kind of thing through the whole video.
- Text must hold still long enough to read: about 0.35 s per word plus 0.3 s, at
  least 1.2 s, between its entrance and its exit.

## The user's templates

A template is an animation the user made once and saved: exact keys, easing,
overshoot and delays. `ae_list_templates` lists the approved ones; without that
tool there are none, so write the keys yourself. When a saved template fits the
request, use it instead of writing keys.

```json
{ "op": "applyTemplate", "template": "card-opening", "layers": [{ "id": 12 }, { "id": 13 }] }
```

- The layers must already exist and rest where they should end up. Give them in
  the order they should move.
- An entrance starts at the layer's first visible frame and an exit ends at its last
  one. `frame` moves the start of an entrance or the end of an exit.
- `params`: `speed` 50 is half as fast, `amount` 50 moves half as far, `stagger` is
  the delay between layers in frames. Change one only when the user asks for it.
- A template never changes keys that are already there. If it refuses because a
  layer moves at that moment, pick another `frame` or ask before removing keys.

## Save an animation

Only when the user asks. Use the layers they selected (`ae_inspect_layers` reads
the selection) and call `ae_save_template` with a name in their words. The first
layer gives the movement, the others only the delay between them. It keeps
Position, Scale, Rotation and Opacity; tell the user about every warning. Then say
that they have to preview and approve it in the panel under "⋯" › Templates before
it can be used.
