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
const tests = await collect(resolve(root, "tests"));
if (tests.length === 0) throw new Error("No automated tests found.");
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const compiled = [];
for (const test of tests) {
  const name = relative(resolve(root, "tests"), test).split(sep).join("-").replace(/\.ts$/, ".cjs");
  const outfile = resolve(output, name);
  await build({
    entryPoints: [test],
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    outfile,
    sourcemap: "inline",
    legalComments: "none",
    external: ["esbuild"],
    loader: { ".md": "text" }
  });
  compiled.push(outfile);
}
const result = spawnSync(process.execPath, ["--test", "--test-timeout=60000", ...compiled], {
  cwd: root,
  stdio: "inherit"
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
