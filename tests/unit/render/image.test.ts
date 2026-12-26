import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  batchProblem,
  planProblem,
  validateHostResult,
  type HostResult
} from "@motion-mcp/contracts";
import { applyPlan, capturePlanContext } from "@motion-mcp/core";
import { FakeAe } from "../../fake-ae/fake-ae";
import { editPlan, planContext } from "../../fixtures/plans";
import { nativeStub } from "../../fixtures/native-stub";
import { hostSource } from "../../fixtures/host-source";

const LOGO = "C:\\Users\\K\\Desktop\\logo.png";
const MAC_LOGO = "/Users/K/Desktop/logo.png";
const image = (file: string, extra: Record<string, unknown> = {}) => ({
  op: "createImage",
  ref: "logo",
  file,
  position: [960, 540],
  ...extra
});

for (const file of [
  "\\\\server\\share\\logo.png",
  "C:\\Users\\K\\..\\Windows\\logo.png",
  "C:\\logo.exe",
  "logo.png",
  "C:/logo.png",
  "~/Desktop/logo.png",
  "//server/share/logo.png",
  "/\\server\\share\\logo.png",
  "/\\\\?\\C:\\logo.png",
  "C:\\Users\\K\\%2e%2e\\logo.png",
  "C:\\Users\\K\\a%2fb.png",
  "C:\\Users\\K\\a%5cb.png",
  "/Users/K/%2e%2e/logo.png",
  "/Users/K/a%2fb.png",
  "/Users/K/a%5cb.png",
  "/Users/K/../logo.png",
  "/Users/K/./logo.png",
  "/Users/K/logo.exe",
  "/Users/K/bad\nname.png",
  "/Users/K/",
  "/" + "a".repeat(260) + ".png"
])
  test("createImage refuses the path " + JSON.stringify(file) + " in Node and ES3", () => {
    const context = planContext();
    assert.equal(planProblem(editPlan(context, [image(file) as never]))?.code, "INVALID_VALUE");
    const host = native();
    const result = host.apply([
      {
        op: "createImage",
        ref: "logo",
        name: "logo",
        file,
        position: [0, 0],
        fit: [0, 0],
        like: null
      }
    ]);
    assert.equal(result.error?.code, "INVALID_VALUE");
  });

test("createImage compiles name and fit defaults and keeps an explicit fit box", () => {
  const context = planContext();
  const plan = editPlan(context, [
    image(LOGO) as never,
    { ...image(LOGO), ref: "logo2", size: [300, 200] } as never
  ]);
  assert.equal(planProblem(plan), undefined);
  const batch = {
    schemaVersion: 1,
    taskId: "image",
    summary: "Image",
    compId: 12,
    expectRevision: "r1-x",
    operations: [
      {
        op: "createImage",
        ref: "logo",
        name: "logo",
        file: LOGO,
        position: [960, 540],
        fit: [0, 0],
        like: null
      },
      {
        op: "createImage",
        ref: "logo2",
        name: "logo2",
        file: LOGO,
        position: [960, 540],
        fit: [300, 0],
        like: null
      }
    ]
  };
  assert.equal(batchProblem(batch)?.code, "INVALID_VALUE");
  assert.equal(batchProblem(batch)?.operationIndex, 1);
  const macPlan = editPlan(context, [image(MAC_LOGO) as never]);
  assert.equal(planProblem(macPlan), undefined);
});

test("createImage accepts a macOS POSIX path in ES3 host", () => {
  const host = native();
  host.evaluate("stubFiles[" + JSON.stringify(MAC_LOGO) + "]={length:2048,width:800,height:400};");
  const result = host.apply([
    {
      op: "createImage",
      ref: "logo",
      name: "logo",
      file: MAC_LOGO,
      position: [960, 540],
      fit: [0, 0],
      like: null
    }
  ]);
  assert.equal(result.status, "ok", result.error?.message);
});

test("fake imports into one owned assets folder, fits the image and refuses missing files", async () => {
  const ae = new FakeAe();
  let context = await capturePlanContext(ae, 12);
  const result = await applyPlan(
    ae,
    editPlan(context, [image(LOGO, { size: [200, 200] }) as never]),
    context,
    { requestId: "image_fit" }
  );
  assert.equal(result.status, "ok", result.error?.message);
  const data = result.data as {
    createdSourceRefs: Record<string, number>;
    createdFolderIds: number[];
  };
  assert.equal(data.createdFolderIds.length, 1);
  const layer = ae.comps.get(12)!.layers[0]!;
  assert.equal(layer.sourceId, data.createdSourceRefs.logo);
  assert.deepEqual(
    layer.properties.find((property) => property.path[1] === "ADBE Scale")!.value,
    [50, 50]
  );
  context = await capturePlanContext(ae, 12);
  const second = await applyPlan(ae, editPlan(context, [image(LOGO) as never]), context, {
    requestId: "image_again"
  });
  assert.equal(
    (second.data as { createdFolderIds: number[] }).createdFolderIds.length,
    0,
    "folder reused"
  );
  context = await capturePlanContext(ae, 12);
  const missing = await applyPlan(
    ae,
    editPlan(context, [image("C:\\Users\\K\\missing.png") as never]),
    context,
    { requestId: "image_missing" }
  );
  assert.equal(missing.error?.code, "INVALID_VALUE");
  assert.equal(missing.error?.partialChanges, false);
});

function native() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const evaluate = (source: string): unknown => runInContext(source, context) as unknown;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "image_native", method, params });
    const result: unknown = JSON.parse(
      evaluate("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")") as string
    );
    assert.ok(validateHostResult(result));
    return result;
  }
  function apply(operations: unknown[]) {
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "image_check",
        summary: "Image check",
        compId: 12,
        expectRevision: call("inspectComp").revision!,
        operations
      }
    });
  }
  return { evaluate, apply };
}
const op = (fit: [number, number] = [0, 0]) => ({
  op: "createImage",
  ref: "logo",
  name: "Logo",
  file: LOGO,
  position: [960, 540],
  fit,
  like: null
});

for (const [name, setup, code] of [
  ["a missing file", "", "INVALID_VALUE"],
  ["a folder", "stubFolders[" + JSON.stringify(LOGO) + "]=true;", "INVALID_VALUE"],
  [
    "an oversized file",
    "stubFiles[" + JSON.stringify(LOGO) + "]={length:60*1024*1024,width:10,height:10};",
    "LIMIT_EXCEEDED"
  ],
  [
    "an unimportable file",
    "stubFiles[" + JSON.stringify(LOGO) + "]={length:10,width:10,height:10,importable:false};",
    "UNSUPPORTED"
  ]
] as [string, string, string][])
  test("ES3 createImage refuses " + name + " before any write", () => {
    const host = native();
    host.evaluate(setup);
    host.evaluate("events.length=0;");
    const result = host.apply([op()]);
    assert.equal(result.error?.code, code, result.error?.message);
    assert.equal(result.error?.partialChanges, false);
    assert.deepEqual(
      (JSON.parse(host.evaluate("JSON.stringify(events)") as string) as string[]).filter(
        (event) => event !== "begin" && event !== "end"
      ),
      []
    );
  });

test("ES3 createImage imports into an owned folder, reuses it, and fits the layer", () => {
  const host = native();
  host.evaluate("stubFiles[" + JSON.stringify(LOGO) + "]={length:2048,width:800,height:400};");
  const first = host.apply([op([400, 400])]);
  assert.equal(first.status, "ok", first.error?.message);
  const data = first.data as {
    createdRefs: Record<string, number>;
    createdSourceRefs: Record<string, number>;
    createdFolderIds: number[];
    createdItemIds: number[];
  };
  assert.equal(data.createdFolderIds.length, 1);
  assert.equal(data.createdItemIds.length, 2);
  assert.equal(host.evaluate("allLayers[0].transforms['ADBE Scale'].value.join(',')"), "50,50");
  assert.equal(host.evaluate("allLayers[0].source.parentFolder.name"), "Motion MCP Assets");
  assert.match(
    String(host.evaluate("allLayers[0].source.comment")),
    /AEMotionAgent:v1 task=image_check/
  );
  const second = host.apply([op()]);
  assert.equal(second.status, "ok", second.error?.message);
  assert.deepEqual((second.data as { createdFolderIds: number[] }).createdFolderIds, []);
});

test("ES3 createImage does not adopt a user folder whose comment only starts with the marker", () => {
  const host = native();
  host.evaluate("stubFiles[" + JSON.stringify(LOGO) + "]={length:2048,width:800,height:400};");
  host.evaluate(
    "var userFolder = new FolderItem(); userFolder.id = 900; userFolder.name = 'Motion MCP Assets';" +
      "userFolder.parentFolder = app.project.rootFolder; userFolder.comment = 'AEMotionAgent:v1 task=x copied by hand';" +
      "nativeItems.push(userFolder); app.project.numItems = nativeItems.length;"
  );
  const result = host.apply([op()]);
  assert.equal(result.status, "ok", result.error?.message);
  assert.equal((result.data as { createdFolderIds: number[] }).createdFolderIds.length, 1);
  assert.equal(host.evaluate("allLayers[0].source.parentFolder !== userFolder"), true);
});
