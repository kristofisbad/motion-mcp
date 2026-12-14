# Motion MCP — Plan

Current stage: **Stage 19 — Standalone panel for Windows and Mac** (owner
asked 2026-12-14). Then Stage 21 (user skills), Stage 20 (motion checks and control, from the
2026-12-14 survey of other AE MCP servers), Stage 13 Templates v2 after the
owner's go, and the Stage 15 decision (Stage 18 shipped 2026-12-14; Stage 16
was tried, dropped by the owner on 2026-12-08 and reverted; D19). Target: Windows 11 +
**Adobe After Effects 2026**, the primary tested version (AE 2027 is supported
by the code but not the primary target; the panel loads in AE 2024 or newer,
untested below 2026), developed from WSL. Quality target: editable,
good-looking, approximately correct motion graphics, not pixel-perfect
reconstruction.

This file is the single source of truth for scope, architecture, the roadmap
and checkpoints. It describes what is planned, not history. Shipped behaviour
lives in the project skill `ae-motion-contracts` (operations, runtime,
panel); real-AE test procedures and prompt suites live in
`ae-bridge-verification`. When a stage ships, move its rules there and delete
its checklist here. Stage numbers in commits before the 2026-10-28 renumbering
are older; the mapping is in git history.

---

## 1. What we are building

A local **MCP server that lets any AI agent control After Effects safely**.
You talk to Claude Code, Codex, Gemini CLI, Cursor, another MCP client or the
AE chat panel; the AI plans the work; this project checks the plan and
executes it in After Effects as native, editable layers and keyframes.

```text
You: "Make HELLO slide up over 15 frames, then stagger the three icons in."
  -> AI agent (any MCP client, or the AE panel) writes a structured plan
  -> Motion MCP MCP server validates the plan
  -> compiler turns it into one safe AE batch
  -> bridge sends it to the AE panel
  -> After Effects executes it inside one undo group
  -> result, layer IDs, warnings and optional frames go back to the AI
  -> AI reports, or makes a bounded correction
```

### 1.1 Confirmed decisions

These are not reopened without a concrete reason recorded in this file.

| Decision             | Choice                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product shape        | Local tool for the owner first; a product/service may come later                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Scope of AI          | The AI **controls After Effects only**. No AI image or video generation                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Agent                | Any MCP client is the agent. The AE chat panel also runs the agent locally (owner's Claude subscription via Claude Code, or an API key) over the same MCP tools                                                                                                                                                                                                                                                                                                                                                       |
| Code reuse           | Own `figma-to-ae` code may be reused (done for the bridge, CEP scaffold and PNG code). Third-party open-source code may be copied when its licence allows (MIT/BSD/Apache-2.0), with notices in `THIRD_PARTY_NOTICES.md` and adapted to our invariants (owner, 2026-12-14; was reference-only)                                                                                                                                                                                                                        |
| Execution safety     | The AI never sends raw ExtendScript. It sends validated plans compiled by our code; expression text (opt-in, D15) is data AE's expression engine evaluates                                                                                                                                                                                                                                                                                                                                                            |
| Undo                 | Each applied plan is one AE undo group, so one Ctrl+Z reverts it                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Quality source       | A template library tuned by the owner's motion-design taste                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Templates            | Bundled in the repo plus a personal library in `%APPDATA%\ae-motion-agent\templates`; import/export of template JSON through the panel only (Stage 13)                                                                                                                                                                                                                                                                                                                                                                |
| Video recreation     | Research experiment, not a promised feature                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Platform             | Windows. AE 2026 is primary and tested; AE 2027 is supported by the code but not the primary target. The panel loads in AE 2024 or newer, untested below 2026. macOS from Stage 19 as **beta**: built and covered by macOS CI, marked untested until a real-AE run on a Mac (owner, 2026-12-14: no Mac available)                                                                                                                                                                                                     |
| Desktop test consent | One owner "ready" authorizes the current AE session. No repeated prompt or empty/clean/unsaved-project gate; tests isolate marked scratch comps and preserve existing artwork                                                                                                                                                                                                                                                                                                                                         |
| Owner scripts        | **Bundled owner actions only** (§4.3, Stage 12): reviewed code bundled at build, called with typed parameters. User-installed packs and Scripts-folder scripts were tried in Stage 16 and dropped by the owner on 2026-12-08: most installed scripts are dialogs or ScriptUI panels the AI cannot drive, every tool needs a hand-written manifest, and built-in operations plus templates reach the same goal for everyone. New rigs that need pseudo-effects or real script logic are added as bundled owner actions |
| Effects              | Every built-in AE effect, through a catalog captured from real AE; third-party plugins stay out                                                                                                                                                                                                                                                                                                                                                                                                                       |

### 1.2 How we differ from existing tools

Existing options (Higgsfield's MCP + AE plugin, several open-source AE MCP
servers) prove the idea works. Higgsfield centres on its AI generation models;
most open-source servers let the AI run arbitrary scripts. This project
competes on depth of AE control:

1. **Reliable:** validated plans, one-step undo, no half-finished projects,
   clear errors.
2. **Better motion:** a curated template library with deliberate timing and
   easing.
3. **Self-checking:** the AI renders frames, looks at them, and fixes obvious
   problems with a bounded loop.
4. **Edits real projects:** inspect, explain, stagger, retime, recolor existing
   comps, not only generate new ones.
5. **Reference recreation:** rebuild a style frame (later maybe a clip) as
   editable layers.
6. **Local and open:** no account or cloud, works with any MCP client, projects
   stay on the machine.
7. **The owner's tools:** the AI calls the owner's own AE rigs (AutoCarousel,
   Cascade, ProxRig) as single validated steps. General AE control is what
   every competitor, and probably Adobe, will offer; these rigs and the
   owner's templates are what only this project has.

### 1.3 Non-goals (until explicitly added)

- AI image, video, audio, or voice generation.
- A multi-provider model abstraction: the panel supports only the owner's
  Claude subscription (via Claude Code) and an Anthropic API key.
- macOS, cross-platform packaging (supported AE versions: §1.1 Platform).
- 3D scenes, cameras, lights, camera solving (whether 2.5D card flips come in
  is an owner decision, §11).
- Inverse kinematics, complex character systems (simple template rigs only).
- Third-party plugin automation (Element 3D, Trapcode, etc.).
- Pixel-perfect recreation, exact easing recovery, exact font identification.
- Cloud rendering or a hosted service (Adobe licensing must be researched
  before this is ever considered).
- Copying code from third-party AE MCP projects.

---

## 2. User modes

| Mode                        | Example                                                | Status            |
| --------------------------- | ------------------------------------------------------ | ----------------- |
| Inspect                     | "What is in this comp? Which layers have expressions?" | Shipped           |
| Simple create               | "Create HELLO and slide it up over 15 frames"          | Shipped           |
| Edit existing               | "Stagger the selected layers by 2 frames"              | Shipped           |
| Self-check                  | "Render frame 30 and fix anything off-screen"          | Shipped           |
| Scene generation            | "5-second kinetic typography intro, blue palette"      | Shipped           |
| Image recreation            | "Rebuild this style frame in AE"                       | Shipped           |
| Effects                     | "Add a soft glow and a displacement-map wobble"        | Shipped           |
| Chat in AE                  | Any of these typed into the AE panel                   | Shipped           |
| Owner tools                 | "Make these six cards a carousel"                      | Shipped           |
| Template motion and layouts | "Pop in the logo with a bounce", "put these in a grid" | Stage 13          |
| Video recreation            | "Roughly recreate this 4-second clip"                  | Stage 15 (decide) |

Behaviour rules for all modes:

- **Inspect before mutating.** The AI must read comp/selection state first.
- **Read-only tools never mutate.**
- **Underspecified prompts use safe defaults** (current comp, 1920×1080 30 fps
  for new comps, template defaults) and say which defaults were used.
- **Generation and recreation build in a new comp** by default; small edits
  work in place inside one undo group.

---

## 3. Architecture

### 3.1 Components

```text
 ┌──────── WSL / Windows ─────────┐   ┌──────── AE chat panel ─────────┐
 │ MCP client (Claude Code, ...)  │   │ agent runner: headless Claude  │
 └───────────────┬────────────────┘   │ Code (or API key), MCP only    │
                 │ MCP (stdio)        └───────────────┬────────────────┘
 ┌───────────────▼────────────────────────────────────▼────────────────┐
 │ apps/mcp-server (Node 22, Windows Node via WSL interop)             │
 │  tool definitions from contracts · validator · compiler · executor  │
 │  audit log · limits · guides as MCP resources/prompts               │
 └───────────────────────────────┬─────────────────────────────────────┘
                                 │ WebSocket, 127.0.0.1:38422, paired token
 ┌───────────────────────────────▼─────────────────────────────────────┐
 │ apps/ae-panel (CEP in AE 2026): bundled bridge, status + chat UI    │
 └───────────────────────────────┬─────────────────────────────────────┘
                                 │ CSInterface.evalScript (fixed entry)
 ┌───────────────────────────────▼─────────────────────────────────────┐
 │ apps/ae-panel/jsx/host.jsx (ES3): whitelisted operations, one undo  │
 │ group per plan, structured results and errors                       │
 └───────────────────────────────┬─────────────────────────────────────┘
                                 ▼
                          After Effects 2026
```

| Layer        | Does                                                                                 | Never does                                            |
| ------------ | ------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| AI agent     | Understands requests, inspects, writes plans, picks templates, judges renders        | Send raw scripts; bypass validation                   |
| Agent runner | Runs the panel's AI conversation through Claude Code or the API, MCP tools only      | Touch AE except via MCP tools; store keys in the repo |
| MCP server   | Exposes tools, validates, compiles, enforces limits, logs (template store: Stage 13) | Contain AE host code; call AI models                  |
| Bridge       | Transport, pairing, health, timeouts, request IDs                                    | Interpret plans; retry mutations silently             |
| AE panel     | Shows connection state, forwards validated batches, chat view                        | Plan anything itself; expose keys after entry         |
| Host JSX     | Execute whitelisted operations in AE; return structured results                      | `eval` received code; call network; decide design     |

MCP is the only public interface: every modern AI client supports it, and the
core (validator, compiler, executor) is plain TypeScript with a direct API
that tests and the panel's API-key backend call without MCP.

Architecture decisions (rows D1+ in `ae-motion-contracts` →
`references/runtime.md`) are recorded there with their evidence. Reopen one
only with a reason recorded here.

### 3.2 Motion layers (the "Motion API")

The AI should think in motion-design moves, not single keyframes. Three levels,
each built only from the level below, all executed through `ae_apply_plan`:

| Level              | Examples                                                       | Source                                                    |
| ------------------ | -------------------------------------------------------------- | --------------------------------------------------------- |
| 1. Primitives      | create, set transform, keys, easing, parent, duplicate, timing | EditPlan operations (shipped)                             |
| 2. Motion moves    | stagger, entrance/exit, overshoot, layout, grid                | `stagger` macro, owner actions, templates (repeat/layout) |
| 3. Design concepts | card sequence, logo ending, SaaS transition, typography intro  | Templates and scenes                                      |

Prefer a few composable, predictable moves over many one-off tools. The
owner's taste lives in levels 2–3: templates are **captured from the owner's
own finished projects** (measured keys, easing, distances, stagger), not
invented. The owner's motion curves are a reference, never a default.

---

## 4. Contracts

All contracts live in `packages/contracts` as TypeScript types plus runtime
validators; MCP tool schemas come from there and are never hand-duplicated.
Every contract carries `schemaVersion`. The prose rules of shipped contracts
(EditPlan operations, batch, identity, errors, inspection, SceneSpec, render,
compare, effects) are in `ae-motion-contracts`. This section keeps only
planned contracts and the limits.

### 4.1 Template v2 (Stage 13)

| Field      | Content                                                                                                                                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity   | id, version, name, category (entrance, exit, emphasis, loop, text, rig, layout)                                                                                                                                               |
| Text       | description, written for the AI: when to use, when not to                                                                                                                                                                     |
| Applies to | text, shape, any, group, or a selection of N layers                                                                                                                                                                           |
| Params     | `{ name, type, default, min, max, description }`                                                                                                                                                                              |
| Steps      | EditPlan operations with `{param}` placeholders, relative frames                                                                                                                                                              |
| Repeat     | per-layer `{ over: targets \| count, as: i, formulas }`: numbers, `+ - * / ( )`, identifiers `i`, `n`, `w`, `h`, comp width/height and params, functions `min`, `max`, `round`, `sin`, `cos` — parsed to an AST, never `eval` |
| Control    | `{ null, effects[], expressions[] }` — a control null with Slider/Angle/Checkbox/Point/Color controls for rigs; expressions gated by the D15 setting                                                                          |
| Origin     | bundled \| personal                                                                                                                                                                                                           |
| Status     | draft \| approved                                                                                                                                                                                                             |
| Preview    | path to the owner-approved reference render                                                                                                                                                                                   |
| Approval   | approvedAt                                                                                                                                                                                                                    |

Templates are data (JSON), not code. The compiler expands them into plain
EditPlan operations, so they get the same validation as everything else.

### 4.2 Limits (defaults, configurable)

| Limit                                                 | Default                                                         |
| ----------------------------------------------------- | --------------------------------------------------------------- |
| Operations per plan                                   | 300                                                             |
| Layers created per plan                               | 100                                                             |
| Keyframes per property per plan                       | 60                                                              |
| Comp duration created                                 | 120 s                                                           |
| Created comp size / frame rate / pixel aspect         | 4–30000 px / 1–999 fps / 0.01–100                               |
| Layers moved by one precompose                        | 1000                                                            |
| Frames per render call                                | 6                                                               |
| Correction passes per task                            | 2                                                               |
| Bridge request timeout                                | 30 s                                                            |
| Render call budget (D13)                              | 90 s default, 300 s max total; one frame's PNG wait up to 120 s |
| Payload size                                          | 2 MB                                                            |
| Existing items inventoried before null/solid creation | 10000                                                           |
| Vertices per created Bézier path                      | 256                                                             |
| Points per created regular polygon                    | 128                                                             |
| Inspected shape-content items per layer               | 256                                                             |
| Inspected shape-content nesting depth                 | 16                                                              |
| Stroke width written by a plan                        | 0–16000 px                                                      |
| Effects per layer after an add / effect ops per plan  | 16 / 64                                                         |
| Inspected effects per layer / parameters per effect   | 32 / 128                                                        |
| SceneSpec elements                                    | 100                                                             |

### 4.3 Owner actions (Stage 12, shipped)

The owner-action contract lives in `ae-motion-contracts` →
`references/operations.md` ("Owner actions"). Rules: only the owner's own
repos; each action is the script's core function separated from its ScriptUI
panel, hand-checked ES3, bundled into the host at build (never sent at
runtime, never `eval`); the AI calls it as an EditPlan operation with typed
parameters inside the plan's single undo group. New rigs that need
pseudo-effects or real script logic are added as bundled owner actions. There
are no user-installed packs or Scripts-folder scripts (tried in Stage 16,
dropped 2026-12-08).

---

## 5. MCP tools

Names use the `ae_` prefix. Descriptions are written for the AI and state when
to use each tool. Keep the set small; prefer one powerful validated tool
(`ae_apply_plan`) over dozens of micro-tools.

| Tool                 | Status   | Mutates  | Purpose                                                                                                                                   |
| -------------------- | -------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `ae_status`          | shipped  | no       | Connection, AE version, builds, project revision, active comp                                                                             |
| `ae_capabilities`    | shipped  | no       | Supported operations, properties, ease classes, limits; `ops` returns detail-operation signatures on demand (D23)                         |
| `ae_list_comps`      | shipped  | no       | Project comps with folder, size, timing, layer count, active flag and `usedIn`                                                            |
| `ae_inspect_comp`    | shipped  | no       | Comp settings + paged layer list, `revision`                                                                                              |
| `ae_inspect_layers`  | shipped  | no       | Detailed properties/keys/text style/vectors/effects for layer IDs or the selection                                                        |
| `ae_explain_comp`    | shipped  | no       | Structured summary: hierarchy, animated properties, expressions, effects, unsupported items                                               |
| `ae_list_fonts`      | shipped  | no       | Installed fonts (PostScript names)                                                                                                        |
| `ae_list_effects`    | shipped  | no       | Built-in catalog effects AE still lists                                                                                                   |
| `ae_describe_effect` | shipped  | no       | One effect's parameters: type, units, range, dropdown items, default, keyable                                                             |
| `ae_apply_plan`      | shipped  | yes      | Validate + compile + execute an EditPlan in one undo group; `dryRun` returns the compiled steps only                                      |
| `ae_build_scene`     | shipped  | yes      | Validate + compile a SceneSpec into a new comp                                                                                            |
| `ae_render_frame`    | shipped  | no\*     | Render frames to PNG and return them as images (\*temp files only)                                                                        |
| `ae_compare_frames`  | shipped  | no\*     | Compare a reference image with a rendered frame; similarity, difference regions, one image                                                |
| `ae_undo_last`       | shipped  | no       | Manual Ctrl+Z instructions (D5); never dispatches Undo                                                                                    |
| `ae_list_items`      | Stage 17 | no       | Project items (comps, footage, solids, folders) with ids and folders, for project housekeeping (item 14)                                  |
| `ae_list_templates`  | Stage 13 | no       | Templates with descriptions and params                                                                                                    |
| `ae_apply_template`  | Stage 13 | yes      | Expand a template onto layers (sugar over `ae_apply_plan`)                                                                                |
| `ae_save_template`   | Stage 13 | no\*\*   | Measure the user's animated layers into a draft template, usable after the user approves its preview (\*\*writes the template store)      |
| `ae_import_template` | Stage 13 | no\*\*\* | Panel-only import of a template JSON file the user picked; the AI never imports or approves (\*\*\*writes the store after owner approval) |

Runtime guides under `guides/` (usage, self-check, scene building, recreation,
owner tools, effects) are served as MCP resources and prompts so every client
gets the same guidance.

---

## 6. Safety, privacy, and project-protection invariants

1. The AI never sends code; the host executes only whitelisted operations.
   Expression text (D15, off unless the owner enables it) is data for AE's
   expression engine, guarded and read back, never host script.
2. One applied plan = one undo group, opened before the first mutation and
   closed in `finally`.
3. Validate everything before mutating: comp exists, layers exist and are
   unlocked, properties exist and accept the value type, fonts are installed.
4. On a host exception mid-plan, stop, close the undo group, and report
   `partial` with the failing operation index and created layer IDs.
5. Never silently retry a mutation.
6. Never auto-save, save-over, or close the user's project.
7. Never delete or modify user layers unless the plan explicitly targets them
   in response to the user's request.
8. Bridge binds to `127.0.0.1` only, requires the pairing token, validates
   envelope and payload size.
9. File access (imports, renders, templates) is restricted to user-selected
   files, the project's asset folder, and a temp directory; paths from the AI
   are normalized and checked.
10. No network calls from the MCP server or host besides the local bridge.
11. Logs contain plans and results, never secrets; reference images and
    renders are stored in an ignored local folder with a cleanup command.
12. Host JSX stays ES3 and uses verified matchNames (`addProperty` with a wrong
    matchName can hang AE); effects come only from the captured catalog.
13. Templates are data only, validated like plans on load and import. Import
    reads a JSON file the user picked in the panel, and the owner approves a
    template after seeing its preview; the AI never imports or approves.
14. Template formulas are a small parsed language compiled to an AST, never
    `eval`. Rig expressions in templates go through the D15 setting and
    guards, like any expression text.

---

## 7. Stack and repository layout

- **Language:** TypeScript (strict) for Node code; hand-written ES3 JSX for the
  AE host, never transpiled.
- **Runtime:** Node 22+ for development and the MCP server (Windows Node
  through WSL interop on this NAT setup). AE 26.5 CEP: Node 17.7.2, Chromium
  99, CEP API 12.0.1 — bundle the bridge for `node16` and the panel for
  `chrome99`.
- **Dependencies:** `@modelcontextprotocol/sdk`, `ws`, `jpeg-js`, `esbuild`,
  `typescript`, `prettier`; exact versions locked. No UI framework.
- **Tests:** Node's built-in test runner; CI on Ubuntu and Windows.

Layout and commands: see `AGENTS.md`.

---

## 8. Testing model

Every stage uses three kinds of checks. A stage is **not done** until all
three pass for its checkpoint.

| Kind         | What                                                                         | Runs                                       |
| ------------ | ---------------------------------------------------------------------------- | ------------------------------------------ |
| Automatic    | Unit, contract, validator, compiler, fake-AE tests                           | Every change, no AE needed, `npm test`     |
| Real AE      | JSX harnesses and scripted MCP sessions against real AE 2026 (2027 accepted) | Each checkpoint and when host code changes |
| Owner review | The owner looks at results in AE and approves                                | Checkpoints marked for owner review        |

Rules:

- Fake-AE success never counts as done. The real-AE test must pass too.
- One owner "ready" is enough authorization for the current AE session; tests
  use isolated marked scratch comps in the open project, never existing
  artwork. Owner-project checks use a permitted **copy**.
- Prompt checks store the prompt, plan, results and a render in ignored
  `tests/results/` and a one-line result in the stage's checkpoint. Prompt
  suites live in `ae-bridge-verification` → `references/prompt-suites.md`.
- Each checkpoint that passes gets a commit and a Git tag `stage-N`.

Quality labels for visual results (owner rating):
`Unusable` / `Rough but recognizable` / `Usable starting point` / `Strong`.

---

## 9. Roadmap

Order is strict: do not start a stage until the previous checkpoint passes.
Sizes: S (an evening), M (a few sessions), L (a week+ of spare time).

### Shipped

| Stage  | Tag        | Delivered                                                                                                                     |
| ------ | ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 0      | `stage-0`  | Verified foundation: WSL↔Windows transport, IDs, frame render, undo (D1–D6)                                                   |
| 1      | `stage-1`  | Typed AE engine: bridge, pairing, panel install, low-level batch, revisions, recovery                                         |
| 2      | `stage-2`  | EditPlan v1: nineteen operations, validator, compiler, executor, fake AE                                                      |
| 3      | `stage-3`  | MCP server, usage guide, audit log                                                                                            |
| 4      | `stage-4`  | Editing: `stagger`, key retiming, `ae_explain_comp`, `ae_list_comps`, paged inspection                                        |
| 5      | `stage-5`  | Self-check: `ae_render_frame`, `Check:` warnings, self-check guide                                                            |
| 7      | `stage-7`  | Scenes: SceneSpec, `ae_build_scene`, curves, rigs, image import, text fit                                                     |
| 8      | —          | Hardening: build check, cancel, large comps, log rotation, uninstall (desktop checks waived)                                  |
| 9      | `stage-9`  | Image recreation: `ae_compare_frames`, recreation guide                                                                       |
| 9b-1–4 | —          | Scene fixes, effect catalog, effect operations, layer switches and track mattes                                               |
| 10     | `stage-10` | Efficiency: compact schemas, lean panel session, live progress, −69% tokens                                                   |
| Panel  | —          | Chat panel with Claude Code backend, redesign, model/thinking menus, `+` attachments, lean polish (11-0)                      |
| 11     | `stage-11` | Panel finish: API-key backend (D10), decluttered layout, plain replies; S3 10/10 through the panel                            |
| —      | —          | Markers: `addMarkers`, `removeOwnedMarkers` (owner request 2026-11-18, for beat grids from video-scripts)                     |
| 12     | `stage-12` | Owner actions: `autocarousel.create`, `cascade.create`, `proxrig.create`, owner-tools guide; leaner panel prompt              |
| 14     | `stage-14` | Trim paths, roundness, colour keys, text tracking/justify, SceneSpec effects, effects guide                                   |
| —      | —          | OpenTable fix list (2026-11-24/25): cross-comp copies, measure, recolor, fitFont, expressions, presets (D11–D17)              |
| —      | —          | `placeComp`: place an existing comp as a layer in another comp (owner request 2026-11-25)                                     |
| —      | —          | video-scripts fix list (2026-12-07): stale project, named effect/carousel errors, inspect `fields` + cap                      |
| 16     | —          | Tried and dropped (owner, 2026-12-08): user-installed action packs and Scripts-folder calling — reverted (9d695dc, D19)       |
| 17     | `stage-17` | Built-in operations: strokes/dashes, masks, comp settings, transform, text, shapes, gradients, styles, time, import (D20–D35) |
| 18     | `stage-18` | Panel API key for any provider: Anthropic or OpenAI-compatible adapters, provider model menu, `panel:api-key` setup (D37)     |

Rules for all shipped stages are in `ae-motion-contracts`. Stage 6 was never
used.

### Stage 13 — Templates v2 (L, after Stage 20, owner's go)

Goal: good-looking motion from the owner's taste, plus layouts and rigs (§4.1).

- [ ] Template format and expansion engine (§4.1).
- [ ] Per-layer `repeat` with the parsed formula language (§4.1).
- [ ] Control + expression steps for rigs: control null with
      Slider/Angle/Checkbox/Point/Color controls, expressions gated by D15.
- [ ] Layout templates: grid, row/column, circle, stack.
- [ ] The first 8 motion templates, captured from the owner's projects where
      possible: slide+fade in, pop with overshoot, stagger entrance,
      typewriter, scale-in, spin loop, logo reveal, lower third, with exit
      variants where they make sense.
- [ ] Personal library in `%APPDATA%\ae-motion-agent\templates`:
      `ae_save_template` measures the user's animated layers into a draft,
      usable after the user approves its preview.
- [ ] Import/export of template JSON files via the panel only; the AI never
      imports or approves.
- [ ] Panel template list: PNG mock-ups to the owner's Downloads first; the
      owner approves before any UI is built.
- [ ] Guide "motion basics": when to use which template, timing conventions,
      stagger rules.

Safety: templates are data only, validated like plans on load and import;
formulas never eval; expressions only with D15 on.

Tests: deterministic expansion and parameter bounds; each template on short
text, long text, a shape, and at 24/30/60 fps in real AE 2026.

**Checkpoint 13:** the owner approves every bundled template's motion, saves
one personal template, exports and re-imports it; then tag `stage-13`.

### Stage 19 — Standalone panel for Windows and Mac (M–L, current)

Goal: a user downloads one installer, installs, pastes an API key in the
panel and chats. No WSL, no Node, no repository clone, no registry switch.
WSL stays the development setup. Code from licensed open-source projects may
be reused (AGENTS.md "Code reuse rules"); the signed installer that bundles
Node is the approach Surehand (ConformLabs, MIT) ships.

- [x] Probe in real AE 2026: the agent runs in the panel's CEP context, no
      bundled Node (D38). To carry into the build: no `AbortSignal.timeout`
      (`scripts/api-providers.mjs` uses it), Anthropic SDK needs
      `dangerouslyAllowBrowser`, spawn only by absolute path.
- [x] Chat without WSL: the API-key agent runs in the panel (dffd8e5); the
      Claude subscription uses a native Claude Code install on Windows or
      macOS when one exists (absolute paths, `claudePath` override in
      settings.json), connected to the panel's own HTTP endpoint through a
      per-user `mcp.json`; WSL stays the fallback. Checked 2026-12-14 with a
      temporary native Claude Code on this PC: the panel's runner started it
      and `ae_status` answered through HTTP, no WSL.
- [x] Settings redesign (owner approved 2026-12-14, option A + slash
      commands): the settings menu shrinks to three rows (Backend, Model,
      Thinking) that each open a short page in place with a back arrow; the
      Backend page holds the provider list and the API key form (provider,
      server URL for custom servers, masked key, Remove/Save), stored in the
      per-user key file. Typing `/` at the start of the prompt opens a
      filtered command list (`/model`, `/thinking`, `/key`, `/backend`,
      `/comp`, `/frame`, `/layers`, `/new`) that opens the same pages or
      actions. A standalone install with no key shows the key form on the
      start screen and disables sending.
      Merged (in-panel key form with a model-list check that restores the old key
      on failure, `/` commands); owner check in AE open.
- [x] User instructions (owner 2026-12-14): a fourth settings row,
      "Instructions", and `/instructions` open a text box whose text is
      added to every chat after the built-in prompt; stored per user in the
      user data folder (never shipped, never the owner's). Built-in safety
      rules win over user text. Mock-up approved 2026-12-14 (fourth row
      showing On/Off, text box with Clear and Save).
      Merged (`instructions.txt`, 4000 characters, both backends).
- [x] Per-model thinking levels: the Thinking page and `/thinking` show only
      the levels the current model takes (provider model metadata where it
      exists, a built-in table of known model families, else try once and
      remember a refusal for that model); none means the row says so.
      Merged (`thinking.ts` table, refusals remembered in `model-caps.json`).
- [x] MCP for other apps without Node: the panel serves the MCP tools on
      loopback HTTP with the pairing token, so Claude Code, Claude Desktop,
      Cursor and others connect by URL. Never beyond loopback.
      Merged with stateful sessions (max 8, 30 min idle) and one tool queue
      shared by all sessions; checked in AE 2026 from a Windows client
      (auth 401/403, 15 tools, concurrent calls, port freed on panel close).
- [ ] Packaging: a signed extension (no `PlayerDebugMode`) inside a Windows
      installer and a macOS `.pkg`, built by a script and published as a
      GitHub release. Where the release lives (this repo or a public
      release-only repo) is open question 4.
- [ ] macOS: Mac paths accepted wherever a Windows path is today (reference
      images, imports, `.ffx` presets, preset and render folders), the Mac CEP
      folder, and a macOS CI job for build and unit tests. Effect catalog:
      Windows capture used until a Mac capture exists. Paths and CI merged
      (71235ea); the Mac CEP folder goes with packaging. Beta risk: the render
      folder is `os.tmpdir()` in Node but `Folder.temp` in the host, which may
      differ on macOS; check on the first Mac.
- [ ] README install section for users; the development setup moves below it.
- [ ] Standalone leftovers: notices for the SDKs bundled into the panel
      (`THIRD_PARTY_NOTICES.md`, packaging); bridge-client and MCP server hints
      still say "npm run panel:install in the motion-mcp repository"; no way
      to turn expressions on without the repository (a settings row or
      `/expressions`, mock-up first).

**Checkpoint 19:** on this PC, with the development panel removed and
`PlayerDebugMode` off: install the signed release like a user, enter a
Mistral key in the panel, build a small animation; during the whole chat no
`wsl.exe`, `node.exe` from the repository or repository path is used. Then
one install on a PC that never had the project (owner or a friend). Mac:
macOS CI green; real-AE Mac check stays open, marked beta.

### Stage 21 — User skills (S, right after Stage 19)

Owner 2026-12-14: users add their own know-how without editing the product.

- [ ] Skill files: Markdown with a name and a short description in a
      `skills` folder of the user data folder. The panel and MCP server list
      their names and descriptions to the model; the model opens one only
      when a request matches (one tool or resource read). Text only, never
      scripts (Stage 16's user scripts stay dropped, D19); built-in safety
      rules win over skill text. Size and count limits.
- [ ] Managing them in the panel (list, open the folder, turn one off):
      mock-up first.

**Checkpoint 21:** a user skill changes the result of a matching request in
real AE and stays unused on an unrelated one.

### Stage 20 — Motion checks and control (M, after Stage 21)

Ideas from other AE MCP servers (survey 2026-12-14), adapted to typed plans;
their licensed code may be reused with notices.

- [ ] Motion checks over time in `Check:` warnings: jitter, pops (one-frame
      jumps), unintended overlaps, text on screen too briefly to read, using
      sampled frames or keyframe analysis (idea: solomondivyananth
      `ae_proof`).
- [ ] Contact-sheet review: one image of several frames of a range, so the
      model checks motion with one render call.
- [ ] Open-dialog detection: a modal AE dialog makes plans fail fast with a
      clear error instead of a timeout (idea: kumoproductions).
- [ ] "Ask before applying" mode in the panel: the plan is shown and applied
      only after the user confirms. New UI: mock-ups first (idea: Surehand).
- [ ] Optional change proof: render before/after and report whether the
      pixels changed, with a difference image (idea: Surehand).

**Checkpoint 20:** each check fires on a planted defect in a scratch comp in
real AE and stays quiet on a clean one; the owner approves the Ask mode.

### Stage 15 — Video recreation decision (research)

Checkpoint 14 already rebuilt the three experiment clips (landmark similarity
95.7–99.4, every landmark equal or better than the earlier builds), so the
native-feature gap that blocked video recreation is closed. The 2026-11-26
explainer test matched a full 28 s ad frame by frame, but staying usable needs
a measurement tool that reads every reference frame, which does not exist yet.
The only open item is the owner's decision: continue (with a new stage plan
that includes the measurement tool), park, or drop.

### Backlog (fix when a stage touches the area)

- Bridge startup probe sends the pairing token to whatever already holds port
  38422 (`ensureBridge` in `apps/ae-panel/src/bridge/embedded.ts`): a local
  program squatting the port before AE starts would receive it. Use a
  challenge that proves the server knows the token without sending it, or
  report the taken port. (Found in the Stage 19 MCP HTTP review; the new
  HTTP endpoint already refuses to probe.)

- Scene text estimates run about 25% large; `createText` positions the
  baseline, so "centered" text needs an anchor from the inspected `sourceRect`.
- No rotation on SceneSpec elements; no blur on SceneSpec shapes (plans can
  use mask feather, D22).
- The 100-element SceneSpec cap is too small for dense frames; no selection
  click order in inspection (`panelContext` already reads it).
- `effectRef` must be unique plan-wide and the "Duplicate effect reference."
  error gives no hint.
- `setMaskKeys` path values are a mask shape (`{rect|ellipse|path}`), but the
  "Invalid path value at keys[0]" error does not say so (Checkpoint 17 run).
- (unverified) `centerAnchor` refuses keyed Scale after a `removeKeyframes`
  earlier in the plan; the Node side looks fixed, the host side needs a repro.
- `Check:` noise: the off-screen check once showed a correctly placed rescaled
  image as 43% visible; "invisible (opacity 0)" is not suppressed for a
  fade-out at the out point. No upscale warning when an image is drawn larger
  than its source pixels.
- (unverified) `ae_compare_frames` cannot read `\\wsl.localhost` paths.
- Render cancel between frames is unit-tested only.
- Owner actions: AutoCarousel's `path` shape and ProxRig's pose reaction need
  a path-layer or pose-layer parameter; rig controls are `Pseudo/...` effects
  that later plans cannot edit.
- Tokens: pre-loading the inspected comp into the panel request and
  compacting inspect/apply results are not done yet.
- (unverified) the stale-project fix (`sameRevisionProject`) is not confirmed
  after a real AE restart with the panel open.
- Stage 11 leftovers: a live API-key request (only if the owner supplies a
  key), Stop through `wsl.exe` ending the Windows process, self-check cases
  1–2 through the panel. Waived Stage 8 desktop checks: panel restart and
  bridge loss, AE kill mid-plan, the panel Cancel click, a 1-hour 50-plan
  session.
- Field report (owner's agents, 2026-12-14). Fixed (`dfd2b6a`; AE 2026 run:
  batch 46/46, plans 35/35, read-only 8/8, panel session kept through the
  run): heartbeat tolerance and loss reasons for `AE_NOT_CONNECTED`, the
  `generated:` preset refusal, AutoCarousel's folder check in preflight
  (unit-tested only: the installed panel has its folder). Whether the
  disconnects stop shows only in real use; the next one names its cause.
  Open:
  - (needs a repro) `ae_status` once threw `HOST_EXCEPTION` "Object is
    invalid".
  - Any change invalidates every comp's revision (`STALE_STATE`), so edits
    from the owner or outside JSX force a full new inspection. A per-comp
    revision would need a design decision.
  - Third-party `Pseudo/...` effects cannot be described or edited (catalog
    only). Inspection tolerates them; MAIN's refusal was the text-selector
    bug, fixed in `dac754e`.
- Run S3/S4 from a second MCP client; S7 motion polish (bicycle pedalling).
- Effects guide: add a soft ambient-light recipe (blurred soft shape, not Glow
  on an opaque fill).
- Stopped-plan chip wording (also §11); `createImage` paths in the audit log.

### Later (not scheduled)

- **Public release.** Let others install it for free: public repository with a
  licence, a Windows-native install (no WSL), a signed panel package and a
  published MCP server; users bring their own AI client. Needs an owner
  decision first.
- Reference adaptation: reuse a reference's structure with the owner's text,
  logo, and colors.
- Audio-reactive keys (analyse a user-selected WAV per frame and write ordinary
  keys) and data-driven keys (CSV/JSON series for chart-style animation).
- Specialized agents (Director, Designer, Reviewer) on the same core. Only one
  agent ever writes to AE; the others produce plans or structured feedback.

---

## 10. Risks

| Risk                                   | Impact                      | Mitigation                                                                  |
| -------------------------------------- | --------------------------- | --------------------------------------------------------------------------- |
| `addProperty` wrong matchName hangs AE | AE freezes                  | Only verified matchNames and the captured effect catalog                    |
| AI writes invalid plans often          | Bad UX, wasted usage        | Stage 10: compact schemas, clear hints, guide examples, dry run             |
| Token cost per task too high           | Owner's usage runs out      | Stage 10 budgets and measurement                                            |
| Generated scenes look amateur          | Low value                   | Owner actions and the template library, with owner approval gates           |
| Others ship general AE control         | The engine alone is no edge | Depth of built-in operations (Stage 17) plus the owner's templates and rigs |
| Render is slow                         | Self-check is slow          | Downscale, render only key frames, limit per task                           |
| Vision coordinates imprecise           | Weak recreation             | `ae_compare_frames` regions; add CV helpers only when needed                |
| Scope creep                            | Nothing finishes            | Strict stage order; Backlog and Later lists; non-goals                      |

## 11. Open questions (answer when the stage needs them)

1. Which MCP clients to officially document besides Claude Code?
2. Which owner scripts become owner actions after the first three (Stage 12
   proposes Path+, Bounds+)?
3. Which 10–20 SaaS moves should be captured as the first templates? (Stage 13)
4. Distribution (Stage 19): keep `motion-mcp` public, or make it private and
   publish releases from a public release-only repository? The repository
   has no LICENSE file yet (all rights reserved): choose one (for example
   MIT) or stay closed. Other AE MCP servers are MIT and free.
5. Wording of a stopped plan chip in the panel ("outcome unknown" or keep
   "Stopped.")?
6. The effect catalog was captured in AE 2027 (`scripts/capture-effects.mjs`
   requires 2027; the catalog is per-version data). Recapture it in AE 2026,
   the working version?
7. 2.5D scope (owner decision): the 3D layer switch plus X/Y rotation and Z
   position for 2.5D card flips, render queue entries and Essential Graphics
   properties — in or out? Cameras and lights stay out either way.

## 12. Next action

Stage 19 current. Merged 2026-12-14: in-panel API agent, macOS paths, MCP
over HTTP, settings redesign, native Claude Code subscription. Next session:
finish branch `s19-leftovers` (local worktree
`~/.local/share/ae-motion-agent-wt/s19-leftovers`, commit 7378e1f, not
pushed): allow `Unlicense` (fast-sha256 via the Anthropic SDK) in the licence
guard, make `EXPRESSIONS_OFF_HINT` accurate (no settings toggle exists yet),
fix "Reinstall the panel from WSL" in `runner.ts`, then check and merge.
Then: expressions toggle mock-up, packaging, README install section,
Checkpoint 19. Owner checks open: settings UI, `/` commands and a keyed chat
in the panel. Proposed and blocked by the permission classifier: CI on main
and PRs only, macOS advisory.
