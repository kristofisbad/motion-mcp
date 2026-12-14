# Motion MCP — repository instructions

## Purpose and status

A local MCP server plus After Effects CEP panel that lets any AI agent control
After Effects through validated, undoable plans. The AI plans; this project's
typed code validates and executes. No AI image/video generation. Never
automate AE exit.

Current stage, roadmap and checkpoints are in `PLAN.md` (~42 KB): read its
header, §1.1 confirmed decisions and the current stage in §9, plus §6 safety
and §8 testing when relevant. Shipped behaviour is not in the plan: read the
`ae-motion-contracts` skill before changing an operation, the host, the core,
MCP tools or the panel.

## How to work in this repository

- Work on the **current stage** only. Do not build future stages or start a
  stage before the previous checkpoint passed with real-AE evidence.
- Keep `PLAN.md` current: tick finished tasks; when a stage ships, move its
  rules into `ae-motion-contracts` (and test procedures into
  `ae-bridge-verification`), keep one row in the plan's Shipped table and
  delete the checklist. Record new architecture decisions as D9+ in the
  skill's `references/runtime.md`. No parallel status, handoff or phase files.
- Confirmed decisions in §1.1 are not reopened without a recorded reason.

## Stack and runtime constraints

- Windows 11 + **After Effects 2026** (primary, the working version) and
  **2027** (installed next to it, unused) are the supported, tested versions;
  the manifest lets the panel load in AE 2024 or newer, untested below 2026.
  The real-AE suites run in whichever one is open. Development in WSL.
- TypeScript (strict), Node 22+, npm workspaces with a committed lockfile.
- MCP server: `@modelcontextprotocol/sdk`, stdio transport.
- Bridge: `ws` WebSocket on `127.0.0.1:38422` with pairing token (figma-to-ae
  uses `38421`). WSL NAT requires Windows Node for the server; never expose the
  bridge beyond loopback.
- AE host: hand-written **ES3** JSX (`apps/ae-panel/jsx/host.jsx` plus the
  private `batch.jsx` fragment concatenated at build), never transpiled; build
  only substitutes the trusted data-only `HOST_CONTRACT` literal. No `let`/
  `const`, arrows, template strings, native `JSON`, modern array helpers, nested
  ternaries (Prettier can drop parentheses AE needs) or ES3 future-reserved
  identifiers such as `native`; `npm run lint` enforces this.
- CEP runtime verified on AE 26.5: Node 17.7.2, Chromium 99, API 12.0.1.
  Target the bundled bridge at `node16` and the browser at `chrome99`; keep
  Node 22-only server APIs out of CEP.

## Source layout (create folders only when a stage needs them)

| Path                 | Responsibility                                                                    |
| -------------------- | --------------------------------------------------------------------------------- |
| `apps/mcp-server`    | Thin MCP adapter: tool definitions, no business logic                             |
| `apps/ae-panel`      | CEP manifest, bundled bridge, status + chat UI, agent runner, `jsx/host.jsx`      |
| `packages/contracts` | Single source of truth: EditPlan, SceneSpec, Template, ToolResult, errors, limits |
| `packages/core`      | Validator, compiler, executor, bridge client, audit log                           |
| `packages/templates` | Template expansion engine (planned, Stage 13)                                     |
| `packages/visual`    | PNG decode/encode, frame preparation and comparison                               |
| `templates/`         | Template JSON + owner-approved previews (planned, Stage 13)                       |
| `guides/`            | Runtime guides bundled as text and served as MCP resources/prompts                |
| `tests/`             | unit, contract, fake-ae, host (real AE), fixtures                                 |
| `scripts/`           | build, install panel, real-AE test runner, clean                                  |

## Commands

From the repository root with Node 22+:

- `npm ci` — install the locked workspaces.
- `npm run typecheck`, `npm run lint`, `npm run format:check` — focused checks.
- `npm test` — Node unit/contract/fake-AE/browser-stub tests, no AE.
- `npm run check` — typecheck, ES3 lint, formatting, production build and `npm test`.
- `npm run build` — `dist/ae-panel`, `dist/query-client.cjs`, `dist/mcp-server.cjs`.
- Panel install, MCP, `ae:query`, real-AE suites (`test:ae:*`), fixtures,
  effect capture and logs: see `ae-bridge-verification`
  (`references/native-suites.md`, "Command reference"). Read it before any
  `test:ae:*` run.

Pick checks by what changed: `npm run typecheck` plus `npm test` while
iterating, `npm run lint` when host JSX changed, `npm run check` before
committing changes to contracts, core, build or host code. CI runs the
automatic checks on Ubuntu and Windows with Node 22 for every push.

No `ae-install.json` auto-sync in this repo: `npm run panel:install` needs a
fresh `dist/` build, the pairing token and a PowerShell run, so the panel
install stays a manual step.

## Invariants

- The AI never sends executable code. The host runs only whitelisted
  operations through `$.global.AEMotionAgent.execute`; no `eval` of received
  content. There is no raw-script tool; `ae_raw_script` is refused as unknown.
  Expression text (`setExpression`, off unless the owner enables it, D15) is
  data that AE's expression engine evaluates, not host script.
- One applied plan = one undo group. Partial failures report the failing
  operation index. `ae_undo_last` is a manual Ctrl+Z hint: never execute a
  generic Undo or claim the hint reverted the plan.
- Stale layer IDs fail (`LAYER_NOT_FOUND`, `STALE_STATE`); never guess the
  "closest" layer. Address properties by matchName paths and time by integer
  frames at the comp's real frame rate.
- Operation semantics are contracts in `ae-motion-contracts`
  (`references/operations.md`); read the operation's section before changing it.
  Refuse unsupported native state instead of approximating it.
- Created layers carry the `AEMotionAgent:v1` comment marker, preserving user
  comment text. Never modify or delete user layers unless the plan explicitly
  targets them because the user asked.
- Never auto-save, save over, or close the user's project.
- Selection restore, bridge fence, timeout, pairing and template rules are in
  `ae-motion-contracts` `references/runtime.md` ("Safety invariants"); read them
  before touching the bridge, core or host batch.

## Code reuse rules

- Own code from `../figma-to-ae` may be copied after Stage 0 verified it,
  following `PLAN.md` "Reuse from figma-to-ae". Rename namespaces, port, CEP
  bundle ID and ownership tags so both tools install side by side, and note
  the source commit in the commit message. Do not copy Figma-specific packages.
- Open-source code (for example other AE MCP servers) may be copied when its
  licence allows it (MIT, BSD, Apache-2.0; owner decision 2026-12-14). Check
  the repository's own LICENSE file first; no licence means no copying. Keep
  its copyright and licence text in `THIRD_PARTY_NOTICES.md`, name the source
  repository and commit in the commit message, and adapt the code to this
  project's invariants (typed operations only, no raw-script tool, ES3 host,
  one undo group per plan). Never copy closed or unlicensed code, decode or
  extract installed tools, or bypass a licence. Do not edit `figma-to-ae`
  from this repository's tasks.

## Skills

Project-local `ae-motion-contracts` (shipped behaviour contracts; update in the
same commit as the feature) and `ae-bridge-verification` (live bridge and
real-AE suites; never kill AE); shared `ae-extendscript-wsl` and
`windows-window-focus` (pin the window the owner is watching before AE runs).
`guides/` are product content for the MCP client AI, not agent skills.

## Delegating to external agents

Builds and reviews go to Gemini (agy) or Pi models first, per the shared
`external-agents` skill. Here run the driver with
`AGY_ADD_DIRS=~/agent-config/skills/ae-extendscript-wsl` (agy
skips skill links that point outside the repo) and, only when the brief needs
live AE, `AGY_MCP_ALLOW=motion-mcp`. Brief agy builders to render one
frame per call at 512 px or less and compare with `image: false`: agy's MCP
client breaks on tool replies over about 1 MB. External agents never run
`test:ae:*`; review, verify in real AE and commit their work yourself.

## Verification

Every stage needs automatic, real AE 2026 (2027 too when it is the open one) and, where marked, owner checks
(`PLAN.md` §8). Fake-AE or typecheck success never proves AE behavior; say which
checks ran and which remain manual. Never commit renders, reference images,
audit logs, tokens, or `.aep` files containing owner content. Tag `stage-N` when
a checkpoint passes.
