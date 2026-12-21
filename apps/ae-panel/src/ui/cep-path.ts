// Pure CEP path helpers (no DOM at import, so unit tests can import this
// module directly). CEP hands paths over as file:// URLs; Adobe's own
// CSInterface strips "file:///" on Windows and only "file://" on macOS.

/** True for a Windows path: a drive letter or a UNC prefix. */
function isWindowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || /^[\\/]{2}/.test(path);
}

/**
 * The extension folder as a filesystem path, from `__adobe_cep__.getSystemPath`.
 * "file:///" is stripped only when a drive letter follows (Windows
 * "file:///C:/..."); anything else with the scheme loses only "file://"
 * (macOS "file:///Users/..." keeps its leading slash). A path without the
 * scheme stays as is, UNC paths included. Percent-encoded characters are
 * decoded afterwards, as before.
 */
export function cepExtensionPath(raw: string): string {
  let path = raw;
  if (/^file:\/\/\/[A-Za-z]:/.test(path)) path = path.slice(8);
  else if (path.startsWith("file://")) path = path.slice(7);
  return decodeURI(path);
}

/**
 * A path from `showOpenDialogEx` for the JSX host: forward slashes become
 * backslashes on Windows paths only (drive letter or UNC); a macOS path keeps
 * its slashes.
 */
export function cepPickedImagePath(raw: string): string {
  return isWindowsPath(raw) ? raw.replace(/\//g, "\\") : raw;
}
