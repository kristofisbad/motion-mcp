import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

const suite = readFileSync("tests/host/Batch-SelfTest.jsx", "utf8");
function fileStub() {
  return { exists: true, parent: { parent: { parent: { fullName: "C:/fixture" } } } };
}
for (const args of [[], ["--confirm-empty-project"]])
  test(
    "mutation runner requires owner-ready consent, not project-state confirmation: " +
      args.join(" "),
    () => {
      const result = spawnSync(process.execPath, ["scripts/ae/run-ae-batch.mjs", ...args], {
        encoding: "utf8"
      });
      assert.notEqual(result.status, 0);
      assert.match(
        result.stderr,
        /Once the owner says ready, pass --owner-ready; do not ask again/
      );
      assert.equal(result.stdout, "");
    }
  );
test("missing AE project API fails without host loading or mutation", () => {
  let reports = 0,
    loads = 0;
  const context = createContext({
    app: { version: "27.0", project: null },
    File: fileStub,
    $: {
      fileName: "C:/fixture/tests/host/Batch-SelfTest.jsx",
      evalFile() {
        loads++;
      },
      global: {
        AE_SELFTEST: {
          unattended: true,
          report(pass: boolean) {
            assert.equal(pass, false);
            reports++;
          }
        }
      }
    }
  });
  runInContext(suite, context);
  assert.equal(reports, 1);
  assert.equal(loads, 0);
});
for (const [label, count, queue] of [
  ["saved project", 1, 0],
  ["dirty unsaved project", 0, 0],
  ["existing artwork", 3, 0],
  ["pending render queue", 1, 2],
  ["empty project", 0, 0]
] as const)
  test("owner-ready suite accepts " + label + " without checking saved/dirty state", () => {
    let reports = 0,
      loads = 0;
    const project = {
      revision: 1,
      numItems: count,
      renderQueue: { numItems: queue },
      item(i: number) {
        return { id: i };
      }
    };
    // These getters must not be consulted as a precondition (or at all by the batch suite).
    for (const name of ["file", "dirty"])
      Object.defineProperty(project, name, {
        get() {
          throw new Error("Project-state gate accessed " + name);
        }
      });
    const context = createContext({
      app: { version: "27.0", project },
      File: fileStub,
      $: {
        fileName: "C:/fixture/tests/host/Batch-SelfTest.jsx",
        evalFile() {
          loads++;
          throw { description: "Controlled stop after authorization" };
        },
        global: {
          AE_SELFTEST: {
            unattended: true,
            report(pass: boolean) {
              assert.equal(pass, false);
              reports++;
            }
          }
        }
      }
    });
    runInContext(suite, context);
    assert.equal(reports, 1);
    assert.equal(loads, 1, "must reach the host without a saved/dirty/empty/queue gate");
    assert.equal(project.numItems, count);
    assert.equal(project.renderQueue.numItems, queue);
  });
for (const corrupt of [false, true])
  test("failure cleanup is scoped to new scratch comps; foreign-marker refusal=" + corrupt, () => {
    const original = { id: 11, comment: "Owner artwork", name: "Original" },
      items = [original];
    let removed = 0,
      depth = 0,
      loads = 0,
      reports = 0;
    const project = {
      revision: 1,
      get numItems() {
        return items.length;
      },
      renderQueue: { numItems: 2 },
      item(i: number) {
        return items[i - 1];
      },
      items: {
        addComp() {
          const item = {
            id: 99,
            comment: "",
            name: "Scratch",
            remove() {
              assert.equal(depth, 1);
              assert.notEqual(item, original);
              items.splice(items.indexOf(item), 1);
              removed++;
            }
          };
          items.push(item);
          return item;
        }
      }
    };
    const global = {
      AE_SELFTEST: {
        unattended: true,
        report(pass: boolean) {
          assert.equal(pass, false);
          reports++;
        }
      },
      AEMotionAgent: {
        execute() {
          if (corrupt) items[1]!.comment = "Foreign marker";
          return '{"status":"error"}';
        }
      }
    };
    const context = createContext({
      app: {
        version: "27.0",
        project,
        fonts: { allFonts: [[{ postScriptName: "ArialMT", isSubstitute: false }]] },
        beginUndoGroup() {
          depth++;
        },
        endUndoGroup() {
          depth--;
        }
      },
      File: fileStub,
      $: {
        fileName: "C:/fixture/tests/host/Batch-SelfTest.jsx",
        evalFile() {
          loads++;
        },
        global
      }
    });
    runInContext(suite, context);
    assert.equal(reports, 1);
    assert.ok(loads >= 2);
    assert.equal(depth, 0);
    assert.equal(items[0], original);
    assert.equal(original.comment, "Owner artwork");
    assert.equal(project.renderQueue.numItems, 2);
    assert.equal(removed, corrupt ? 0 : 1);
    assert.equal(items.length, corrupt ? 2 : 1);
  });
for (const compId of [12, 2147483647])
  test("read-only suite preserves saved/dirty artwork and queue with item ID " + compId, () => {
    const context = createContext({ File: fileStub });
    runInContext(nativeStub, context);
    runInContext(
      "app.project.file={fsName:'owner.aep'};app.project.dirty=true;app.project.renderQueue.numItems=2;app.project.item(1).id=" +
        compId +
        ";",
      context
    );
    runInContext(hostSource(), context);
    let reports = 0;
    const $ = runInContext("$", context) as {
      fileName: string;
      evalFile: () => void;
      global: Record<string, unknown>;
    };
    $.fileName = "C:/fixture/tests/host/ReadOnly-SelfTest.jsx";
    $.evalFile = () => {};
    $.global.AE_SELFTEST = {
      unattended: true,
      report(pass: boolean, summary: string) {
        assert.equal(pass, true, summary);
        reports++;
      }
    };
    runInContext(readFileSync("tests/host/ReadOnly-SelfTest.jsx", "utf8"), context);
    assert.equal(reports, 1);
    assert.equal(runInContext("events.length", context), 0);
    assert.equal(runInContext("app.project.numItems", context), 1);
    assert.equal(runInContext("app.project.renderQueue.numItems", context), 2);
    assert.equal(runInContext("app.project.dirty", context), true);
  });
