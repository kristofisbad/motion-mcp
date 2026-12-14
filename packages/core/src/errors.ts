import { type AgentError } from "@motion-mcp/contracts";

export class MotionAgentError extends Error {
  readonly detail: AgentError;
  constructor(detail: AgentError) {
    super(detail.message);
    this.name = "MotionAgentError";
    this.detail = detail;
  }
}
export const MISMATCH_HINT =
  "Panel and MCP server builds differ. Reinstall the Motion MCP panel and reopen it in After Effects, then restart the MCP client.";
export const AE_NOT_CONNECTED_HINT =
  "Open Window > Extensions > Motion MCP in After Effects (the panel hosts the bridge); keep it docked so it opens with AE.";
