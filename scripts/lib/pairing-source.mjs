// Which pairing file the developer clients (MCP server, ae:query) use: a
// development install pairs with the repository token, a released panel with
// the per-user pairing.json it created itself (no pairing.json in its
// extension folder). Returns a path only; the file's content is never printed.
import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";
import { joinUserDataFile, resolveUserDataDir } from "./user-data-path.mjs";

export function pairingSource(
  repoToken,
  { userDataDir = resolveUserDataDir(), exists = existsSync } = {}
) {
  const path = /^[A-Za-z]:[\\/]/.test(userDataDir) ? win32 : posix;
  const extension = path.join(
    path.dirname(userDataDir),
    "Adobe/CEP/extensions/local.ae-motion-agent"
  );
  const userFile = joinUserDataFile(userDataDir, "pairing.json");
  if (
    exists(path.join(extension, "CSXS")) &&
    !exists(path.join(extension, "pairing.json")) &&
    exists(userFile)
  )
    return userFile;
  if (!exists(repoToken))
    throw new Error(
      "No paired panel found. Install a release and open its panel once, or run npm run panel:install."
    );
  return repoToken;
}
