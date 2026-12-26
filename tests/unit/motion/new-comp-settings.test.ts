import assert from "node:assert/strict";
import test from "node:test";
import { SERVER_INSTRUCTIONS } from "../../../apps/mcp-server/src/server";
import { PANEL_PROMPT } from "../../../apps/ae-panel/src/agent/runner";
import sceneGuide from "../../../guides/scene-building.md";
import usingGuide from "../../../guides/using-motion-mcp.md";

// Owner decision 2026-12-11: the AI asks for resolution, frame rate and
// duration before creating a comp instead of picking defaults.
test("every AI-facing text tells the AI to ask for new comp settings, never pick defaults", () => {
  assert.match(SERVER_INSTRUCTIONS, /ask for all three in one short question/);
  assert.match(SERVER_INSTRUCTIONS, /Do not pick defaults/);
  assert.match(PANEL_PROMPT, /ask the user for its resolution, frame rate and duration/);
  assert.match(sceneGuide, /never choose them yourself/);
  assert.match(usingGuide, /never pick defaults/);
  assert.doesNotMatch(sceneGuide, /1920×1080, 30 fps unless/);
});
