import assert from "node:assert/strict";
import { test } from "node:test";
import { MotionAgentError } from "@motion-mcp/core";
import { previewTemplateInAe } from "../../../apps/ae-panel/src/bridge/embedded";

// No bridge is started in this file, so the panel's own bridge is down.
test("previewTemplateInAe refuses with the not-connected text while the bridge is down", async () => {
  await assert.rejects(
    previewTemplateInAe("pop-in"),
    (error: unknown) =>
      error instanceof MotionAgentError &&
      error.detail.code === "AE_NOT_CONNECTED" &&
      error.message === "The panel's own bridge is not running."
  );
});
