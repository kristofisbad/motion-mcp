import { randomBytes } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";

export async function localToken(path) {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 128)
      throw new Error("Invalid pairing file; it was not changed.");
    const token = (await readFile(path, "utf8")).trim();
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid pairing file; it was not changed.");
    return token;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const token = randomBytes(32).toString("hex");
    try {
      await writeFile(path, token + "\n", { mode: 0o600, flag: "wx" });
      return token;
    } catch (writeError) {
      if (writeError.code !== "EEXIST") throw writeError;
      return localToken(path);
    }
  }
}
