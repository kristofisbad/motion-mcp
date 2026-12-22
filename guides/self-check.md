# Self-check workflow

Use this after any plan that changes what the comp looks like. The goal is to
catch obvious mistakes, fix them, and stop — not to polish forever.

## 1. Read the warnings

Every applied plan returns structural warnings that start with `Check:`. They
judge each created or changed layer at the last of the plan's key frames where
the layer is on its time range:

- completely or mostly off-screen,
- invisible (opacity 0),
- empty text,
- motion over time, from sampled frames: a one-frame jump or size change
  (pop), direction-flip jitter, text readable for too short a time, and two
  text layers resting on top of each other.

Entrances that start off-screen or transparent are not flagged; only where a
layer ends up counts. Treat every `Check:` warning as a problem to fix or to
explain: an intended hard cut (hold keys), an expression-driven wiggle or a
deliberate shadow copy may be explained instead of fixed.

## 2. Look at the result

`ae_apply_plan` takes an optional `proofFrame`: it renders that frame before
and after the plan and reports whether the pixels changed, with a
before | after | difference image. Use it for subtle edits (effects, colours,
blend changes) that structural warnings cannot see; it is not needed for every
plan.

Call `ae_render_frame` with `fromLastPlan: true` (the plan's key frames) or with
the frames that matter, such as the end of each animation. Look for:

- **Off-screen or cut off:** text or shapes past the comp edge.
- **Overlap:** a layer covering text or another important element, or words
  and items crowding into each other.
- **Contrast:** text or shapes that disappear into what is behind them (white
  on white, dark on dark).
- **Invisible layers:** something the user asked for that cannot be seen.
- **Timing:** things appearing in the wrong order or too early/late compared to
  the request.
- **Request mismatch:** wrong color, size, text or position.

To judge the motion itself, render one `sheet` over the animated range, for
example `sheet: {"fromFrame": 0, "toFrame": 59, "count": 9}`: evenly spaced
frames come back as one labelled contact sheet, so order, spacing and
one-frame pops are visible at a glance. Use single frames only when you need
detail the sheet is too small to show.

`ae_render_frame` also takes `compIds` (the same frames for several comps) and
`timeoutMs`; an `incomplete` result lists what finished. A busy AE answers
`AE_BUSY`: wait a few seconds and retry (`ae_status` shows what runs). To try a
value without changing the project, pass `overrides` (for example
`[{"layer": 431, "property": ["ADBE Transform Group", "ADBE Opacity"], "value": 40}]`;
effect parameters use `["ADBE Effect Parade", "1", "<param matchName>"]`): it
renders a temporary copy and returns the comp's revision afterwards.

Warnings cover geometry, opacity and sampled motion over time; contrast and
subtle timing still need your eyes on the render.

When the request built or restyled a whole scene (not a single tweak), also
look at it as a viewer, from frames across the whole animation:

- **Message:** does the motion show what the scene is about (the feature, the
  result), or only decorate it?
- **Attention:** one clear focal point at a time; nothing competes with the
  key change.
- **Rhythm:** not everything enters at once and then waits; holds are long
  enough to read.
- **Motion:** no unintended linear moves, floaty drift or cheap bounces. Easing
  does not show in still frames: check the main moves with `ae_motion_graph`.
- **Sameness:** if every shot is the same layout with new text, change the
  layout or the main move, not the easing or effect presets.

Slow, quiet, minimal or hard cuts are not problems by themselves. Report what
you saw; fix only what clearly breaks the request.

## 3. Fix, at most twice

- Write one corrective plan per pass that fixes every problem you found. Fix
  only layers this request created or changed unless the user asked otherwise.
- Render again after each pass.
- **Stop after 2 correction passes**, even if something still looks wrong.

## 4. Stop and report

Stop and tell the user when:

- the result looks right — say what you checked;
- a good scene needed no changes — say so and change nothing;
- 2 passes did not fix it, or the fix needs something plans cannot do
  (expressions when disabled, third-party effects) — say what remains and why.

Each plan is one undo step: tell the user how many Ctrl+Z presses revert the
whole request (the original plan plus each correction).
