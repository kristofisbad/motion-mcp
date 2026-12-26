import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  ALLOWED_LICENSES,
  collectBundledPackages,
  type BundledPackage
} from "../../../scripts/lib/bundled-packages.mjs";

// The test runner executes with the repository root as cwd.
const root = process.cwd();
const NOTICES = "THIRD_PARTY_NOTICES.md";

interface NoticeSection {
  name: string;
  version: string;
  license: string;
  body: string;
}

function parseNotices(text: string): NoticeSection[] {
  const sections: NoticeSection[] = [];
  for (const part of text.split(/^## /m).slice(1)) {
    const newline = part.indexOf("\n");
    const header = (newline === -1 ? part : part.slice(0, newline)).trim();
    const body = (newline === -1 ? "" : part.slice(newline + 1))
      .replace(/^\n/, "")
      .replace(/\s+$/, "");
    const match = /^(.+) (\S+) \((\S+)\)$/.exec(header);
    assert.ok(match, "Unparseable notice header: " + JSON.stringify(header));
    const [, name, version, license] = match;
    assert.ok(name !== undefined && version !== undefined && license !== undefined);
    sections.push({ name, version, license, body });
  }
  return sections;
}

test("every bundled package is listed in THIRD_PARTY_NOTICES.md with its licence text", async () => {
  const packages = await collectBundledPackages(root);
  assert.ok(packages.length > 0, "Expected at least one bundled npm package.");
  const notices = parseNotices(await readFile(NOTICES, "utf8"));
  const byName = new Map(notices.map((section) => [section.name, section]));
  for (const pkg of packages) {
    const section = byName.get(pkg.name);
    assert.ok(section, "Bundled package missing from " + NOTICES + ": " + pkg.name);
    assert.equal(section.version, pkg.version, pkg.name + " version mismatch");
    assert.equal(
      section.license,
      pkg.license,
      pkg.name + " licence id mismatch (notices say " + section.license + ")"
    );
    if (pkg.licenseFile !== undefined)
      assert.equal(
        section.body,
        pkg.licenseFile.replace(/\s+$/, ""),
        pkg.name + " licence text differs from its LICENSE file"
      );
    else assert.ok(section.body.length > 0, pkg.name + " has no licence text in " + NOTICES);
  }
  for (const section of notices)
    assert.ok(
      packages.some((pkg: BundledPackage) => pkg.name === section.name),
      "Stale notice for a package that is no longer bundled: " + section.name
    );
});

test("every bundled package has an allowed licence", async () => {
  const packages = await collectBundledPackages(root);
  const refused = packages.filter((pkg) => !ALLOWED_LICENSES.includes(pkg.license ?? ""));
  assert.deepEqual(
    refused.map((pkg) => pkg.name + " " + pkg.version + " (" + (pkg.license ?? "none") + ")"),
    [],
    "Bundled packages with a licence outside " +
      ALLOWED_LICENSES.join(", ") +
      " — refused, report to the owner:"
  );
});
