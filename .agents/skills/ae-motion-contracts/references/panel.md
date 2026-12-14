# Chat panel contract

## Runner and backends

- The agent runner is a panel module (`apps/ae-panel/src/agent/runner.ts`,
  bundled to `agent/runner.cjs` for CEP Node 16) that the panel UI loads in
  CEP's mixed context: no extra process or listening socket. It emits events
  for streamed text, tool activity, plan results (status, warnings, Ctrl+Z
  hint), render images, turn end and process exit.
- Startup: after `ensureBridge(pairing)` succeeds the UI also calls
  `ensureMcpHttp(pairing)`, so the panel serves the MCP tools on loopback HTTP
  (`http://127.0.0.1:38423/mcp`, pairing token as bearer, stateful sessions up
  to 8 with a shared tool gate; see runtime.md "MCP server") for Windows/macOS
  apps, and shuts it down with the bridge on unload (destroying tracked
  sockets and closing all sessions without waiting for keep-alive timers). If
  the endpoint cannot start, the chat and bridge keep working and the status
  line's detail says so.
- The installer (WSL) writes `agent.json` (WSL paths of Claude Code, an MCP
  config naming only this repo's server, and an empty working directory under
  `~/.cache/ae-motion-agent/agent`). At chat start, the panel first checks for a
  native Claude Code binary (`apps/ae-panel/src/agent/claude-detect.ts`,
  absolute paths only, no shell): `%USERPROFILE%\.local\bin\claude.exe` and
  `%LOCALAPPDATA%\Programs\claude\claude.exe` on Windows (never `.cmd`/`.bat`),
  or `~/.local/bin/claude`, `/opt/homebrew/bin/claude` and
  `/usr/local/bin/claude` on macOS. An optional `claudePath` in
  `userPaths().settingsFile` overrides detection and must be an absolute path to
  an existing file with the right executable name (`claude.exe` on Windows,
  `claude` on macOS). Choice order: native when detected, else WSL when
  `agent.json` has the WSL fields, else API-key backend only (Subscription
  disabled in the settings menu). Older `agent.json` files carrying unused
  `node`/`apiAgent` fields are still accepted on read; `nativeClaude` is never
  read from `agent.json`.
- Subscription backend: one long-lived Claude Code process per conversation
  (native binary spawned directly with `windowsHide` and `cwd` set to
  `userPaths().claudeWorkdir`, or WSL fallback `wsl.exe --cd <workdir> -e claude`,
  with `-p`, stream-json in and out, partial messages) with only this project's
  MCP server and only `mcp__motion-mcp__*` tools (no shell, file or web tools).
  On native runs, the panel requires its own loopback MCP HTTP endpoint
  (`http://127.0.0.1:38423/mcp`) to be running before starting (if the port was
  taken, subscription start fails with a short readable error while the API
  backend still works); each start prepares `claude-workdir/.claude/settings.json`
  with the same `claudeMdExcludes` and atomically writes `mcp.json` (0600 where
  honoured) in the user data folder with the pairing token from
  `readPairing(extensionPath)` (never on argv, in logs or in errors), keeping
  the server name `motion-mcp`. `PANEL_PROMPT`
  is the whole system prompt (`--system-prompt`); `--setting-sources project`
  loads no user settings or memory, and `--disable-slash-commands` drops
  skills (measured 2026-10-28: a first request fell from 15.1k to 8.0k
  tokens; the MCP server instructions still reach the model). Claude Code
  still reads `.claude/CLAUDE.md` in every parent folder (the user's home
  included), so the installer writes `<workdir>/.claude/settings.json` with
  `claudeMdExcludes` for every `CLAUDE.md` (2026-11-20: the home file had
  added ~4k tokens to every first request; first request now ~9.2k on Haiku).
  `PANEL_PROMPT` also lists every covered owner action with its params and
  defaults (`ownerActionsLine()`, generated from the contracts; a test keeps
  it complete) so the model needs no `ae_capabilities` call, names the
  situations that call for them (follow a leader, react to a layer passing
  near, carousel), says to apply plans without a dry run (`ae_apply_plan`
  validates first), and skips the self-check render after an owner action
  with no `Check:` warnings unless the user asks. Panel sessions cannot read
  MCP resources (`ReadMcpResourceTool` is not allowed), so guides reach the
  panel model only through this prompt and the server instructions. The prompt tells the model not to narrate tool
  calls (the activity line shows them); text it still writes right before a
  tool call becomes that step's note in the expanded list, never the reply. Replies are plain text: the prompt forbids Markdown and the
  panel drops `**bold**` markers and leading list markers (`plain`). Cancel stops the process and the next message resumes its session id.
- API-key backend (Stage 11-1 D10, Stage 18 D37, Stage 19 D38): runs in-process
  inside the panel's own CEP Node context (`api-host.ts` / `InPanelChild`, no
  `wsl.exe`, no separate Node, no repo path; `dist/api-agent.cjs` wraps the
  same `startApiAgent` for CLI/tests). `InPanelChild` exposes a
  `ChildProcess`-compatible stream-json handle (`stdin`/`stdout`/`stderr`,
  `kill()`, `killed`, `close`/`error`) so `runner.ts` keeps one event path.
  Paths come from `userPaths()` (`%APPDATA%\ae-motion-agent\api-key.json`,
  `…\settings.json`, `…\instructions.txt`, `…\model-caps.json`,
  `…\claude-workdir`, `…\api-sessions`, `…\logs\audit`;
  `~/Library/Application Support/ae-motion-agent` on macOS), the pairing token
  from `pairing.json` (`readPairing`), and
  expressions from `expressionsEnabled()` (reading `userPaths().settingsFile`).
  User instructions (`instructions.txt`, plain text, up to 4000 characters)
  are appended after `PANEL_PROMPT` under a fixed header stating that the
  built-in rules win on conflict (system prompt on API, `--append-system-prompt`
  on Claude Code). From WSL,
  `npm run panel:api-key` resolves `%APPDATA%`, writes atomically (`--remove`
  deletes it), offers once to copy an existing
  `~/.config/ae-motion-agent/api-key.json` when no Windows file exists yet, and
  removes the old WSL key files after saving; the key is never printed, logged,
  bundled or passed as a value. `listModels()` runs `listModelsForKeyFile`
  in-process on the user key file (same result shape, `validModelId` filtering,
  200 cap, 20 s `AbortController` + `setTimeout` timeout — no
  `AbortSignal.timeout`). Models
  are per backend: `AgentConfig.apiModel` (any `validModelId`; never read from
  agent.json) applies only on the API backend, `model` only to Claude Code, and
  switching backends keeps each choice. Usage also comes from a `message_delta`
  stream event (OpenAI-compatible providers report it only at the end): the
  larger of the two events is emitted, never a sum. `system/init`'s `provider`
  passes through on the `started` event. In chat mode the agent hosts
  `createAeMcpServer` over an in-memory MCP transport (same tools, server
  instructions appended to `PANEL_PROMPT`, audit log in `userPaths().auditDir`)
  and speaks Claude Code's stream-json subset (`system/init` with `provider`,
  `stream_event`, `assistant`, `user` tool results, `result`). The session loop
  (`api-session.ts`) talks to one `ModelApi` adapter:
  - Anthropic Messages (`api-anthropic.ts`): beta Messages stream, fixed base
    URL, `authToken: null` (env vars cannot redirect the key), and
    `dangerouslyAllowBrowser: true` (required in CEP's mixed context, D38),
    `PANEL_MODELS` (default key-file model or `claude-opus-5-5`),
    `output_config.effort` when chosen, `max_tokens` 32000, system + top-level
    cache breakpoints, `fallbacks: "default"` (`server-side-fallback-2026-07-01`)
    except on Haiku; strips `provider_data` from stored `tool_use` blocks before
    sending.
  - OpenAI-compatible Chat Completions (`api-openai.ts`): covers OpenAI,
    Mistral, Gemini, DeepSeek, xAI, Groq, OpenRouter, Ollama, LM Studio and
    custom https/loopback servers via `fetch` + SSE (Chromium 99 `fetch` in
    CEP). Accepts any `validModelId` (default from the key file; refuses if
    neither is set). Converts stored Anthropic-shaped schema-1 history per
    request: drops thinking blocks, maps tool call IDs deterministically to 9
    alphanumerics while storing original IDs, moves tool-result images into one
    trailing user message when `images` is true (or appends a text note when
    false), spreads and stores extra streamed tool-call fields (e.g. Gemini
    `extra_content`) as `provider_data`, removes top-level `$schema` from tool
    schemas, and sends `stream_options`, `reasoning_effort` (`low`/`medium`/
    `high`) and `maxTokensField` per preset. Emits Anthropic-shaped stream
    events (`message_start`, `content_block_start`, `text_delta`,
    `message_delta` usage). Retries 429/5xx/network errors up to twice before
    data streams (1 s / 3 s or `retry-after` ≤ 20 s), aborts on 120 s stream
    silence, and redacts the key from all errors.
    Tool calls run one by one; invalid-JSON tool arguments are stored with
    `input: {}` and answered with an `is_error` result without running; a
    request stops after 40 tool rounds. The conversation is saved after every
    consistent step (first before `init`) and resumed by id; a missing file
    resumes empty. A dangling `tool_use` is answered with an `is_error` result
    and never run. Stop reasons other than `end_turn`, `stop_sequence` and
    `tool_use` end the turn with an error; an empty assistant turn is not
    stored. Stop calls `kill()`, which aborts an `AbortSignal` threaded through
    `createApiSession`, `api-openai.ts` (`fetch`) and `api-anthropic.ts` (SDK
    stream), checked before every model request and tool call; history is saved
    at the consistent point, then `close` is emitted (a plan already sent to AE
    may still complete there). Sessions older than 14 days are pruned on start.
    Errors name the provider label (`describeError`: 401/403 names
    `panel:api-key`, 402, 404, 429, 5xx/529, connection); no request headers or
    key reach the panel. Switching backend starts a new conversation
    (`setBackend`).
- Models: Opus 5.5, Sonnet 5.5 and Haiku 5.5 run at every thinking level
  (low–max, verified 2026-10-28). Fable 5.1 needs usage credits on the owner's
  subscription; Claude Code then ends the turn with an error the panel shows.
  Claude Code streams thinking blocks without their text.
- Activity: the runner turns stream starts into `activity` events (message
  start and thinking → thinking, text → writing, tool_use → the tool being
  written). Each AI turn has one activity line (see Layout) that shows the
  live status ("Starting…", "Thinking…", "Writing…", "Writing the plan…",
  "Applying in After Effects…") with elapsed seconds from 3 s on, and becomes
  the turn's summary when it ends.
- One conversation at a time; cancel stops the current turn without replaying
  any plan; every applied plan stays one Ctrl+Z; the audit log records panel
  sessions like any client.

## Design (approved mock-ups, 2026-10-27)

hairlines `rgba(255,255,255,.08)`, text `#e9ebef`/`#8d93a0`, deep blue
accent `#2458c6`, green `#8ccb7a`, yellow `#ecc653`, red `#e5676c`;
Segoe UI 12 px; pills and 16 px rounded cards in the style of the
owner's Dribbble reference (shot 26918673).

- **Icons.** Regular Phosphor (MIT) everywhere except Material Symbols
  Rounded (Apache-2.0) for the comp pill and "Animate in"; vendored as
  constant inline SVG strings with their licences, never fetched.
- **Layout.** See "Decluttered layout (11-1b)" below; it replaced the
  2026-10-27 top bar, start screen, composer and conversation design.
- **Host read.** Current frame and selected layers come from a new
  read-only host method `panelContext` (active comp ID and name, current
  frame, selected layer IDs and names in click order), called by the panel
  only while no bridge request is in flight.

## Decluttered layout (11-1b, owner-approved mock-ups 2026-11-18)

- **Top bar.** Comp pill (Active comp or a comp from `listComps`; a chosen
  comp is named in the request text with its ID) and the New chat button
  (Phosphor NotePencil) only; the `#cancel` "Cancel plan" pill appears only
  while a host plan runs. From 40k context tokens (stream `message_start`
  usage: input plus cache read and creation) a small amber dot sits on New
  chat and its label becomes "New chat (long chat: each message costs
  more)"; a new chat clears it. `#status` stays `role="status"` but is
  visually hidden unless its kind is `error` ("● Disconnected" included),
  then it shows as one red line under the top bar.
- **Start screen.** Only "What should move in <comp>?"; it gives way to the
  conversation on the first request and returns with a new chat.
- **Composer card.** Text field; a row with **+**, one settings pill and a
  round white send button that turns into Stop while working. **+** attaches
  a reference image (CEP file dialog; its Windows path is named for
  `ae_compare_frames`), the current frame or the selected layers (named by
  ID and name), and below a hairline inserts a starter phrase (Animate in,
  Add an effect, Build a scene, Recreate an image, Render a frame).
- **Settings pill and menu.** The pill reads "<Model> · <Level>" (model short
  name, else the model the assistant reports, else "Default", or "No key" on a
  standalone install with no key; no level when none is chosen or the model has
  no thinking levels) with a key icon while the API-key backend is on. On the
  API-key backend of a non-Anthropic provider the model name is the id's part
  after the last "/", cut to 24 characters with "…". Its menu opens a compact
  four-row drill-in list (Backend, Model, Thinking, Instructions) where each row
  shows its current value and opens its page in place with a back arrow:
  - **Backend**: "Subscription | API key" segmented control (Subscription
    disabled without a detected native Claude Code or a valid `agent.json`;
    the page header shows a one-word `Native` or `WSL` hint while Subscription
    is active; switching clears a non-empty thread)
    and, on API key, the key form (provider picker, server URL for custom
    servers, masked key field that never shows a saved key, inline Remove
    confirm, and Save which writes `userPaths().keyFile` atomically and calls
    `listModels` to verify). A standalone install with no key shows the key form
    on the start screen and disables sending until a key is saved.
  - **Model**: the four Claude models on Subscription / Anthropic, else
    `listModels` (key-file default first; loading/error/empty disabled items).
  - **Thinking**: per-model levels from `thinkingLevelsForModel` (Anthropic
    Claude: Low–Max; OpenAI o-series / gpt-5* and Gemini 2.5+/3: Low–High;
    Mistral Magistral: On/Off; known non-thinking models: none; unknown models:
    Low–High once until a 400 rejection records `"none"` in `model-caps.json`).
    When none, the row reads "Not supported by this model" and is disabled.
  - **Instructions**: On/Off; opens a 4000-char text box with counter, Clear,
    and Save.
    Every control is disabled while busy; choices close the menu; menus float
    above the card, Escape and outside clicks close them.
- **Slash commands.** Typing `/` at the start of the prompt opens a filtered
  command list (`/model`, `/thinking`, `/key`, `/backend`, `/instructions`,
  `/comp`, `/frame`, `/layers`, `/new`); arrows/Enter/Tab pick, Esc closes,
  `/thinking ` lists the model's levels, and unknown text sends normally.
- **Conversation.** User messages as right-aligned bubbles. Per AI turn one
  grey activity line: live status while working; at the end a collapsed
  summary from the tool results ("Inspected, applied 1 plan, checked 1
  frame"; a partial plan counts as applied) with a chevron (`aria-expanded`)
  that opens the step list with plan warnings (yellow) and render
  thumbnails, which appear nowhere else. A failed step turns the line red,
  names that step and starts expanded. Then the reply, then one footer:
  "Changed <names> · Ctrl+Z to undo" ("Ctrl+Z ×N" for the turn's applied plans
  plus scene plans; "Changed N layers" until names resolve). No turn without
  tools gets an activity line; no change and no undo step, no footer.
- **Paste/drop.** A pasted or dropped PNG/JPEG (≤ 50 MB) is saved by CEP Node
  to `%TEMP%/ae-motion-agent-refs/ref-<time>.<ext>` (files older than a day
  are deleted on the next save) and attached as the reference with a
  thumbnail; the request names its Windows path for `ae_compare_frames`.
- **Changed names.** Created or changed layer IDs from the turn's plan and
  scene results are merged; after the turn, when AE is idle, the panel reads
  names with `inspectComp` and shows up to five as links (+N more,
  "(new)" for created). A link calls host `selectLayers {compId, layerIds}`:
  opens the comp in the viewer if it is not active and selects exactly those
  live layers. It opens no undo group and changes no project data; it is
  marked `mutates` so the read-only `ae:query` client refuses it.
- **Undo.** `PANEL_PROMPT` tells the AI not to repeat the footer's Ctrl+Z
  hint.
- **Non-goals (owner: no bloat).** No settings screen, history, thumbnails or
  quick actions.
