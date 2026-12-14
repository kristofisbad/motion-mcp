# Native AE test suites and session rules

Read before running a real-AE suite. `PLAN.md` §8 holds the testing model.

## Suites

- `npm run test:ae:batch -- --owner-ready` — the owner's **single “ready”**
  authorizes tests in the current AE session; do not ask again or require an
  empty, clean or unsaved project. Exactly one running AE 2026 or 2027 and the shared
  lease still apply. Mutates/cleans only newly marked scratch comps in the
  current project; preserves original items/queue, never saves/resets/closes.
  Uses ignored fixed fault-injected host source for the partial-failure check.
  Timeout/no trusted report retains the shared lease. Manual undo and live CEP
  mutation verification are separate; this suite does not prove those.
- `npm run test:ae:plans -- --owner-ready` — compile fixed handwritten plans
  (motion/edit, resource, geometry, timing, duplication, vector-style,
  composition, retime, effects, switches, shape/text (14-1: trim paths,
  roundness, colour keys, tracking/justify), scene-effects (14-2),
  cross-comp copies, recolor/fitFont, createImage-like, placeComp, time ops
  (D30: remap keys, freeze frame, stretch/reverse, sequence, precompose
  leave-attributes), keyed dashes, import (D34), convert to shapes (D35),
  shape geometry (D32) and gradients (D33) fixtures), insert only trusted batch data into the guarded
  ES3 harnesses listed in `scripts/run-ae-plans.mjs` (35 on 2026-12-14), and verify
  native transforms/easing, text/style preservation/refusals, ordering/rename,
  parenting, owned deletion, key controls, null/solid sources, polygon/Bézier-path
  geometry, native trim/start offsets, distinct clones with independent animation/
  timing/parent state, ordered fill/stroke patches/additions on created and existing
  artwork, project-scoped comp creation (run first, so an empty project is real
  evidence), precompose ID maps/refusals and exact scratch/source/folder/comp
  cleanup. Fixed ignored fault-host copies verify indexed partial resource/
  geometry/timing/duplication/paint/composition results.
  Timing/clone evidence records actual callbacks/created IDs before cleanup and
  captures comp IDs before removing their native wrappers.
  Reuses the single current-session authorization and exact shared lease rules;
  never targets existing artwork. Binds only batch comp ID/revision to the fresh
  native fixture; it does not prove MCP or end-to-end CEP executor integration.
  Restores the panel's prior host module; every harness must report trusted
  completion. Timeout/missing any report/uncertainty retains the parent lease.
  Exact reservation/completion/release data live in ignored
  `.local/stage-2/native-session.json`; completed records are historical.

## Sessions, leases and evidence

- One owner “ready” authorizes the current AE test session. Never repeatedly
  ask for readiness or gate on an empty/clean/unsaved project. Tests create
  isolated marked scratch comps in the open project and never target existing
  artwork; Stage 4 tests of owner artwork still require a permitted copy.
  Do not overlap sibling figma-to-ae desktop tests: respect its shared
  Windows-temp session lease. After a timeout or uncertain completion, preserve
  the lease/evidence and stop desktop tests until the session is understood.
  `scripts/ae-session.mjs` deliberately retains the shared legacy filename
  `figma-to-ae-auto-session.lock`; renaming it would permit overlapping tests.
  A trusted completed FAIL report releases our lease; a timeout/no-report does
  not. Interactive undo/restart reviews retain their exact reservation until
  the owner action and read-only verification complete; never run another
  mutation suite in between. Record phase, owner and release status in ignored
  evidence; never reuse completed metadata or adopt a foreign/uncertain run.
  Stage 1 records `.local/stage-1/live-undo-session.json`, `live-fixture.json`
  and `ae-restart-review.json` are historical and their leases are released.
  Disposable helpers are archived under `.local/stage-1/retired/`.
  `withAeSession` exposes its immutable `owner` for guarded native helpers,
  rather than reading/adopting a possibly foreign lease. The read-only, batch and
  plan coordinators write their own identity into ignored JSON and pass
  `--lease-owner` to the shared child, which validates request/workspace/label and never releases the parent's
  reservation. Do not acquire a nested second lock or copy a canonical owner.
  Read-only evidence
  remains ignored under `.local/`.
- When figma-to-ae is dirty, verify an ignored snapshot of an exact committed
  revision instead of installing/building in its working tree. Record the
  revision and distinguish host tests from actual CEP transport evidence.

## Command reference (moved from AGENTS.md)

- `npm run panel:install` — pair and atomically install only our user-level CEP
  folder; refuses foreign/duplicate bundles.
- `npm run panel:uninstall` — remove only our ownership-checked CEP folder.
- `npm run panel:api-key` — store a provider API key for the panel's API-key
  backend (hidden input, `%APPDATA%\ae-motion-agent\api-key.json` on Windows,
  `~/Library/Application Support/ae-motion-agent/api-key.json` on macOS; from
  WSL offers once to copy an existing `~/.config/ae-motion-agent/api-key.json`
  or legacy `anthropic-api-key` and deletes the old WSL files after saving);
  `-- --remove` deletes the per-user and legacy files.
- `npm run settings -- expressions on|off` — owner setting for AI-written
  expressions (`%APPDATA%\ae-motion-agent\settings.json` on Windows, next to
  `api-key.json`, D15; from WSL copies an existing
  `~/.config/ae-motion-agent/settings.json` once if no Windows file exists).
  Plan harnesses compile their fixtures with it on
  (`ExpressionsPresets-SelfTest.jsx`); the host enforces its guards either way,
  so no host flag exists.
- `npm run mcp` — stdio MCP server (`claude mcp add motion-mcp -- node
<repo>/scripts/mcp-server.mjs`); on WSL it runs `dist/mcp-server.cjs` with
  Windows Node and stdout is protocol only.
- `npm run ae:query -- status` — read-only query; also `inspectProject`,
  `inspectComp`, `inspectLayers`, `explainLayers`, `listComps`, `listFonts`,
  `listEffects`, `panelContext` with a JSON params argument.
- `npm run test:ae:read-only` — eight read-only checks against the one running AE.
- `npm run test:ae:autocarousel -- --owner-ready` — runs
  `tests/host/AutoCarousel-SelfTest.jsx` in a marked scratch comp against
  `.local/stage-12/jsx/host.jsx` (with `autocarousel.create` enabled for the
  run and `dist/ae-panel/ffx/` copied beside it). Verifies `autocarousel.create`
  - follow-up `setProperty` in one undo group, selection restoration, standalone
    `acFindManagedCarousels`/`acResolveInstance` health recognition, forced
    failure leaving no partial rig behind, and exact scratch cleanup.
- `npm run test:ae:cascade -- --owner-ready` — runs
  `tests/host/Cascade-SelfTest.jsx` in a marked scratch comp against
  `.local/stage-12/jsx/host.jsx` (with `cascade.create` enabled for the run).
  Verifies `cascade.create` + follow-up `setProperty` in one undo group,
  `Delay` slider application, selection restoration, standalone
  `CASCADE_LIBRARY.validateRig` health recognition, forced failure via
  `$.global.__CASCADE_TEST_FAIL__` leaving no partial rig behind, and exact
  scratch cleanup.
- `npm run test:ae:proxrig -- --owner-ready` — runs
  `tests/host/ProxRig-SelfTest.jsx` in a marked scratch comp against
  `.local/stage-12/jsx/host.jsx` (with `proxrig.create` enabled for the run).
  Verifies `proxrig.create` + follow-up `setProperty` in one undo group,
  selection restoration, standalone `PROXRIG_LIBRARY.rigStructureIsComplete`
  health recognition, forced failure via `$.global.__PROXRIG_TEST_FAIL__` ->
  `PROXRIG_LIBRARY.setFault("create")` leaving no partial rig behind, and exact
  scratch cleanup.
- `npm run fixture:s4 -- --owner-ready` — builds the 20-layer S4 fixture comp in
  the open project through the MCP server plus a test-only native harness.
- `npm run capture:effects -- --owner-ready [--skip <matchName>]` — dev capture
  of the built-in effect catalog (`packages/contracts/src/effect-catalog.json`,
  generated, Prettier-ignored) in a marked scratch comp; a hang names its effect
  and keeps the lease. `-- --from .local/stage-9b/effects-capture.jsonl`
  regenerates the catalog without AE.
- `npm run usage:measure` — MCP tool-definition sizes and the panel's real token
  use per session from Claude Code session files (read-only, no AE).
- `npm run logs:clean` — deletes all audit logs and render/cancel temp files
  older than ten minutes. Audit logs also roll at 10 MB and are pruned to the
  newest 100 files / 30 days at MCP startup.
- `npm run clean` — removes only `.build/` and `dist/`; `npm run format` formats
  maintained sources/docs; `npm run build` produces `dist/ae-panel`,
  `dist/query-client.cjs`, `dist/mcp-server.cjs`.
- Real-AE checkpoint rules: run the real-AE suites when host code changes and
  for checkpoints; tag a checkpoint only after its required real-AE and owner
  evidence passes. One owner "ready" authorizes the current AE test session;
  never ask again or require an empty project. Respect the shared desktop
  session lease, and after a timeout or uncertain completion stop desktop tests
  and keep the lease and evidence.
