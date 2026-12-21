import { MCP_HTTP_PORT, type AgentError } from "@motion-mcp/contracts";

export class MotionAgentError extends Error {
  readonly detail: AgentError;
  constructor(detail: AgentError) {
    super(detail.message);
    this.name = "MotionAgentError";
    this.detail = detail;
  }
}
export const MISMATCH_HINT =
  "Update the older side: a repository MCP client — rebuild and restart the MCP client; a repository panel — rebuild, npm run panel:install, reopen the panel. Or connect the MCP client to the panel's own HTTP endpoint (the panel's status line shows it as \"MCP HTTP http://127.0.0.1:" +
  MCP_HTTP_PORT +
  '/mcp"), which never mismatches.';
export const AE_NOT_CONNECTED_HINT =
  "Open Window > Extensions > Motion MCP in After Effects (the panel hosts the bridge); keep it docked so it opens with AE.";
