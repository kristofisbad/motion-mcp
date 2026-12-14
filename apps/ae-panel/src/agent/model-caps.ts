// Per-user remembered model capabilities (Stage 19): records when an unknown
// model rejects the thinking parameter so the panel stops offering it.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { userPaths } from "@motion-mcp/core";
import type { ModelCaps } from "./thinking";

interface StoredCaps {
  schemaVersion: 1;
  caps: ModelCaps;
}

export function readModelCaps(filePath: string = userPaths().modelCapsFile): ModelCaps {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredCaps> | null;
    if (!parsed || typeof parsed !== "object" || parsed.schemaVersion !== 1 || !parsed.caps)
      return {};
    const out: ModelCaps = {};
    for (const [provider, models] of Object.entries(parsed.caps)) {
      if (!models || typeof models !== "object") continue;
      const entry: Record<string, "none"> = {};
      for (const [model, val] of Object.entries(models)) {
        if (val === "none") entry[model] = "none";
      }
      if (Object.keys(entry).length > 0) out[provider] = entry;
    }
    return out;
  } catch {
    return {};
  }
}

export function recordModelNoThinking(
  provider: string,
  model: string,
  filePath: string = userPaths().modelCapsFile
): void {
  const caps = readModelCaps(filePath);
  const next: ModelCaps = {
    ...caps,
    [provider]: { ...(caps[provider] ?? {}), [model]: "none" }
  };
  mkdirSync(dirname(filePath), { recursive: true });
  const body: StoredCaps = { schemaVersion: 1, caps: next };
  const tmp = filePath + ".tmp";
  writeFileSync(tmp, JSON.stringify(body, null, 2) + "\n", "utf8");
  renameSync(tmp, filePath);
}
