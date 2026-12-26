import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
const source = readFileSync("tests/host/Geometry-SelfTest.jsx", "utf8"),
  marker = "/* @GEOMETRY_PLANS@ */ []";
function fileStub() {
  return {
    parent: { fullName: "C:/fixture", parent: { parent: { fullName: "C:/fixture" } } },
    open() {
      return false;
    }
  };
}
for (const queue of [0, 2])
  test(
    "geometry harness accepts saved/dirty/nonempty projects without state gating; queue=" + queue,
    () => {
      let loads = 0,
        reports = 0;
      const project = {
        numItems: 1,
        renderQueue: { numItems: queue },
        item() {
          return { id: 1, comment: "Owner artwork", parentFolder: { id: 2 } };
        }
      };
      for (const field of ["file", "dirty"])
        Object.defineProperty(project, field, {
          get() {
            throw new Error("Must not gate on " + field);
          }
        });
      const context = createContext({
        File: fileStub,
        app: { version: "27.0", project },
        $: {
          fileName: "C:/fixture/.local/stage-2/CompiledGeometry-SelfTest.jsx",
          evalFile() {
            loads++;
            throw { description: "Controlled pre-fixture stop" };
          },
          global: {
            AE_SELFTEST: {
              unattended: true,
              report(pass: boolean, summary: string) {
                assert.equal(pass, false);
                assert.match(summary, /^\d+ passed, \d+ failed; AE 27\.0$/);
                reports++;
              }
            }
          }
        }
      });
      runInContext(
        source.replace(
          marker,
          JSON.stringify(Array.from({ length: 3 }, () => ({ name: "fixture" })))
        ),
        context
      );
      assert.equal(loads, 1);
      assert.equal(reports, 1);
      assert.equal(project.numItems, 1);
    }
  );
for (const mode of ["normal", "foreignMarker", "externalUse", "changedSettings", "queued"])
  test("geometry cleanup requires exact marker/settings and no external use: " + mode, () => {
    let removed = 0,
      depth = 0,
      reports = 0;
    const original = { id: 1, comment: "Owner artwork", parentFolder: { id: 2 } },
      items: object[] = [original];
    const comp = {
      id: 99,
      comment: "",
      width: 1920,
      height: 1080,
      pixelAspect: 1.5,
      frameRate: 30000 / 1001,
      duration: 2,
      usedIn: mode === "externalUse" ? [{ id: 77 }] : [],
      parentFolder: { id: 2 },
      layers: {
        addShape() {
          if (mode === "foreignMarker") comp.comment = "Foreign owner";
          if (mode === "changedSettings") comp.width = 1280;
          return {
            name: "",
            comment: "",
            selected: false,
            property() {
              return {
                property() {
                  return {
                    setValue() {
                      assert.equal(depth, 1);
                    }
                  };
                }
              };
            }
          };
        }
      },
      remove() {
        assert.equal(depth, 1);
        items.splice(items.indexOf(comp), 1);
        removed++;
      }
    };
    const priorHost = {
      execute() {
        return '{"status":"error"}';
      }
    };
    const project = {
      get numItems() {
        return items.length;
      },
      item(index: number) {
        return items[index - 1];
      },
      renderQueue: {
        numItems: mode === "queued" ? 1 : 0,
        item() {
          return { comp };
        }
      },
      items: {
        addComp() {
          assert.equal(depth, 1);
          items.push(comp);
          return comp;
        }
      }
    };
    const global = {
      AEMotionAgent: priorHost,
      AE_SELFTEST: {
        unattended: true,
        report(pass: boolean, summary: string) {
          assert.equal(pass, false);
          assert.match(summary, /^\d+ passed, \d+ failed; AE 27\.0$/);
          reports++;
        }
      }
    };
    const context = createContext({
      File: fileStub,
      app: {
        version: "27.0",
        project,
        beginUndoGroup() {
          depth++;
        },
        endUndoGroup() {
          depth--;
        }
      },
      $: {
        fileName: "C:/fixture/.local/stage-2/CompiledGeometry-SelfTest.jsx",
        evalFile() {},
        global
      }
    });
    runInContext(
      source.replace(
        marker,
        JSON.stringify(Array.from({ length: 3 }, () => ({ name: "fixture", batch: {} })))
      ),
      context
    );
    assert.equal(reports, 1);
    assert.equal(removed, mode === "normal" ? 1 : 0);
    assert.equal(depth, 0);
    assert.equal(items[0], original);
    assert.equal(original.comment, "Owner artwork");
    assert.equal(global.AEMotionAgent, priorHost);
  });
