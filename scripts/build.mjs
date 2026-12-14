// Bundling/copy pattern adapted from verified figma-to-ae 1e6e178.
import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  checkOwnerActionCollisions,
  copyOwnerActionFfx,
  loadOwnerActionBundles
} from "./owner-actions.mjs";

const root = resolve(import.meta.dirname, "..");
await rm(resolve(root, "dist"), { recursive: true, force: true });
await mkdir(resolve(root, ".build"), { recursive: true });
await build({
  entryPoints: [resolve(root, "packages/contracts/src/index.ts")],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  outfile: resolve(root, ".build/contracts.mjs")
});
const { HOST_CONTRACT, OWNER_ACTION_BUNDLES } = await import(
  pathToFileURL(resolve(root, ".build/contracts.mjs"))
);
const panel = resolve(root, "dist/ae-panel");
await mkdir(resolve(panel, "jsx"), { recursive: true });
await Promise.all([
  build({
    entryPoints: [resolve(root, "apps/ae-panel/src/bridge/embedded.ts")],
    bundle: true,
    platform: "node",
    target: "node16",
    format: "cjs",
    outfile: resolve(panel, "bridge/embedded.cjs"),
    // Stage 19 mcphttp: the bridge bundle now includes the MCP server, whose
    // guides are bundled as text like in the mcp-server/api-agent bundles.
    loader: { ".md": "text" },
    legalComments: "linked"
  }),
  build({
    entryPoints: [resolve(root, "apps/ae-panel/src/agent/runner.ts")],
    bundle: true,
    platform: "node",
    target: "node16",
    format: "cjs",
    outfile: resolve(panel, "agent/runner.cjs"),
    loader: { ".md": "text" },
    legalComments: "linked"
  }),
  build({
    entryPoints: [resolve(root, "apps/ae-panel/src/ui/index.ts")],
    bundle: true,
    platform: "browser",
    target: "chrome99",
    format: "iife",
    outfile: resolve(panel, "ui.js"),
    legalComments: "linked"
  }),
  build({
    entryPoints: [resolve(root, "apps/mcp-server/src/main.ts")],
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    outfile: resolve(root, "dist/mcp-server.cjs"),
    loader: { ".md": "text" },
    legalComments: "linked"
  }),
  build({
    entryPoints: [resolve(root, "apps/ae-panel/src/agent/api-agent.ts")],
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    outfile: resolve(root, "dist/api-agent.cjs"),
    loader: { ".md": "text" },
    legalComments: "linked"
  }),
  build({
    entryPoints: [resolve(root, "scripts/query-client.ts")],
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    outfile: resolve(root, "dist/query-client.cjs"),
    legalComments: "linked"
  })
]);
await cp(resolve(root, "apps/ae-panel/CSXS"), resolve(panel, "CSXS"), { recursive: true });
await cp(resolve(root, "apps/ae-panel/src/ui/index.html"), resolve(panel, "index.html"));
await cp(resolve(root, "apps/ae-panel/src/ui/panel.css"), resolve(panel, "panel.css"));
const host = await readFile(resolve(root, "apps/ae-panel/jsx/host.jsx"), "utf8");
const placeholder = "/* @HOST_CONTRACT@ */ {}";
if (host.split(placeholder).length !== 2)
  throw new Error("Host contract placeholder must occur exactly once.");
const ownerMarker = "/* @OWNER_ACTIONS@ */";
if (host.split(ownerMarker).length !== 2) throw new Error("Owner actions marker must occur once.");
const sync = process.argv.includes("--sync");
const { text: ownerActionsJsx, entries: ownerActionEntries } = await loadOwnerActionBundles(
  root,
  OWNER_ACTION_BUNDLES,
  { entries: true, sync }
);
const engineMarker = "/* @BATCH_ENGINE@ */";
if (host.split(engineMarker).length !== 2) throw new Error("Batch engine marker must occur once.");
const batchEngine = await readFile(resolve(root, "apps/ae-panel/jsx/batch.jsx"), "utf8");
checkOwnerActionCollisions(host, batchEngine, ownerActionEntries);
await copyOwnerActionFfx(root, OWNER_ACTION_BUNDLES, resolve(panel, "ffx"), { sync });
// Concatenate handwritten ES3 and trusted schema DATA, never transpile or eval JSX.
const builtHost = host
  .replace(ownerMarker, () => ownerActionsJsx)
  .replace(engineMarker, () => batchEngine)
  .replace(placeholder, () =>
    JSON.stringify(HOST_CONTRACT).replace(
      /[\u0080-\uffff]/g,
      (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")
    )
  );
if (/[^\x00-\x7f]/.test(builtHost)) throw new Error("Built host.jsx must be pure ASCII.");
await writeFile(resolve(panel, "jsx/host.jsx"), builtHost, "utf8");
process.stdout.write(
  "Built panel (node16/chrome99), ES3 host, Windows Node query client and MCP server. No tokens in build output.\n"
);
