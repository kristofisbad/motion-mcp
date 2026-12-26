import assert from "node:assert/strict";
import { test } from "node:test";
import { cepExtensionPath, cepPickedImagePath } from "../../../apps/ae-panel/src/ui/cep-path";

test("cepExtensionPath strips the file:// scheme like CSInterface per platform", () => {
  // Windows: file:///C:/... loses the scheme and the third slash.
  assert.equal(
    cepExtensionPath("file:///C:/Program Files/Adobe/CEP/extensions/panel"),
    "C:/Program Files/Adobe/CEP/extensions/panel"
  );
  assert.equal(cepExtensionPath("file:///c:/ext"), "c:/ext");
  // macOS: file:///Users/... keeps the leading slash (only file:// is stripped);
  // the old code made this the relative path "Users/me/x" and require failed.
  assert.equal(cepExtensionPath("file:///Users/me/x"), "/Users/me/x");
  assert.equal(
    cepExtensionPath("file:///Applications/Adobe After Effects 2026"),
    "/Applications/Adobe After Effects 2026"
  );
  // A path without the scheme stays as is, UNC included.
  assert.equal(cepExtensionPath("C:/ext"), "C:/ext");
  assert.equal(cepExtensionPath("/Users/me/x"), "/Users/me/x");
  assert.equal(cepExtensionPath("\\\\server\\share\\panel"), "\\\\server\\share\\panel");
  assert.equal(cepExtensionPath("//server/share/panel"), "//server/share/panel");
  // file://host/... (UNC authority form) hits the else branch: file:// is stripped.
  assert.equal(cepExtensionPath("file://server/share/panel"), "server/share/panel");
});

test("cepExtensionPath decodes percent-encoded and accented paths", () => {
  assert.equal(
    cepExtensionPath("file:///C:/Users/me/App%20Data/panel"),
    "C:/Users/me/App Data/panel"
  );
  assert.equal(cepExtensionPath("file:///Users/me/My%20Panel/x"), "/Users/me/My Panel/x");
  assert.equal(cepExtensionPath("file:///Users/me/Caf%C3%A9/x"), "/Users/me/Café/x");
  assert.equal(cepExtensionPath("file:///C:/Users/me/Café/x"), "C:/Users/me/Café/x");
  assert.equal(cepExtensionPath("file:///Users/me/Café/x"), "/Users/me/Café/x");
});

test("cepPickedImagePath backslashifies only Windows paths", () => {
  // Windows drive paths and UNC paths keep working for the JSX host.
  assert.equal(cepPickedImagePath("C:/Users/me/img.png"), "C:\\Users\\me\\img.png");
  assert.equal(cepPickedImagePath("C:\\Users\\me\\img.png"), "C:\\Users\\me\\img.png");
  assert.equal(cepPickedImagePath("\\\\server\\share\\img.png"), "\\\\server\\share\\img.png");
  assert.equal(cepPickedImagePath("//server/share/img.png"), "\\\\server\\share\\img.png");
  // A macOS path keeps its slashes; the old code broke it into "\Users\me\img.png".
  assert.equal(cepPickedImagePath("/Users/me/img.png"), "/Users/me/img.png");
  assert.equal(cepPickedImagePath("/Users/me/My Image.png"), "/Users/me/My Image.png");
});
