// Builds the Stage 4 S4 fixture comp in the open AE project: ordinary plans
// through the production stdio MCP server, then a test-only native harness for
// effects/expression/adjustment/selection. Never saves, resets or closes anything.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { S4_COMP, S4_LAYERS } from "../../tests/fixtures/s4-fixture.mjs";
import { requireRunningAe } from "./ae-session.mjs";

requireRunningAe(); // Refuses unless exactly one AE is open, so the MCP steps and the selftest hit the same AE.

const root = resolve(import.meta.dirname, "../..");
if (process.argv[2] !== "--owner-ready")
  throw new Error("Pass --owner-ready once the owner said ready; the fixture uses only new comps.");
const local = resolve(root, ".local/stage-4");
mkdirSync(local, { recursive: true });
const client = new Client({ name: "s4-fixture", version: "1" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [resolve(root, "scripts/mcp-server.mjs")],
    cwd: root
  })
);
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const data = JSON.parse(result.content[0].text);
  if (result.isError) throw new Error(name + " refused: " + JSON.stringify(data.error ?? data));
  return data;
}
const plan = (target, intent, operations) => ({
  plan: { schemaVersion: 1, target, intent, assumptions: [], operations }
});
let fixture;
try {
  const status = await call("ae_status");
  const comp = await call(
    "ae_apply_plan",
    plan({ project: true, expectRevision: status.projectRevision }, "S4 fixture comp", [S4_COMP])
  );
  const compId = comp.data.createdCompRefs.s4;
  const inspected = await call("ae_inspect_comp", { compId });
  const layers = await call(
    "ae_apply_plan",
    plan({ compId, expectRevision: inspected.revision }, "S4 fixture layers", S4_LAYERS)
  );
  fixture = { compId, layers: layers.data.createdRefs };
} finally {
  await client.close();
}
const harness = readFileSync(resolve(root, "tests/host/S4Fixture-SelfTest.jsx"), "utf8");
const marker = "/* @S4_FIXTURE@ */ {}";
if (harness.split(marker).length !== 2) throw new Error("Expected one S4 fixture marker.");
writeFileSync(
  resolve(local, "S4Fixture-SelfTest.jsx"),
  harness.replace(marker, () => JSON.stringify(fixture))
);
const run = spawnSync(
  process.execPath,
  [
    resolve(root, ".agents/skills/ae-extendscript-wsl/scripts/run-ae-selftest.mjs"),
    "--timeout",
    "60",
    resolve(local, "S4Fixture-SelfTest.jsx")
  ],
  { cwd: root, encoding: "utf8" }
);
process.stdout.write(run.stdout + run.stderr);
writeFileSync(resolve(local, "s4-fixture.json"), JSON.stringify(fixture, null, 2) + "\n");
if (run.status !== 0) throw new Error("S4 fixture finishing harness failed.");
process.stdout.write("S4 fixture comp " + fixture.compId + " ready.\n");
