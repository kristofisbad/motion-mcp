// Bundling/copy pattern adapted from verified figma-to-ae 1e6e178.
import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BUNDLE_TARGETS, bundledPackages } from "./lib/bundled-packages.mjs";
import {
  checkOwnerActionCollisions,
  copyOwnerActionFfx,
  loadOwnerActionBundles
} from "./ae/owner-actions.mjs";

const root = resolve(import.meta.dirname, "..");
await rm(resolve(root, "dist"), { recursive: true, force: true });
await mkdir(resolve(root, ".build"), { recursive: true });
// The bundle targets live in scripts/lib/bundled-packages.mjs so the notices
// test replays the same set; metafile analysis feeds .build/bundled-packages.json.
const buildTarget = async (target) => {
  await mkdir(dirname(resolve(root, target.outfile)), { recursive: true });
  return build({
    entryPoints: [resolve(root, target.entry)],
    bundle: true,
    platform: target.platform,
    target: target.target,
    format: target.format,
    outfile: resolve(root, target.outfile),
    loader: target.loader,
    legalComments: target.legalComments,
    absWorkingDir: root,
    metafile: true
  });
};
// Contracts first: the host substitutes its data-only HOST_CONTRACT literal.
const contracts = await buildTarget(BUNDLE_TARGETS[0]);
const { HOST_CONTRACT, OWNER_ACTION_BUNDLES } = await import(
  pathToFileURL(resolve(root, BUNDLE_TARGETS[0].outfile))
);
const panel = resolve(root, "dist/ae-panel");
await mkdir(resolve(panel, "jsx"), { recursive: true });
const rest = await Promise.all(BUNDLE_TARGETS.slice(1).map(buildTarget));
const packages = await bundledPackages(root, [contracts.metafile, ...rest.map((r) => r.metafile)]);
await writeFile(
  resolve(root, ".build/bundled-packages.json"),
  JSON.stringify(packages, null, 2) + "\n",
  "utf8"
);
await cp(resolve(root, "apps/ae-panel/CSXS"), resolve(panel, "CSXS"), { recursive: true });
// The shipped panel carries the third-party notices for its bundled packages.
await cp(resolve(root, "THIRD_PARTY_NOTICES.md"), resolve(panel, "THIRD_PARTY_NOTICES.md"));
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
