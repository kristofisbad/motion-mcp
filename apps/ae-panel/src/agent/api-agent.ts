// API-key backend entry (Stage 11-1, Stage 18 D37), run by Windows Node 22
// through scripts/api-agent.mjs: stream-json user messages on stdin, Claude
// Code style stream-json events on stdout. The MCP server runs in this process
// over an in-memory transport and reaches AE through the paired loopback
// bridge, like dist/mcp-server.cjs. The key is read from its file into the
// adapter only; it is never printed, logged or written anywhere else.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { AeBridgeClient, applyExpressionsArg, createAuditLog } from "@motion-mcp/core";
import { createAeMcpServer } from "../../../mcp-server/src/server";
import { createAnthropicApi } from "./api-anthropic";
import { createOpenAiApi } from "./api-openai";
import {
  createApiSession,
  describeError,
  listModelsForKeyFile,
  readKeyConfig,
  SESSION_ID,
  type ModelApi,
  type ToolHost
} from "./api-session";

function flag(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1]! : null;
}
function emit(line: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(line) + "\n");
}

let providerLabel = "The provider";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const keyFile = flag(args, "--key-file");
  if (args.includes("--list-models")) {
    const result = await listModelsForKeyFile(keyFile);
    emit(result as unknown as Record<string, unknown>);
    return;
  }
  // The WSL launcher read the owner's settings file and passes the result (D15).
  applyExpressionsArg(args);
  const tokenFile = flag(args, "--token-file");
  const sessionsDir = flag(args, "--sessions");
  if (!keyFile || !tokenFile || !sessionsDir)
    throw new Error(
      "Usage: api-agent --key-file F --token-file F --sessions DIR [--model M] [--effort E] [--resume ID]"
    );
  const config = readKeyConfig(keyFile);
  providerLabel = config.label;
  let api: ModelApi;
  if (config.api === "anthropic") {
    // Fixed endpoint and key: ANTHROPIC_BASE_URL or ANTHROPIC_AUTH_TOKEN in the
    // Windows environment must not redirect or replace the key.
    const client = new Anthropic({
      apiKey: config.key,
      authToken: null,
      baseURL: "https://api.anthropic.com"
    });
    api = createAnthropicApi(
      { stream: (params) => client.beta.messages.stream(params) },
      { defaultModel: config.model }
    );
  } else {
    api = createOpenAiApi(config);
  }
  const bridge = new AeBridgeClient({ token: () => readFileSync(tokenFile, "utf8").trim() });
  const resume = flag(args, "--resume");
  if (resume !== null && !SESSION_ID.test(resume)) throw new Error("Invalid session id.");
  const auditId = resume ?? randomUUID();
  const audit = createAuditLog(join(dirname(tokenFile), "logs", "audit"), auditId);
  const server = createAeMcpServer(bridge, {
    audit: audit.write,
    panelBuild: () => bridge.panelBuild
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const mcp = new Client({ name: "motion-mcp-panel", version: "1" });
  await mcp.connect(clientSide);
  const listed = await mcp.listTools();
  const host: ToolHost = {
    tools: listed.tools.map((tool) => ({
      name: tool.name,
      ...(tool.description ? { description: tool.description } : {}),
      inputSchema: tool.inputSchema as Record<string, unknown>
    })),
    instructions: mcp.getInstructions() ?? "",
    async call(name, input) {
      const reply = await mcp.callTool({ name, arguments: input });
      return {
        content: Array.isArray(reply.content) ? (reply.content as unknown[]) : [],
        isError: reply.isError === true
      };
    }
  };
  const session = createApiSession({
    api,
    host,
    sessionsDir,
    model: flag(args, "--model"),
    effort: flag(args, "--effort"),
    resume,
    emit
  });
  // One request at a time, in arrival order, like Claude Code's stdin queue.
  let queue = Promise.resolve();
  const input = createInterface({ input: process.stdin });
  input.on("line", (line) => {
    let text = "";
    try {
      const message = JSON.parse(line) as { type?: string; message?: { content?: unknown } };
      const blocks = Array.isArray(message.message?.content) ? message.message!.content : [];
      if (message.type === "user")
        text = (blocks as { type?: string; text?: unknown }[])
          .filter((block) => block.type === "text" && typeof block.text === "string")
          .map((block) => block.text as string)
          .join("\n")
          .trim();
    } catch {
      return;
    }
    if (text) queue = queue.then(() => session.send(text)).catch(() => undefined);
  });
  // History is saved at every consistent point, so the next start resumes.
  // Stop or a panel restart closes stdin: exit at once so no further API
  // request or tool call runs. A plan already sent to AE still completes there.
  input.on("close", () => process.exit(0));
  process.stdout.on("error", () => process.exit(0));
}
void main().catch((error: unknown) => {
  // Startup failures end the turn with a readable reason for the panel.
  const message = describeError(error, providerLabel);
  emit({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    result: message
  });
  process.stderr.write(message + "\n");
  process.exitCode = 1;
});
