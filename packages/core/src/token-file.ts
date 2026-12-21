import { readFileSync } from "node:fs";
import { isRecord } from "@motion-mcp/contracts";

// The pairing token from the repository's plain token file or a released
// panel's pairing.json. The caller validates the token's form.
export function readTokenFile(path: string): string {
  const text = readFileSync(path, "utf8").trim();
  if (!text.startsWith("{")) return text;
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw) || typeof raw.token !== "string") throw new Error("Invalid pairing file.");
  return raw.token;
}
