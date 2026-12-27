import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PASTED_IMAGE_FOLDER, planProblem } from "@motion-mcp/contracts";
import { savePastedImage } from "../../../apps/ae-panel/src/ui/pasted-image";

test("an old pasted picture that cannot be deleted does not stop a new one", (t) => {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pasted-")), "refs");
  t.after(() => fs.rmSync(path.dirname(folder), { recursive: true, force: true }));
  fs.mkdirSync(folder);
  const old = new Date(Date.now() - 2 * 86_400_000);
  for (const name of ["a-locked.png", "b-old.png", "c-new.png"])
    fs.writeFileSync(path.join(folder, name), "x");
  for (const name of ["a-locked.png", "b-old.png"])
    fs.utimesSync(path.join(folder, name), old, old);
  const locked = {
    ...fs,
    rmSync: (file: string, options?: fs.RmOptions) => {
      if (file.endsWith("a-locked.png")) throw new Error("EBUSY");
      fs.rmSync(file, options);
    }
  } as typeof fs;
  const saved = savePastedImage(locked, path, folder, new Uint8Array([1, 2]), "png");
  assert.ok(saved !== null && fs.existsSync(saved));
  assert.deepEqual(
    fs.readdirSync(folder).filter((name) => !name.startsWith("ref-")),
    ["a-locked.png", "c-new.png"]
  );
});

test("a plan cannot put a pasted picture into the project", () => {
  const comp = { compId: 1, expectRevision: "r1-fake_0_0_1_0_12_0" };
  const project = { project: true, expectRevision: "r1-fake_0_0_1_0_12_0" };
  const problem = (target: object, operation: object) =>
    planProblem({
      schemaVersion: 1,
      target,
      intent: "Logo",
      assumptions: [],
      operations: [operation]
    });
  const pasted = "C:\\Temp\\" + PASTED_IMAGE_FOLDER.toUpperCase() + "\\ref-1.png";
  for (const [target, operation] of [
    [comp, { op: "createImage", ref: "logo", file: pasted, position: [10, 10] }],
    [project, { op: "importFile", ref: "logo", file: pasted }],
    [project, { op: "replaceFootage", item: { id: 3 }, file: pasted }]
  ] as const)
    assert.match(problem(target, operation)?.message ?? "", /next to the project/);
  const kept = { op: "createImage", ref: "logo", file: "C:\\Work\\ref-1.png", position: [10, 10] };
  assert.doesNotMatch(problem(comp, kept)?.message ?? "", /next to the project/);
});
