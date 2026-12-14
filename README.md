# Motion MCP

Let any AI agent control Adobe After Effects safely.

Motion MCP is a local MCP server and After Effects panel. You describe
motion graphics to an MCP client such as Claude Code, Codex, or Gemini CLI.
The AI writes a structured plan, and this tool validates it and builds it in
After Effects as native, editable layers and keyframes. Each applied plan is
intended to be undone with a single Ctrl+Z.

**Development status:** the AE engine and the complete structured-plan layer have
passed their real-After-Effects checkpoints. Plans can create and animate text,
shapes, nulls and solids, edit existing layers (text/style, order, names,
parenting, timing, easing, fill/stroke), duplicate and remove owned layers, create
new comps, precompose layers, stagger layers in time and shift or rescale every
keyframe of a layer, each as one validated, undoable step. Built-in effects
(add, set, key, reorder, toggle, remove), adjustment layers, blend modes, layer
visibility and track mattes passed their real-AE checks in Stage 9b. They are
verified in real AE through native test suites and the installed panel.
Native nulls/solids create backing footage in the Project panel. Removing their
layers does not delete that footage; it may be shared elsewhere. Polygons and
paths stay native editable shape layers without backing footage. Custom paths
currently support one contour, up to 256 vertices and explicit relative tangents;
local coordinates and tangent offsets are limited to ±16000 pixels.
Retiming moves the layer and its animation together; trimming preserves keys
outside the visible interval. Reverse-time layers can be moved, but trimming
those layers is currently refused rather than approximated.
Fill and stroke edits target one specific item in a shape layer's contents: they
recolor or restyle it (color, opacity, stroke width), or add a new solid fill or
stroke at a chosen position, and can key fill/stroke colour over time. Only the
requested settings change. Shape gradients, expression-driven paint, and very
large shape layers (more than 256 content items) are refused rather than
guessed; use the Gradient Ramp or 4-Color Gradient effect for gradients.
Duplication creates a native, independently editable layer immediately above its
source. It preserves the original and shares backing footage or precomps; it does
not clone children or create duplicate Project-panel assets.
New comps are created empty in the Project panel's root folder without being
opened; settings must be given explicitly (size, frame rate, length up to 120
seconds). Precomposing moves the chosen layers into a new comp and gives them new
internal IDs; a layer can be precomposed only together with its parent and
children, and layers using track mattes are refused. Placing an existing comp
as a layer in another comp (`placeComp`) never modifies the source comp, and
plans can add or remove beat markers on comps and layers (`addMarkers`,
`removeOwnedMarkers`).
Owner actions (Stage 12) build the owner's own rigs in one plan step:
`autocarousel.create` (a 2D/3D AutoCarousel from four or more cards),
`cascade.create` (followers copy a leader's keyed animation with a delay) and
`proxrig.create` (layers react to a moving driver), bundled from the pinned
AutoCarousel, Cascade and ProxRig sources. Stage 14 added trim paths for
draw-on, rectangle roundness, keyed fill/stroke colours, text tracking and
justification, and built-in effects on scene elements.
The MCP server is usable from Claude Code. Checkpoints 0–5, 7 (scenes from
a prompt), 9 (recreating a scene from an image), 10 (token efficiency), 11
(chat panel), 12 (owner actions) and 14 (shape, text and effect features)
passed in real After Effects; Stage 8 (hardening: build check, cancel,
large-comp inspection, log retention and the uninstaller) is done, and the
chat panel inside AE works with your Claude subscription or an optional API
key (Anthropic, OpenAI, Mistral, Gemini, local servers, and more).
See [PLAN.md](PLAN.md) for scope and checkpoints.

## Requirements

- Windows 11 and Adobe After Effects 2026, the working version (2027 also
  works; the panel loads in AE 2024 or newer, but only 2026 and 2027 are
  tested)
- Node.js 22+ (Windows Node is also required when querying AE from WSL)
- Unsigned development CEP extensions enabled through
  `PlayerDebugMode=1` in `HKCU\Software\Adobe\CSXS.12`

## Development panel setup

From this repository:

```sh
npm ci
npm run build
npm run panel:install
```

In AE, open **Window → Extensions → Motion MCP**. Restart AE if the new
panel is not listed. The panel is a plain chat: the comp picker and New chat
at the top, your request at the bottom with **+** (attach a reference image,
the current frame or the selected layers, or insert a starter phrase) and one
settings pill for the account, model and thinking level. The settings menu also
includes an **Instructions** page to save custom rules (up to 4000 characters)
for new chats. Type `/` at the start of the prompt to open a filtered command
list for switching settings or attaching context. Each answer shows one
line of what the AI did (click it for the steps), the reply, and which layers
changed with the Ctrl+Z hint. A red line appears under the top bar only when
the connection fails. Chat works with an API key directly inside the panel (no
WSL needed) and also supports a native Claude Code install on Windows or macOS
(automatically detected, or overridden with `claudePath` in `settings.json`,
using the panel's loopback MCP HTTP endpoint) with Claude Code in WSL as a
fallback when installed. The installer
leaves other tools alone and does not change Adobe preferences or folder
permissions.

### AI-written expressions (off by default)

```sh
npm run settings -- expressions on    # or off; no argument prints the state
```

Writes `%APPDATA%\ae-motion-agent\settings.json` on Windows (or
`~/Library/Application Support/ae-motion-agent/settings.json` on macOS), next
to `api-key.json`, so the in-panel agent, HTTP endpoint and stdio MCP server
all read the same file. From WSL, `npm run settings` writes to the Windows
folder and copies an existing `~/.config/ae-motion-agent/settings.json` once if
no Windows file exists yet. Restart the MCP client or the panel chat
afterwards. While off, `setExpression` is refused and unlisted.

### Using an API key instead of the subscription

```sh
npm run panel:api-key          # choose provider, paste key (hidden), pick model
npm run panel:api-key -- --remove
```

Supports Anthropic, OpenAI, Mistral, Google Gemini, DeepSeek, xAI, Groq,
OpenRouter, Ollama, LM Studio, or another OpenAI-compatible server (local
servers must use `http://127.0.0.1` or `localhost`; remote servers use
`https://`). The API-key backend runs directly inside the panel (no WSL or
separate Node required). The config and key are stored in
`%APPDATA%\ae-motion-agent\api-key.json` on Windows (or
`~/Library/Application Support/ae-motion-agent/api-key.json` on macOS), never
in the repository, logs or panel files; from WSL, `npm run panel:api-key`
writes to the Windows folder, offers once to copy an existing
`~/.config/ae-motion-agent/api-key.json` if no Windows file exists yet, and
removes the old WSL key file afterwards so only one copy remains. Choose
**API key** in the panel's settings menu (without a native Claude Code install
or `agent.json`, API key is the only enabled backend). Requests are billed to
that key; switching between Subscription and API key starts a new chat.

You can check the connection without modifying your project:

```sh
npm run ae:query -- status
npm run ae:query -- inspectProject
npm run ae:query -- inspectComp
npm run ae:query -- inspectLayers
npm run ae:query -- listFonts '{"limit":10}'
npm run ae:query -- listEffects
```

`inspectComp` uses the active comp; `inspectLayers` uses its selected layers.
On WSL the launcher uses Windows Node to reach the local AE bridge. If Node is
not on the Windows PATH, set `AEMOTIONAGENT_WINDOWS_NODE` to its WSL executable
path. No bridge terminal needs to stay open: the AE panel starts it.

The command-line client is read-only; creation/animation currently uses the
developer-only typed core. For development tests, saying **“ready”** once is
enough permission; no empty or unsaved project is required. Tests leave existing
artwork alone and never save, close or reset your project. Native test runners
share one Windows session lease across projects: only one suite may run at a time.
Never remove another run's lease or launch an unguarded concurrent self-test.

Close the panel normally before installing an update; reopen it with the
matching build. If the bridge disconnects, reopen **Window → Extensions →
Motion MCP** and inspect again; never repeat an uncertain creation/edit.
A previous session's inspection is no longer valid after reopening/restarting.
If pairing fails, close older Motion MCP panels and reinstall; do not
remove another tool's extension.
Keep `.ae-motion-agent-token` private. Builds contain no pairing secrets.

## Use it from an MCP client

After the panel setup above, with After Effects open and the panel showing
**● Connected**, register the server once in your client. The command is the
same everywhere: `node <repo>/scripts/mcp-server.mjs` (run `npm run build`
first and again after updating the repository).

Claude Code:

```sh
claude mcp add motion-mcp -- node ~/after-effects/motion-mcp/scripts/mcp-server.mjs
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.motion-mcp]
command = "node"
args = ["/absolute/path/to/motion-mcp/scripts/mcp-server.mjs"]
```

Gemini CLI (`~/.gemini/settings.json`):

```json
{
  "mcpServers": {
    "motion-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/motion-mcp/scripts/mcp-server.mjs"]
    }
  }
}
```

Cursor (`~/.cursor/mcp.json`) uses the same `mcpServers` shape as Gemini CLI.
Only Claude Code has been verified end to end; the other clients use the same
stdio command and should work when they run inside WSL.

### Connect other MCP clients over HTTP

While After Effects is open with the panel showing **● Connected**, the panel
itself also serves the same MCP tools on loopback HTTP, so a client running on
Windows (or on the Mac itself) needs no repository clone and no separate Node
process:

```
http://127.0.0.1:38423/mcp
```

Clients running inside WSL cannot reach Windows `127.0.0.1` over NAT loopback
(use the WSL stdio route above for those).

Every request must carry the pairing token as a bearer token. The token is in
`pairing.json` next to the installed panel
(`%APPDATA%\Adobe\CEP\extensions\local.ae-motion-agent\pairing.json`):

```sh
claude mcp add --transport http motion-mcp http://127.0.0.1:38423/mcp \
  --header "Authorization: Bearer <token>"
```

The endpoint listens on `127.0.0.1` only, rejects other `Host`/`Origin`
values, caps request bodies, limits live sessions to 8 (closing idle sessions
after 30 minutes) and answers wrong or missing tokens with `401`. The stdio
server above keeps working unchanged.

Start a new session and ask for motion in plain language, for example "create
a 1080p 30 fps comp called Intro", "add HELLO in the center and slide it up over
15 frames", "give the card a white 6 px outline" or "stagger the selected layers
by 3 frames". The AI inspects the comp first and applies each request as one
step: **one Ctrl+Z in After Effects undoes it**. Try it on test comps first.
Comp settings, fonts and colors must be explicit, so the AI may ask or state the
defaults it used.

Tools: `ae_status`, `ae_capabilities`, `ae_inspect_comp` (pages comps above 200
layers), `ae_explain_comp` (hierarchy, keyed properties, expressions, effects,
masks, mattes and what plans cannot edit), `ae_list_comps` (find comps by name
or folder), `ae_inspect_layers` (including each key's easing and each effect's
parameter values and keys),
`ae_render_frame` (returns frames as images so the AI can check its work),
`ae_compare_frames` (compares a reference PNG/JPEG, given as a Windows path,
with a rendered frame: similarity, difference regions and a side-by-side
image),
`ae_build_scene` (a whole new comp from one SceneSpec: styles, layout, rigs,
images, named motion curves), `ae_list_fonts` (font families with their
styles; several candidates per query, `optima|gill sans`), `ae_list_effects` and
`ae_describe_effect` (built-in effects with parameter types, ranges and dropdown
items for the plan effect operations), `ae_apply_plan` (with `dryRun`; every applied plan also returns
structural `Check:` warnings) and `ae_undo_last` (explains the manual Ctrl+Z;
it never runs Undo). The server also offers the guides
[guides/using-motion-mcp.md](guides/using-motion-mcp.md) and
[guides/self-check.md](guides/self-check.md),
[guides/scene-building.md](guides/scene-building.md),
[guides/recreation-workflow.md](guides/recreation-workflow.md) (images, and
videos measured frame by frame),
[guides/owner-tools.md](guides/owner-tools.md) and
[guides/effects.md](guides/effects.md) as MCP resources and prompts.
Each session writes a JSONL audit log of tool calls and plan results to the
ignored `logs/audit/` folder; it never contains the pairing token. A session
file rolls over at 10 MB, and startup keeps the newest 100 files from the last
30 days. `npm run logs:clean` deletes all audit logs plus render and cancel
files in the Windows temp folder that are older than ten minutes.

### Cancelling a plan

Click **Cancel plan** in the panel, or cancel the tool call in your MCP client
(for example Esc in Claude Code). AE stops before its next operation and the
result reports `CANCELLED` with the first operation that did not run. What
already ran stays in the plan's single undo step, so one Ctrl+Z removes it.
A plan that finishes before the cancel arrives is not changed.

## Limits

One plan holds up to 300 operations and creates up to 100 layers; comps up to
1000 layers can be inspected (larger ones are refused); requests time out after
30 s (renders 120 s) with the outcome reported as unknown, never retried. Only
2D layers and the five transform properties, text, timing, order, parenting,
shape paint, built-in effects (at most 16 per layer, 64 effect operations
per plan), adjustment layers, blend modes, visibility and track mattes are
editable; 3D layers, expression-driven properties, third-party
effect parameters, mask/custom effect parameters and gradients are reported
but refused. The full table is in
[PLAN.md §4.2](PLAN.md).

## Updating and uninstalling

After `git pull`: `npm ci`, `npm run build`, `npm run panel:install`, reopen the
panel and restart your MCP client. Panel and server must run the same build;
otherwise the panel refuses the connection and `ae_status` says so.

To uninstall, close the panel and run `npm run panel:uninstall` (it removes only
this tool's CEP folder), then `claude mcp remove motion-mcp` or the
matching entry in your client's config.

## Troubleshooting

| Symptom                                              | What to do                                                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `ae_status` says `connected: false`                  | Open **Window → Extensions → Motion MCP** and wait for **● Connected**; follow the returned `recovery`.       |
| `PROTOCOL_MISMATCH` / "Build mismatch"               | `npm run build`, `npm run panel:install`, reopen the panel, restart the MCP client.                           |
| `AUTH_FAILED` / "Local pairing failed"               | Close older Motion MCP panels, run `npm run panel:install`, reopen the panel.                                 |
| `AE_BUSY`                                            | Close any AE dialog and wait for the running task; then ask again.                                            |
| `TIMEOUT` or `partialChanges: true`                  | Check AE for a dialog, then inspect. Never repeat the plan blindly; one Ctrl+Z reverts a partly applied plan. |
| `STALE_STATE` after AE or panel restart              | Expected: inspect again. Old layer IDs and revisions are invalid in a new session.                            |
| Panel not listed in Window → Extensions              | Check `PlayerDebugMode=1`, run `npm run panel:install`, restart AE.                                           |
| "Windows Node 22+ is required" when starting the MCP | Install Node 22+ on Windows or set `AEMOTIONAGENT_WINDOWS_NODE` to its WSL path.                              |

## Planned features

- Next work — current stage and order in [PLAN.md §9](PLAN.md): the Stage 16
  revert, then Stage 17 built-in operations (every common AE task in one
  validated step: stroke caps and dashes, masks, comp settings, text animators
  and more), then the template library
- A curated template library for good-looking motion (Stage 13)

No AI image or video generation is planned.
Development verification commands are in [AGENTS.md](AGENTS.md).
