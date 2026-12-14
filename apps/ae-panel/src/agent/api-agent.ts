// API-key backend CLI entry (Stage 11-1, Stage 18 D37, Stage 19 D38): thin
// stdio wrapper over api-host.ts for tests and developers. Stream-json user
// messages on stdin, Claude Code style stream-json events on stdout.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { applyExpressionsArg } from "@motion-mcp/core";
import { parseUserLine, startApiAgent } from "./api-host";
import { describeError, listModelsForKeyFile } from "./api-session";

function flag(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1]! : null;
}
function emit(line: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(line) + "\n");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const keyFile = flag(args, "--key-file");
  if (args.includes("--list-models")) {
    const result = await listModelsForKeyFile(keyFile);
    emit(result as unknown as Record<string, unknown>);
    return;
  }
  applyExpressionsArg(args);
  const tokenFile = flag(args, "--token-file");
  const sessionsDir = flag(args, "--sessions");
  if (!keyFile || !tokenFile || !sessionsDir)
    throw new Error(
      "Usage: api-agent --key-file F --token-file F --sessions DIR [--model M] [--effort E] [--resume ID]"
    );
  const handle = startApiAgent({
    keyFile,
    tokenSupplier: () => readFileSync(tokenFile, "utf8").trim(),
    sessionsDir,
    auditDir: join(dirname(tokenFile), "logs", "audit"),
    model: flag(args, "--model"),
    effort: flag(args, "--effort"),
    resume: flag(args, "--resume"),
    emit,
    onError: (message) => process.stderr.write(message + "\n")
  });
  const input = createInterface({ input: process.stdin });
  input.on("line", (line) => {
    const text = parseUserLine(line);
    if (text) handle.send(text);
  });
  input.on("close", () => {
    void handle.stop().then(() => process.exit(0));
  });
  process.stdout.on("error", () => {
    void handle.stop().then(() => process.exit(0));
  });
  const code = await handle.ended;
  input.close();
  if (code !== 0) process.exitCode = code;
}

void main().catch((error: unknown) => {
  const message = describeError(error);
  emit({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    result: message
  });
  process.stderr.write(message + "\n");
  process.exitCode = 1;
});
