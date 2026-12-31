# Motion MCP

Let any AI agent control Adobe After Effects safely.

Motion MCP is an After Effects panel and MCP server. You describe motion
graphics in the panel's chat or in an MCP client such as Claude Code, Codex,
Cursor or Gemini CLI. The AI writes a structured plan; Motion MCP validates it
and builds it in After Effects as native, editable layers and keyframes. Each
applied plan is one undo step: one Ctrl+Z reverts it. The AI never sends
scripts, and Motion MCP never saves, closes or overwrites your project.

**Status:** beta. Windows 11 with After Effects 2026 and 2027 is tested; the
panel loads in After Effects 2024 or newer. A macOS installer is available.

## What it can do

- Create comps, text, shapes, paths, nulls and solids, and animate them with
  keyframes, easing, staggering, trim paths and markers.
- Edit existing layers: text and style, order, names, parenting, timing,
  fill and stroke, duplicate, precompose, place comps, remove its own layers.
- Built-in effects (add, set, key, reorder, toggle, remove), adjustment
  layers, blend modes, visibility and track mattes.
- Build a whole scene from one description, and recreate a reference image
  or video frame by frame, checking its work with rendered frames.
- Ready-made rigs in one step: AutoCarousel (2D/3D card carousels), Cascade
  (followers repeat a leader's animation with a delay) and ProxRig (layers
  react to a moving driver).
- Save an animation you made as a template, approve it in the panel, and let
  the AI use it on other layers.
- Export a comp to an MP4 in the background, with progress and cancel.
- Copy your saved project as a checkpoint before risky work.
- Check the whole project for broken expressions, missing files and fonts, and
  things nothing uses.
- Duplicate a comp together with every comp inside it, so a new version can be
  changed without touching the original.
- Check its own motion: jumps, jitter, reading time and overlapping text.

No AI image or video generation: everything is native After Effects content.

## Install

1. Download the installer for your system from the
   [Releases](https://github.com/kristofisbad/motion-mcp/releases) page.
   - **Windows:** `Motion-MCP-<version>-Windows-Setup.exe`. The beta
     installer is not code-signed, so SmartScreen may warn: choose **More
     info → Run anyway**. It installs for your user only and needs no
     administrator rights.
   - **macOS:** `Motion-MCP-<version>-macOS.pkg`. The package is not
     signed: if macOS blocks it, open **System Settings → Privacy & Security**
     and choose **Open Anyway**. It installs for all users and asks for your
     password.
2. Restart After Effects and open **Window → Extensions → Motion MCP**.
3. Choose how the panel's chat reaches an AI model:
   - **API key:** paste a key in the panel (**⋯ → Account**, or type
     `/key`). Anthropic, OpenAI, Mistral, Google Gemini, DeepSeek, xAI, Groq,
     OpenRouter, Ollama, LM Studio and other OpenAI-compatible servers work.
     Requests are billed to that key.
   - **Claude plan:** runs the Claude Code installed on the same computer. If
     it is missing, **⋯ → Account → Claude plan** shows the install command and
     a **Check again** button.
   - **ChatGPT plan:** runs OpenAI's Codex app the same way. Install it from
     **⋯ → Account → ChatGPT plan**, then press **Sign in**: Codex opens its own
     sign-in page in your browser. The panel keeps this Codex apart from any
     other Codex you use, and it can only use the After Effects tools. Tested
     with Codex 0.155.1, but not yet with a chat on a paid ChatGPT plan.

The key and your settings are stored in your user data folder
(`%APPDATA%\ae-motion-agent` on Windows,
`~/Library/Application Support/ae-motion-agent` on macOS), never in the
panel files, so updates keep them.

To update, run the newer installer. To uninstall, use **Settings → Apps** on
Windows, or delete
`/Library/Application Support/Adobe/CEP/extensions/local.ae-motion-agent` on
macOS. Uninstalling leaves the user data folder in place.

## Using the panel

The panel is a plain chat: the comp picker, the **⋯** menu and New chat at the
top, your request at the bottom with **+** (attach a reference image, the
current frame or the selected layers) and one button for the model and how long
it thinks. The **⋯** menu holds what you set once: **Ask before applying**
(needs Claude Code on Windows or an API key; a small dot on **⋯** shows it is
on), **Allow expressions**, **Instructions** for your own rules (up to 4000
characters) added to new chats, **Skills** and **Account**. Type `/` at the
start of the prompt for a command list.

Ask in plain language, for example "create a 1080p 30 fps comp called
Intro", "add HELLO in the center and slide it up over 15 frames", "give the
card a white 6 px outline" or "stagger the selected layers by 3 frames". The
AI inspects the comp first and applies each request as one step. Each answer
shows what the AI did, the reply, and which layers changed. Try it on test
comps first. Comp settings, fonts and colors must be explicit, so the AI may
ask.

**Cancel plan** stops a running plan before its next operation; what already
ran stays in the plan's single undo step.

### Exporting a video

Ask for it in your own words: "export this comp", "export frames 0 to 100 in
high quality", "how far is the export?", "cancel the export". The MP4 renders in
the background through Adobe's own renderer, and After Effects stays usable.

- Save your project first (Ctrl+S). The export reads the saved file, so it stops
  and tells you when there are unsaved changes; it never saves for you.
- Files go to an `Exports` folder next to the project, or to a folder you name.
  A taken name gets a number: nothing is overwritten.
- Quality is small (5 Mbps), standard (15) or high (40). The whole comp is
  exported, not only the work area, unless you ask for a frame range.
- One export runs at a time. The comp's name must be unique in the project and
  have no apostrophe or quotation mark, which Adobe's renderer cannot handle.
- Windows only, with After Effects in English for now: the built-in MP4 presets
  have other names in other languages.

### Checkpoints

Say "make a checkpoint" or "show my checkpoints". A checkpoint is a dated copy of
your saved project file, in a `Checkpoints` folder next to it.

- Save your project first (Ctrl+S). With unsaved changes it stops and tells you,
  because the copy would miss them; it never saves for you.
- To go back, open a copy with File > Open Project, then use File > Save As to
  keep it outside the `Checkpoints` folder.
- The newest 10 are kept for each project. An older copy is removed only if it
  was never changed. Only the project file is copied, not your footage.

### Project check

Say "check my project". You get a list of broken expressions, missing files and
fonts, items nothing uses, layers with the same name in one comp, and the names
your expressions depend on (renaming those would break them).

- It only reports. Nothing is changed or deleted unless you ask for a fix.
- After Effects pauses for up to a few seconds at a time while it reads. A
  project with 1000 layers takes roughly 10 to 15 seconds.
- Expressions are tried at the first, middle and last frame of their layer, so
  one that fails only somewhere in between is missed.
- Missing fonts need After Effects 24.5 or newer.

### AI-written expressions (off by default)

Expressions are off unless you turn them on in the panel: **⋯ → Allow
expressions**. While off, the AI cannot write
expressions.

### Templates: your own animations

Animate a layer, select it and ask the AI to save the animation as a template.
It appears under **⋯ → Templates** as a draft: choose **Preview** to see it in a
demo comp, then **Approve**. From then on the AI can use it on other layers.
There are no ready-made templates. You can export a template as a file and
import one; an imported template also starts as a draft.

### Skills: your own know-how

A skill is a Markdown file with your rules for one kind of work, such as how
your lower thirds look. The AI sees each skill's name and description and reads
the file only when your request matches.

Open the **⋯** menu, choose **Skills**, then **Open folder**. The first time,
the folder holds an example (turned off) to copy:

```markdown
---
name: Lower thirds
description: Name and title bars for interviews
---

- Bar: 520 x 96, rounded 12, color #2458C6.
- It slides in from the left over 14 frames; the text follows 4 frames later.
```

Changes apply from your next message, and each skill has its own switch. Up to
20 skills of 32 KB each. Skills are text only: they cannot run code, and the
built-in safety rules win over them. Other MCP clients see the same skills
after they reconnect.

## Connect other MCP clients

While After Effects is open with the panel showing **● Connected**, the panel
serves the Motion MCP tools on loopback HTTP:

```
http://127.0.0.1:38423/mcp
```

Every request must carry the pairing token as a bearer token. The token is in
`pairing.json` in the user data folder (the panel creates it on first start).
Keep it private. For example, with Claude Code:

```sh
claude mcp add --transport http motion-mcp http://127.0.0.1:38423/mcp \
  --header "Authorization: Bearer <token>"
```

The endpoint listens on `127.0.0.1` only, rejects other `Host`/`Origin`
values, caps request bodies, allows 8 live sessions (closing idle ones after
30 minutes) and answers a wrong or missing token with `401`. Only Claude Code
has been verified end to end.

Tools: `ae_status`, `ae_capabilities`, `ae_list_comps`, `ae_list_items`,
`ae_inspect_comp`, `ae_inspect_layers`, `ae_explain_comp`, `ae_render_frame`,
`ae_compare_frames`, `ae_motion_graph` (value and speed curves),
`ae_analyze_motion` (your own timing and eases, measured from your comps),
`ae_build_scene`, `ae_list_fonts`, `ae_list_effects`,
`ae_describe_effect`, `ae_list_templates`, `ae_save_template`,
`ae_export_video` (start, progress, cancel),
`ae_checkpoint` (copy the saved project, list the copies),
`ae_check_project` (problems in the whole project),
`ae_apply_plan` (with `dryRun`) and `ae_undo_last`
(explains the manual Ctrl+Z; it never runs Undo). The server also offers the
[guides](guides/) as MCP resources and prompts.

## Limits

| Area         | Limit                                                                                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plans        | Up to 300 operations and 100 created layers per plan                                                                                                      |
| Inspection   | Comps up to 1000 layers (larger ones are refused); comps above 200 layers are paged                                                                       |
| Time         | Requests time out after 30 s, a rendered frame after 90 s by default (up to 300 s on request); a timed-out change is reported as unknown, never retried   |
| New comps    | Size, frame rate and length (up to 120 s) must be given                                                                                                   |
| Effects      | Built-in effects only, at most 16 per layer and 64 effect operations per plan; third-party effect parameters are reported but not edited                  |
| Paths        | One contour, up to 256 vertices, coordinates within ±16000 px                                                                                             |
| 3D layers    | Everything 2D layers take, plus the 3D switch, X/Y rotation, orientation and Z; cameras and lights can be created and edited, with lens and light options |
| Not edited   | Expression-driven properties, custom effect parameters and gradient colour stops are reported but refused (use the Gradient Ramp effect)                  |
| Precomposing | Layers go together with their parent and children; layers using track mattes are refused                                                                  |

Unsupported state is refused rather than approximated.

## Troubleshooting

| Symptom                                 | What to do                                                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Panel not listed in Window → Extensions | Restart After Effects after installing; reinstall if it is still missing.                                   |
| `ae_status` says `connected: false`     | Open **Window → Extensions → Motion MCP** and wait for **● Connected**; follow the returned `recovery`.     |
| The panel keeps losing the connection   | Read or attach `%APPDATA%\ae-motion-agent\logs\connection.log`: it names each loss and its cause.           |
| `AUTH_FAILED` / "Local pairing failed"  | Close older Motion MCP panels and reopen the panel; check the client's token against `pairing.json`.        |
| `PROTOCOL_MISMATCH` / "Build mismatch"  | Panel and server builds differ: update both, reopen the panel, restart the MCP client.                      |
| `AE_BUSY`                               | Close any After Effects dialog and wait for the running task; then ask again.                               |
| `TIMEOUT` or `partialChanges: true`     | Check After Effects for a dialog, then inspect again. Never repeat the plan blindly; one Ctrl+Z reverts it. |
| `STALE_STATE` after a restart           | Expected: inspect again. Old layer IDs and revisions are invalid in a new session.                          |

## Development

Building and the automatic checks run on Linux, macOS or Windows with Node.js
22+. Installing the panel and querying After Effects need Windows 11, natively
or through WSL (then with Windows Node too), and unsigned development
extensions enabled through `PlayerDebugMode=1` in
`HKCU\Software\Adobe\CSXS.12`. Remove a released install before installing
the development panel: both use the same extension ID.

```sh
npm ci
npm run build
npm run panel:install     # installs dist/ae-panel with a pairing token
npm run check             # typecheck, ES3 lint, formatting, build, tests
```

The development install writes `pairing.json` (from the ignored
`.ae-motion-agent-token`) and, for Claude Code in WSL, `agent.json` into the
panel folder; both win over the user data folder. Builds contain no pairing
secrets. Other commands:

```sh
npm run settings -- expressions on    # or off; no argument prints the state
npm run panel:api-key                 # choose provider, paste key, pick model
npm run panel:api-key -- --remove
npm run ae:query -- status            # read-only: inspectProject, inspectComp,
                                      # inspectLayers, listFonts, listEffects
npm run panel:uninstall               # removes only this tool's CEP folder
npm run package -- --target win       # signed release (needs ZXPSignCmd)
```

From WSL these write to the Windows user data folder. The stdio MCP server
for clients that run their own process is `node <repo>/scripts/mcp-server.mjs`
(`claude mcp add motion-mcp -- node /path/to/motion-mcp/scripts/mcp-server.mjs`;
Codex, Gemini CLI and Cursor take the same command). If Windows Node is not
on the Windows PATH, set `AEMOTIONAGENT_WINDOWS_NODE` to its WSL path. Each
MCP session writes a JSONL audit log (never the token) to the ignored
`logs/audit/`; `npm run logs:clean` deletes audit logs and old render files.

Releases are built by `.github/workflows/release.yml` when a `v<version>` tag
is pushed: it signs the extension with a fresh self-signed certificate on
Windows and macOS runners and attaches the installers to a draft release.

## License

[MIT](LICENSE). Bundled third-party packages are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
