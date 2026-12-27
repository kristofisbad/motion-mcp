import type * as NodeFs from "node:fs";
import type * as NodePath from "node:path";

/** Saves a pasted reference picture and drops the ones older than a day. */
export function savePastedImage(
  fs: typeof NodeFs,
  path: typeof NodePath,
  folder: string,
  bytes: Uint8Array,
  extension: string
): string | null {
  try {
    fs.mkdirSync(folder, { recursive: true });
    for (const name of fs.readdirSync(folder)) {
      const old = path.join(folder, name);
      try {
        if (Date.now() - fs.statSync(old).mtimeMs > 86_400_000) fs.rmSync(old, { force: true });
      } catch {
        // A locked or read-only old picture must not stop the new one.
      }
    }
    const file = path.join(folder, "ref-" + Date.now().toString(36) + "." + extension);
    fs.writeFileSync(file, bytes);
    return file;
  } catch {
    return null;
  }
}
