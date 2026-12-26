# Templates and motion basics

Read this when something should come in, leave, loop or be arranged. A template
gives tested timing in one operation, so use one before writing your own keys.
`ae_list_templates` shows every id; pass `id` for its parameters.
Without that tool no template is approved yet: write the keys yourself.

```json
{
  "operations": [
    { "op": "applyTemplate", "template": "grid", "layers": [{ "id": 12 }, { "id": 13 }] },
    { "op": "applyTemplate", "template": "stagger-in", "layers": [{ "id": 12 }, { "id": 13 }] },
    { "op": "applyTemplate", "template": "scale-out", "layers": [{ "id": 12 }, { "id": 13 }] }
  ]
}
```

Arrange first, then the entrance, then the exit; they can share one plan.
Create layers in an earlier plan: a template needs layers that already exist,
resting where they should end up.

## Which one

| The user wants                                     | Template                                                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Text, cards or UI to come in, nothing special said | `slide-in`                                                                                                         |
| One icon, badge or button to click into place      | `pop-in`                                                                                                           |
| An image, screen or panel to appear calmly         | `scale-in`                                                                                                         |
| A list, cards or icons, one after another          | `stagger-in`                                                                                                       |
| A logo opening or ending                           | `logo-reveal`                                                                                                      |
| Text being typed                                   | `typewriter`                                                                                                       |
| A name bar                                         | `lower-third`                                                                                                      |
| Something that keeps turning                       | `spin-loop`                                                                                                        |
| Layers to leave                                    | the exit that matches: `slide-in` with `slide-out`, the growing ones with `scale-out`, backgrounds with `fade-out` |
| Layers arranged                                    | `grid`, `row`, `column`, `circle`, `stack`                                                                         |

## Rules

- Give `layers` in the order the eye should read them; that is the order they move in.
- An entrance starts at the layer's first visible frame and an exit ends at its
  last one. `frame` moves the start of an entrance or the end of an exit. For a
  scene that builds up, prefer trimming the layers or `frame` over changing durations.
- Change a parameter only for a reason the user gave. "Faster" means a shorter
  `duration`, "softer" a longer one, "more" a larger `distance` or `overshoot`.
- One playful move at a time: a scene with several `pop-in` layers feels noisy.
  Use it on the one thing that matters and `slide-in` on the rest.
- Keep the same entrance for the same kind of thing through the whole video.
- Text must hold still long enough to read: about 0.35 s per word plus 0.3 s, at
  least 1.2 s, between its entrance and its exit.
- An exit is shorter than its entrance.
- Keep moves small and let them settle: in a 1080p comp about 17 px of travel (half
  for small text) over 0.5 s, a start size of 82–96%, an overshoot of 3%, and most
  of the time spent slowing down. Long travel in a short time looks rushed. Use the
  same values when you write keys yourself, unless the user wants a big move.
- A template never changes keys that are already there. If it refuses because a
  layer moves at that moment, pick another `frame` or ask before removing keys.
- Values in `frames` are comp frames; the defaults already fit the frame rate.
