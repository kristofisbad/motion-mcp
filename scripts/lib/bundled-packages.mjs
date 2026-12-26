// Single source of the esbuild bundle targets. scripts/build.mjs builds them
// into dist/; tests/unit/setup/third-party-notices.test.ts replays them with
// metafile analysis (write: false), so the bundled-package list cannot drift
// between the build and the notices check.
import { build } from "esbuild";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

export const BUNDLE_TARGETS = [
  {
    name: "contracts",
    entry: "packages/contracts/src/index.ts",
    outfile: ".build/contracts.mjs",
    platform: "node",
    target: "node22",
    format: "esm"
  },
  {
    name: "panel-bridge",
    entry: "apps/ae-panel/src/bridge/embedded.ts",
    outfile: "dist/ae-panel/bridge/embedded.cjs",
    platform: "node",
    target: "node16",
    format: "cjs",
    // Stage 19 mcphttp: the bridge bundle now includes the MCP server, whose
    // guides are bundled as text like in the mcp-server/api-agent bundles.
    loader: { ".md": "text" },
    legalComments: "linked"
  },
  {
    name: "panel-agent-runner",
    entry: "apps/ae-panel/src/agent/runner.ts",
    outfile: "dist/ae-panel/agent/runner.cjs",
    platform: "node",
    target: "node16",
    format: "cjs",
    loader: { ".md": "text" },
    legalComments: "linked"
  },
  {
    name: "panel-ui",
    entry: "apps/ae-panel/src/ui/index.ts",
    outfile: "dist/ae-panel/ui.js",
    platform: "browser",
    target: "chrome99",
    format: "iife",
    legalComments: "linked"
  },
  {
    name: "mcp-server",
    entry: "apps/mcp-server/src/main.ts",
    outfile: "dist/mcp-server.cjs",
    platform: "node",
    target: "node22",
    format: "cjs",
    loader: { ".md": "text" },
    legalComments: "linked"
  },
  {
    name: "api-agent",
    entry: "apps/ae-panel/src/agent/api-agent.ts",
    outfile: "dist/api-agent.cjs",
    platform: "node",
    target: "node22",
    format: "cjs",
    loader: { ".md": "text" },
    legalComments: "linked"
  },
  {
    name: "query-client",
    entry: "scripts/ae/query-client.ts",
    outfile: "dist/query-client.cjs",
    platform: "node",
    target: "node22",
    format: "cjs",
    legalComments: "linked"
  }
];

// Licences allowed in a shipped bundle; the notices test refuses anything else.
export const ALLOWED_LICENSES = [
  "0BSD",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "MIT",
  // fast-sha256 (via the Anthropic SDK) is public-domain Unlicense.
  "Unlicense"
];

// Map one metafile input path to its package when it lives under node_modules.
function packageOfInput(input, root) {
  const parts = resolve(root, input).split(sep);
  const idx = parts.lastIndexOf("node_modules");
  if (idx < 0 || idx + 1 >= parts.length) return undefined;
  const first = parts[idx + 1];
  if (first.startsWith("@")) {
    if (idx + 2 >= parts.length) return undefined;
    return {
      name: first + "/" + parts[idx + 2],
      dir: parts.slice(0, idx + 3).join(sep)
    };
  }
  return { name: first, dir: parts.slice(0, idx + 2).join(sep) };
}

function licenseIdOf(manifest) {
  const license = manifest.license ?? manifest.licenses?.[0];
  if (typeof license === "string") return license;
  if (license && typeof license.type === "string") return license.type;
  return undefined;
}

async function licenseFileOf(dir) {
  for (const entry of await readdir(dir)) {
    if (/^licen[cs]e/i.test(entry)) return join(dir, entry);
  }
  return undefined;
}

// Every npm package whose files appear in the given esbuild metafiles.
export async function bundledPackages(root, metafiles) {
  const dirs = new Map();
  for (const metafile of metafiles) {
    for (const input of Object.keys(metafile.inputs)) {
      const found = packageOfInput(input, root);
      if (found && !dirs.has(found.name)) dirs.set(found.name, found.dir);
    }
  }
  const packages = [];
  for (const [name, dir] of dirs) {
    const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    const licenseFile = await licenseFileOf(dir);
    packages.push({
      name,
      version: manifest.version,
      license: licenseIdOf(manifest),
      licenseFile: licenseFile ? await readFile(licenseFile, "utf8") : undefined
    });
  }
  return packages.sort((a, b) => a.name.localeCompare(b.name));
}

// Replay the build targets without writing output and return their packages.
export async function collectBundledPackages(root) {
  const metafiles = [];
  for (const target of BUNDLE_TARGETS) {
    const result = await build({
      entryPoints: [resolve(root, target.entry)],
      bundle: true,
      write: false,
      metafile: true,
      absWorkingDir: root,
      platform: target.platform,
      target: target.target,
      format: target.format,
      loader: target.loader
    });
    metafiles.push(result.metafile);
  }
  return bundledPackages(root, metafiles);
}
