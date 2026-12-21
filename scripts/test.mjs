import { build } from "esbuild";
import { mkdir, readdir, rm } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const output = resolve(root, ".build/tests");
async function collect(directory) {
  const files = [];
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, item.name);
    if (item.isDirectory()) files.push(...(await collect(path)));
    else if (item.name.endsWith(".test.ts")) files.push(path);
  }
  return files.sort();
}
// Optional name parts select test files: node scripts/test.mjs skills panel-chat
const wanted = process.argv.slice(2);
const tests = (await collect(resolve(root, "tests"))).filter(
  (path) => wanted.length === 0 || wanted.some((part) => path.includes(part))
);
if (tests.length === 0) throw new Error("No automated tests found.");
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const names = tests.map((test) =>
  relative(resolve(root, "tests"), test).split(sep).join("-").replace(/\.ts$/, "")
);
await build({
  entryPoints: tests.map((test, index) => ({ in: test, out: names[index] })),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outdir: output,
  outExtension: { ".js": ".cjs" },
  sourcemap: "inline",
  legalComments: "none",
  external: ["esbuild"],
  loader: { ".md": "text" }
});
const compiled = names.map((name) => resolve(output, name + ".cjs"));
const result = spawnSync(process.execPath, ["--test", "--test-timeout=60000", ...compiled], {
  cwd: root,
  stdio: "inherit"
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
