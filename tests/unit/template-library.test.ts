import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TemplateFile } from "@motion-mcp/contracts";
import {
  LIBRARY_LIMITS,
  TemplateLibraryError,
  approveTemplate,
  deleteTemplate,
  exportTemplate,
  importTemplate,
  listLibraryTemplates,
  readLibraryTemplate,
  saveDraftTemplate,
  templateIdFrom,
  usableTemplates
} from "@motion-mcp/core";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "motion-mcp-library-test-"));
}

function validTemplate(id = "test-template"): TemplateFile {
  return {
    template: 1,
    id,
    version: 1,
    name: "Test template",
    category: "entrance",
    summary: "A test template",
    description: "A valid test template for the library tests.",
    targets: { type: "any", min: 1, max: 4 },
    anchor: "in",
    params: [],
    let: [],
    steps: [
      {
        repeat: "targets",
        do: [
          {
            op: "setKeyframes",
            layer: "target",
            property: "opacity",
            keys: [
              { frame: "=t", value: 0, ease: "linear" },
              { frame: "=t + 4", value: "=o", ease: "linear" }
            ]
          }
        ]
      }
    ],
    status: "draft"
  };
}

function withDir(run: (dir: string) => void): void {
  const dir = tempDir();
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("saveDraftTemplate writes a draft file and lists it, drafts stay out of the usable set", () => {
  withDir((dir) => {
    saveDraftTemplate(validTemplate(), { dir });
    const listed = listLibraryTemplates({ dir });
    assert.equal(listed.length, 1);
    assert.equal(listed[0]!.id, "test-template");
    assert.equal(listed[0]!.status, "draft");
    assert.equal(listed[0]!.problem, null);
    assert.deepEqual(usableTemplates({ dir }), []);
    assert.deepEqual(
      usableTemplates({ dir }, { includeDrafts: true }).map((template) => template.id),
      ["test-template"]
    );
    // The file on disk is the draft, named after the id.
    const onDisk = JSON.parse(
      readFileSync(join(dir, "test-template.json"), "utf8")
    ) as TemplateFile;
    assert.equal(onDisk.status, "draft");
    assert.equal(onDisk.approvedAt, undefined);
    assert.equal(readLibraryTemplate("test-template", { dir })?.id, "test-template");
    assert.equal(readLibraryTemplate("missing", { dir }), null);
  });
});

test("saveDraftTemplate refuses a taken id or name, an invalid template and a reserved file name", () => {
  withDir((dir) => {
    saveDraftTemplate(validTemplate(), { dir });
    // Same id.
    assert.throws(
      () => saveDraftTemplate(validTemplate(), { dir }),
      (error: unknown) =>
        error instanceof TemplateLibraryError &&
        /already have a template called/.test(error.message)
    );
    // Same name under another id.
    const other = { ...validTemplate("other-id"), name: "Test template" };
    assert.throws(() => saveDraftTemplate(other, { dir }), /already have a template called/);
    // An invalid template refuses with the contract's reason.
    const broken = { ...validTemplate("broken"), summary: "" };
    assert.throws(() => saveDraftTemplate(broken, { dir }), TemplateLibraryError);
    // A Windows reserved file name refuses even though the id pattern allows it.
    const reserved = validTemplate("con");
    assert.throws(() => saveDraftTemplate(reserved, { dir }), /cannot be a file name on Windows/);
  });
});

test("saveDraftTemplate refuses files over the size limit and libraries over 100 templates", () => {
  withDir((dir) => {
    // A template whose compact JSON stays under the character limit but whose
    // pretty-printed file exceeds the 64 KB file limit: many small keys.
    const big = validTemplate("big");
    big.steps = [
      {
        do: Array.from({ length: 14 }, () => ({
          op: "setKeyframes",
          layer: { id: 1 },
          property: "opacity",
          keys: Array.from({ length: 60 }, (_, keyIndex) => ({
            frame: keyIndex,
            value: keyIndex,
            ease: "linear"
          }))
        }))
      }
    ];
    assert.throws(() => saveDraftTemplate(big, { dir }), /over 64 KB/);
    for (let index = 0; index < LIBRARY_LIMITS.templates; index += 1)
      saveDraftTemplate(
        { ...validTemplate("template-" + index), name: "Template " + index },
        { dir }
      );
    assert.equal(listLibraryTemplates({ dir }).length, LIBRARY_LIMITS.templates);
    assert.throws(
      () => saveDraftTemplate(validTemplate("one-too-many"), { dir }),
      /the most allowed/
    );
  });
});

test("approveTemplate approves once with a date and refuses a missing template", () => {
  withDir((dir) => {
    saveDraftTemplate(validTemplate(), { dir });
    assert.deepEqual(usableTemplates({ dir }), []);
    approveTemplate("test-template", { dir }, new Date("2026-12-30T12:00:00Z"));
    const approved = usableTemplates({ dir });
    assert.equal(approved.length, 1);
    assert.equal(approved[0]!.status, "approved");
    assert.equal(approved[0]!.approvedAt, "2026-12-30T12:00:00.000Z");
    // Approving again changes nothing.
    approveTemplate("test-template", { dir }, new Date("2027-01-01T00:00:00Z"));
    assert.equal(
      readLibraryTemplate("test-template", { dir })!.approvedAt,
      "2026-12-30T12:00:00.000Z"
    );
    assert.throws(() => approveTemplate("missing", { dir }), /no longer there/);
  });
});

test("deleteTemplate removes a listed file and never touches anything outside the folder", () => {
  withDir((dir) => {
    saveDraftTemplate(validTemplate(), { dir });
    assert.throws(() => deleteTemplate("missing.json", { dir }), /no longer there/);
    // Path traversal and absolute paths are not listed files, so they refuse.
    assert.throws(() => deleteTemplate("../outside.json", { dir }), /no longer there/);
    assert.throws(
      () => deleteTemplate(join(dir, "..", "outside.json"), { dir }),
      /no longer there/
    );
    assert.throws(() => deleteTemplate("/etc/passwd", { dir }), /no longer there/);
    deleteTemplate("test-template.json", { dir });
    assert.deepEqual(listLibraryTemplates({ dir }), []);
  });
});

test("importTemplate always imports a draft without approvedAt, whatever the file says", () => {
  withDir((dir) => {
    const source = tempDir();
    try {
      const approvedFile = {
        ...validTemplate("imported-one"),
        status: "approved",
        approvedAt: "2020-01-01T00:00:00.000Z",
        origin: { kind: "measured", layers: 3, comp: "Old comp" }
      };
      const path = join(source, "picked.json");
      writeFileSync(path, JSON.stringify(approvedFile), "utf8");
      const imported = importTemplate(path, { dir });
      assert.equal(imported.status, "draft");
      assert.equal(imported.approvedAt, undefined);
      assert.deepEqual(imported.origin, { kind: "imported" });
      const onDisk = JSON.parse(
        readFileSync(join(dir, "imported-one.json"), "utf8")
      ) as TemplateFile;
      assert.equal(onDisk.status, "draft");
      assert.equal(onDisk.approvedAt, undefined);
      // Refusals: not JSON, not a template, a duplicate name.
      const notJson = join(source, "not-json.json");
      writeFileSync(notJson, "{ nope", "utf8");
      assert.throws(() => importTemplate(notJson, { dir }), /not a template/);
      const notTemplate = join(source, "not-template.json");
      writeFileSync(notTemplate, JSON.stringify({ hello: "world" }), "utf8");
      assert.throws(() => importTemplate(notTemplate, { dir }), /not a template/);
      assert.throws(() => importTemplate(path, { dir }), /already have a template called/);
      const missing = join(source, "missing.json");
      assert.throws(() => importTemplate(missing, { dir }), TemplateLibraryError);
    } finally {
      rmSync(source, { recursive: true, force: true });
    }
  });
});

test("exportTemplate writes a shareable draft without origin or approval", () => {
  withDir((dir) => {
    const source = tempDir();
    try {
      saveDraftTemplate(
        { ...validTemplate(), origin: { kind: "measured", layers: 2, comp: "My comp" } },
        { dir }
      );
      approveTemplate("test-template", { dir }, new Date("2026-12-30T00:00:00Z"));
      const out = join(source, "shared.json");
      exportTemplate("test-template", out, { dir });
      const exported = JSON.parse(readFileSync(out, "utf8")) as TemplateFile;
      assert.equal(exported.status, "draft");
      assert.equal(exported.approvedAt, undefined);
      assert.equal(exported.origin, undefined);
      assert.equal(exported.id, "test-template");
      assert.throws(() => exportTemplate("missing", out, { dir }), /no longer there/);
    } finally {
      rmSync(source, { recursive: true, force: true });
    }
  });
});

test("damaged and misnamed files are listed with a problem and never used", () => {
  withDir((dir) => {
    saveDraftTemplate(validTemplate(), { dir });
    // Unreadable JSON.
    writeFileSync(join(dir, "damaged.json"), "{ nope", "utf8");
    // Valid JSON that is not a template.
    writeFileSync(join(dir, "not-a-template.json"), JSON.stringify({ hello: 1 }), "utf8");
    // A valid template whose file name does not match its id.
    writeFileSync(join(dir, "wrong-name.json"), JSON.stringify(validTemplate("real-id")), "utf8");
    // A hidden file is ignored entirely.
    writeFileSync(join(dir, ".hidden.json"), JSON.stringify(validTemplate("hidden")), "utf8");
    const listed = listLibraryTemplates({ dir });
    assert.equal(listed.length, 4);
    const byFile = new Map(listed.map((entry) => [entry.file, entry]));
    assert.equal(byFile.get("test-template.json")!.problem, null);
    assert.match(byFile.get("damaged.json")!.problem!, /Cannot be read/);
    assert.ok(byFile.get("not-a-template.json")!.problem);
    assert.match(byFile.get("wrong-name.json")!.problem!, /must be called real-id\.json/);
    // Only the healthy draft is readable; none is usable while drafts are out.
    assert.deepEqual(usableTemplates({ dir }), []);
    assert.deepEqual(
      usableTemplates({ dir }, { includeDrafts: true }).map((template) => template.id),
      ["test-template"]
    );
    assert.equal(readLibraryTemplate("real-id", { dir }), null);
  });
});

test("templateIdFrom makes safe file names and refuses Windows reserved names", () => {
  assert.equal(templateIdFrom("My Slide"), "my-slide");
  assert.equal(templateIdFrom("Café au lait"), "cafe-au-lait");
  assert.equal(templateIdFrom("123 go"), "go");
  assert.equal(templateIdFrom("  spaced  out  "), "spaced-out");
  assert.equal(templateIdFrom("a".repeat(50)), "a".repeat(40));
  assert.equal(templateIdFrom("con"), null);
  assert.equal(templateIdFrom("PRN"), null);
  assert.equal(templateIdFrom("aux"), null);
  assert.equal(templateIdFrom("nul"), null);
  assert.equal(templateIdFrom("com1"), null);
  assert.equal(templateIdFrom("lpt9"), null);
  assert.equal(templateIdFrom("123"), null);
  assert.equal(templateIdFrom("!!!"), null);
  assert.equal(templateIdFrom(""), null);
});
