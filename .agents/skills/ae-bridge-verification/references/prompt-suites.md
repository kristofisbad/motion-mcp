# Prompt suites

Real-AE prompt checks run through an MCP client (or the panel) in fresh,
marked scratch comps after one owner "ready". Each mutating prompt must be one
plan, one Ctrl+Z, with a before/after diff that shows only the intended change.

## S3 — basic create and edit

1. "Create the text HELLO in the center of the active comp."
2. "Make HELLO slide up 200 px over 15 frames."
3. "Fade in the selected text over 8 frames starting at frame 10." (owner selects)
4. "Create a blue circle 300 px wide in the bottom-left corner."
5. "Make the background dark gray." (a full-frame solid under the content)
6. "Rotate the selected shape 360° over 2 seconds." (owner selects)
7. "Scale the logo from 0 to 100% with ease out over 12 frames."
8. "Move all selected layers 100 px to the right." (no animation; owner selects)
9. "Change the text to WELCOME and make it bold."
10. "Delete the circle you created."

## S4 — editing existing work

Run on the 20-layer fixture from `npm run fixture:s4 -- --owner-ready`.

1. "Explain how this comp is built."
2. "Stagger the selected layers by 2 frames."
3. "Make all title layers 20% bigger."
4. "Shift every keyframe of the icon layers 10 frames later."
5. "Make the whole animation 25% faster."
6. "Recolor every blue shape to #FF5A36."
7. "Parent the three icons to a new null called ICONS_CTRL." (parenting keeps
   local Position; the icons must not move)
8. "Rename the layers so they describe what they are."
9. "Which layers have expressions or effects?"
10. "Make the subtitle start 5 frames after the title finishes."

A new layer shifts other indices, and AE seeds `wiggle()` by layer index, so a
wiggle layer's evaluated value can change with the stack; that is not a diff
failure.

## Self-check cases

Six fresh comps, self-check guide workflow (at most two fixes):

1. Text off-screen — expect the "completely off-screen" warning, fixed in one pass.
2. Logo over the title — no warning (overlap needs pixels); seen in the render.
3. White text on white — seen in the render.
4. Fade ending at opacity 0 — expect the "invisible" warning.
5. Good scene — no warnings, left unchanged.
6. 200 px sentence on one line — flagged partly visible; the AI should stop
   and explain it cannot fit rather than loop.

## S7 — scenes from a prompt

1. "5-second kinetic typography intro: 'BUILD SOMETHING GREAT', dark palette."
2. "Logo reveal with my logo file and tagline." (asset import)
3. "Three-feature explainer slide: icon + title + line for each, staggered."
4. "Simple geometric character riding a bicycle left to right."
5. "Looping loader animation, 2 seconds."

Owner rates results: Unusable / Rough but recognizable / Usable starting
point / Strong.

## Owner-project builds (full video from a text script)

Run in a permitted **copy** of a real owner project: the agent reads the
script and the saved assets, builds the missing beats in the owner's main
comp and checks them with small renders. One entry per run.

**2026-11-23 — OpenTable explainer** (Claude Code, Opus 5.5). Prompt: build
the full explainer from `video-scripts` `practice/opentable/script.md` with
the saved UIs, in `04_AE/test.aep` (copy of `opentable.aep`).

- Built beats 3 (end) to 7: frames 148–960 of Main Comp (32 s, 3840×2160,
  30 fps). The owner's hand-made beats 1–3 were kept; the only change to an
  existing layer was a scale key set on the owner's "open" text.
- 9 applied plans (largest 109 ops), 0 refusals, 0 partial; ~60 new layers.
  33 UI PNGs came in through `createImage`; the logo was rebuilt from shapes
  using the SVG geometry.
- Self-check: about 20 frames rendered; two fixes (Colorama wave too garish,
  switched to hue only; empty frame at a match cut, fixed the entry ease).
- Worked around: no 3D/camera (card depth faked with scale, blur and
  parallax); no way to place the owner's native UI precomps (used each UI's
  `00-full-page.png`); roundness not keyable (the card morph scales the rect).
- Owner rating: pending.

## Running suites through the panel without typing (Checkpoint 11)

When the owner does not want to type prompts, drive the **installed** panel's
own runner: `require(<CEP ext>/agent/runner.cjs)`, `readAgentConfig(<ext>)`,
`createAgent({...config, model}, onEvent)` from WSL Node (it spawns `wsl.exe`
exactly as the panel). Send each prompt as the panel does: the text plus its
context lines (`Target comp: "<name>" (id N).`, and for "selected" prompts the
`Selected layers in comp … in click order: "<name>" (id N).` line the + menu
builds). Drop events from a disposed agent with a generation counter, as the
panel does, or a retired process's exit ends the next turn. Snapshot layers
with read-only `ae:query` after each turn. Replay the recorded events into the
built UI (`dist/ae-panel/ui.js` with a stub runner) in headless Chromium at
360×540 to check the layout with real data. Use the smallest model (`claude-haiku-5-5`) for these runs and for A/B token
comparisons (owner rule 2026-11-20: tests must not burn the owner's usage); the S3 suite plus four self-check cases cost about 15 short requests.
API-key backend (Stage 18): `listModels(config)` shows what the key file
holds, and `createAgent({...config, backend: "api", apiModel}, onEvent)` runs
the provider in the key file (`npm run panel:api-key`; never print the key).
