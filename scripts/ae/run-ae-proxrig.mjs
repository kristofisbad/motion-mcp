import { runAeOwnerActionSuite } from "./run-ae-owner-action.mjs";

await runAeOwnerActionSuite({
  sessionName: "motion-mcp-proxrig",
  actionId: "proxrig.create",
  selftestFile: "tests/host/ProxRig-SelfTest.jsx",
  logFile: ".local/stage-12/proxrig-last.log",
  copyFfx: false
});
