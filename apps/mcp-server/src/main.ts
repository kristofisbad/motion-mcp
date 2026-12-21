// Windows Node entry (D1): stdio MCP server -> paired loopback bridge. The token
// comes from a private file path, never a command-line value or log line. The
// session audit log goes to the ignored logs/audit folder beside the token.
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  AeBridgeClient,
  applyExpressionsArg,
  createAuditLog,
  readTokenFile
} from "@motion-mcp/core";
import { createAeMcpServer } from "./server";

async function main(): Promise<void> {
  const tokenFile = process.argv[2];
  if (tokenFile === undefined)
    throw new Error("Usage: mcp-server <pairing-token-file> [--expressions|--expressions=off]");
  // The WSL launcher read the owner's settings file and passes the result (D15).
  applyExpressionsArg(process.argv.slice(2));
  const client = new AeBridgeClient({ token: () => readTokenFile(tokenFile) });
  const audit = createAuditLog(join(dirname(tokenFile), "logs", "audit"), randomUUID());
  const server = createAeMcpServer(client, {
    audit: audit.write,
    panelBuild: () => client.panelBuild
  });
  server.onclose = () => void client.close();
  await server.connect(new StdioServerTransport());
  // The client is gone when stdin ends (Claude Code stopped, a panel chat
  // ended, the WSL launcher was killed): exit instead of lingering with an
  // open bridge connection.
  process.stdin.on("end", () => process.exit(0));
  process.stdin.on("close", () => process.exit(0));
}
void main().catch((error: unknown) => {
  // stdout carries the MCP protocol; report startup failures on stderr only.
  process.stderr.write((error instanceof Error ? error.message : "MCP server failed.") + "\n");
  process.exitCode = 1;
});
