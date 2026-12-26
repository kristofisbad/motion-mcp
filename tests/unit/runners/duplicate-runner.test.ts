import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
const source = readFileSync("tests/host/Duplicate-SelfTest.jsx", "utf8"),
  marker = "/* @DUPLICATE_PLANS@ */ []";
for (const mode of [
  "normal",
  "removedWrapper",
  "foreign",
  "externalUse",
  "queued",
  "changedSettings",
  "unknownLayer",
  "sentinelComment",
  "sentinelEffect"
])
  test("duplication cleanup refuses foreign/changed scratch content: " + mode, () => {
    let removed = 0,
      depth = 0,
      reports = 0;
    const original = { id: 1, comment: "Owner", parentFolder: { id: 2 }, selected: false },
      items: unknown[] = [original];
    class CompItem {}
    const sentinel = {
      id: 101,
      name: "",
      comment: "",
      selected: true,
      property(name: string) {
        if (name === "ADBE Effect Parade")
          return { numProperties: mode === "sentinelEffect" ? 1 : 0 };
        if (name === "ADBE Marker") return { numKeys: 0 };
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
    const comp = Object.assign(new CompItem(), {
      id: 99,
      width: 1920,
      height: 1080,
      pixelAspect: 1.5,
      frameRate: 30000 / 1001,
      duration: 2,
      comment: "",
      usedIn: mode === "externalUse" ? [{}] : [],
      numLayers: mode === "unknownLayer" ? 2 : 1,
      selectedLayers: [sentinel],
      layers: {
        addShape() {
          if (mode === "foreign") comp.comment = "Foreign";
          if (mode === "changedSettings") comp.width = 1280;
          if (mode === "sentinelComment")
            Object.defineProperty(sentinel, "comment", {
              get() {
                return "Changed content";
              },
              set() {}
            });
          return sentinel;
        }
      },
      layer(index: number) {
        return index === 1 ? sentinel : { id: 1002 };
      },
      remove() {
        assert.equal(depth, 1);
        items.splice(items.indexOf(comp), 1);
        removed++;
      }
    });
    if (mode === "removedWrapper")
      Object.defineProperty(comp, "id", {
        get() {
          if (removed) throw new Error("Native comp wrapper was removed");
          return 99;
        }
      });
    const project = {
      get numItems() {
        return items.length;
      },
      item(i: number) {
        return items[i - 1];
      },
      activeItem: null,
      layerByID(id: number) {
        return id === sentinel.id ? { ...sentinel, containingComp: comp } : null;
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
    for (const key of ["dirty", "file"])
      Object.defineProperty(project, key, {
        get() {
          throw new Error("Must not gate on " + key);
        }
      });
    const prior = {
        execute(json: string) {
          const request = JSON.parse(json) as { method: string };
          return request.method === "inspectComp"
            ? '{"status":"ok","revision":"r1-before"}'
            : '{"status":"error","createdRefs":{},"createdSourceRefs":{},"createdFolderIds":[]}';
        }
      },
      global = {
        AEMotionAgent: prior,
        AE_SELFTEST: {
          unattended: true,
          report(pass: boolean, summary: string, lines: string[]) {
            assert.equal(pass, false);
            assert.match(summary, /^\d+ passed, \d+ failed; AE 27\.0$/);
            assert.ok(!lines.includes("Final duplicate evidence write failed"));
            reports++;
          }
        }
      };
    function File() {
      return {
        parent: { parent: { parent: { fullName: "C:/fixture" } } },
        open() {
          return true;
        },
        write() {},
        close() {}
      };
    }
    const context = createContext({
      CompItem,
      File,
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
        fileName: "C:/fixture/.local/stage-2/CompiledDuplicate-SelfTest.jsx",
        global,
        evalFile() {}
      }
    });
    runInContext(
      source.replace(
        marker,
        JSON.stringify(Array.from({ length: 3 }, () => ({ name: "duplicateMotion", batch: {} })))
      ),
      context
    );
    assert.equal(removed, mode === "normal" || mode === "removedWrapper" ? 1 : 0);
    assert.equal(depth, 0);
    assert.equal(reports, 1);
    assert.equal(global.AEMotionAgent, prior);
    assert.ok(items.includes(original));
  });
