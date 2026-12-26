import { runAeOwnerActionSuite } from "./run-ae-owner-action.mjs";

await runAeOwnerActionSuite({
  sessionName: "motion-mcp-cascade",
  actionId: "cascade.create",
  selftestFile: "tests/host/Cascade-SelfTest.jsx",
  logFile: ".local/stage-12/cascade-last.log",
  copyFfx: false
});
