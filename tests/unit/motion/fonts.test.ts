import assert from "node:assert/strict";
import { test } from "node:test";
import { searchFonts, type InstalledFont } from "@motion-mcp/core";

const font = (postScriptName: string, familyName: string, styleName: string): InstalledFont => ({
  postScriptName,
  familyName,
  styleName
});
const installed = [
  font("Inter-Regular", "Inter", "Regular"),
  font("Inter-Bold", "Inter", "Bold"),
  font("Marcellus-Regular", "Marcellus", "Regular"),
  font("GillSans-Light", "Gill Sans", "Light"),
  font("Montserrat-Black", "Montserrat", "Black")
];

test("fonts group by family with exact PostScript names per style", () => {
  const all = searchFonts(installed, undefined, 30);
  assert.equal(all.totalFamilies, 4);
  assert.deepEqual(all.families[1], {
    family: "Inter",
    styles: { Regular: "Inter-Regular", Bold: "Inter-Bold" }
  });
});

test("one query checks several candidates, ignoring case, spaces and hyphens", () => {
  const found = searchFonts(installed, "optima|MARCELLUS|gill sans", 30);
  assert.deepEqual(
    found.families.map((family) => family.family),
    ["Gill Sans", "Marcellus"]
  );
  assert.equal(found.suggestions, undefined);
  assert.deepEqual(searchFonts(installed, "inter-bold", 30).families[0]!.family, "Inter");
});

test("no match suggests similar family names; limit counts families", () => {
  const none = searchFonts(installed, "Montserat Alternates", 30);
  assert.equal(none.matched, 0);
  assert.equal(none.suggestions![0], "Montserrat");
  assert.equal(searchFonts(installed, undefined, 2).families.length, 2);
});
