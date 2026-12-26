import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  BATCH_CONTRACT,
  DETAIL_OPERATIONS,
  importFileExtension,
  importFilePath,
  planProblem,
  type EditPlan
} from "@motion-mcp/contracts";
import { compilePlan, validatePlan } from "@motion-mcp/core";
import { createAeMcpServer } from "../../../apps/mcp-server/src/server";
import { FakeAe } from "../../fake-ae/fake-ae";
import { planContext, projectContext } from "../../fixtures/plans";

function projPlan(operations: EditPlan["operations"], expectRevision = "r1-p0"): EditPlan {
  return {
    schemaVersion: 1,
    target: { project: true, expectRevision },
    intent: "Import and asset management test",
    assumptions: [],
    operations
  };
}

function compPlan(
  operations: EditPlan["operations"],
  compId = 12,
  expectRevision = "r1-0"
): EditPlan {
  return {
    schemaVersion: 1,
    target: { compId, expectRevision },
    intent: "Comp asset test",
    assumptions: [],
    operations
  };
}

test("importFile, placeItem, replaceSource and replaceFootage are in DETAIL_OPERATIONS and ae_capabilities", async () => {
  for (const name of ["importFile", "placeItem", "replaceSource", "replaceFootage"] as const) {
    assert.ok(
      (DETAIL_OPERATIONS as readonly string[]).includes(name),
      `${name} in DETAIL_OPERATIONS`
    );
  }
  const fake = new FakeAe();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(fake, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  const caps = (await client.callTool({
    name: "ae_capabilities",
    arguments: { ops: ["importFile", "placeItem", "replaceSource", "replaceFootage"] }
  })) as { content: { type: string; text: string }[]; isError?: boolean };
  assert.ok(!caps.isError);
  const text = caps.content.map((c) => c.text).join("\n");
  assert.match(text, /importFile/);
  assert.match(text, /placeItem/);
  assert.match(text, /replaceSource/);
  assert.match(text, /replaceFootage/);
});

test("importFilePath validates absolute local drive paths and extension whitelist", () => {
  // Allowed extensions across all 4 categories (case-insensitive)
  for (const ext of [
    "mp4",
    "MOV",
    "m4v",
    "avi",
    "webm",
    "mxf",
    "wav",
    "mp3",
    "aac",
    "m4a",
    "aif",
    "aiff",
    "png",
    "jpg",
    "jpeg",
    "tif",
    "tiff",
    "exr",
    "psd",
    "tga",
    "bmp",
    "gif",
    "ai",
    "eps",
    "pdf",
    "svg"
  ]) {
    assert.equal(importFilePath(`C:\\assets\\sample.${ext}`), true, `ext ${ext} allowed`);
    assert.equal(importFilePath(`/Users/k/assets/sample.${ext}`), true, `mac ext ${ext} allowed`);
    assert.equal(importFileExtension(`C:\\assets\\sample.${ext}`), ext.toLowerCase());
  }
  // Refused paths: UNC, relative, ~, traversal, double slash, control chars, bad extensions, too long
  assert.equal(importFilePath("\\\\server\\share\\a.mp4"), false);
  assert.equal(importFilePath("//server/share/a.mp4"), false);
  assert.equal(importFilePath("/\\server\\share\\a.mp4"), false);
  assert.equal(importFilePath("/\\\\?\\C:\\a.mp4"), false);
  assert.equal(importFilePath("C:\\assets\\%2e%2e\\a.mp4"), false);
  assert.equal(importFilePath("C:\\assets\\a%2fb.mp4"), false);
  assert.equal(importFilePath("C:\\assets\\a%5cb.mp4"), false);
  assert.equal(importFilePath("/tmp/%2e%2e/a.mp4"), false);
  assert.equal(importFilePath("/tmp/a%2fb.mp4"), false);
  assert.equal(importFilePath("/tmp/a%5cb.mp4"), false);
  assert.equal(importFilePath("assets\\a.mp4"), false);
  assert.equal(importFilePath("~/a.mp4"), false);
  assert.equal(importFilePath("/tmp/a.mp4"), true);
  assert.equal(importFilePath("C:\\assets\\..\\a.mp4"), false);
  assert.equal(importFilePath("C:\\assets\\.\\a.mp4"), false);
  assert.equal(importFilePath("/tmp/../a.mp4"), false);
  assert.equal(importFilePath("/tmp/./a.mp4"), false);
  assert.equal(importFilePath("/tmp/a\nb.mp4"), false);
  assert.equal(importFilePath("/tmp/"), false);
  assert.equal(importFilePath("C:\\assets\\script.jsx"), false);
  assert.equal(importFilePath("/tmp/script.jsx"), false);
  assert.equal(importFilePath("C:\\assets\\project.aep"), false);
  assert.equal(importFilePath("C:\\assets\\exec.exe"), false);
  assert.equal(importFilePath("C:\\" + "a".repeat(260) + ".png"), false);
  assert.equal(importFilePath("/" + "a".repeat(260) + ".png"), false);
});

test("importFile compiles defaults and enforces as, sequence, frameRate and folder rules", () => {
  const pCtx = projectContext();
  const plan = projPlan(
    [
      { op: "createFolder", ref: "f1", name: "Media" },
      { op: "importFile", ref: "v1", file: "C:\\media\\clip.mp4" },
      {
        op: "importFile",
        ref: "seq1",
        file: "C:\\media\\shot_0001.png",
        sequence: true,
        frameRate: 24,
        folder: { ref: "f1" }
      },
      { op: "importFile", ref: "ui", file: "C:\\media\\screens.psd", as: "compCroppedLayers" },
      { op: "importFile", ref: "logo", file: "C:\\media\\logo.svg", folder: { root: true } }
    ],
    pCtx.revision
  );
  assert.equal(validatePlan(plan, pCtx), undefined);
  const compiled = compilePlan(plan, pCtx);
  assert.equal(compiled.batch.compId, null);
  assert.deepEqual(compiled.batch.operations[1], {
    op: "importFile",
    ref: "v1",
    file: "C:\\media\\clip.mp4",
    as: "footage",
    sequence: false,
    frameRate: null,
    folder: null
  });
  assert.deepEqual(compiled.batch.operations[2], {
    op: "importFile",
    ref: "seq1",
    file: "C:\\media\\shot_0001.png",
    as: "footage",
    sequence: true,
    frameRate: 24,
    folder: { ref: "f1" }
  });

  // Refusals:
  // 1. importFile in comp target
  const cCtx = planContext();
  assert.equal(
    validatePlan(
      compPlan(
        [{ op: "importFile", ref: "v1", file: "C:\\media\\clip.mp4" }],
        cCtx.comp.id,
        cCtx.revision
      ),
      cCtx
    )?.code,
    "VALIDATION_FAILED"
  );
  // 2. as: comp on non-psd/ai
  assert.equal(
    planProblem(
      projPlan([{ op: "importFile", ref: "v1", file: "C:\\media\\clip.png", as: "comp" }])
    )?.code,
    "INVALID_VALUE"
  );
  // 3. sequence on video/audio/vector
  assert.equal(
    planProblem(
      projPlan([{ op: "importFile", ref: "v1", file: "C:\\media\\clip.mp4", sequence: true }])
    )?.code,
    "INVALID_VALUE"
  );
  assert.equal(
    planProblem(
      projPlan([{ op: "importFile", ref: "v1", file: "C:\\media\\logo.svg", sequence: true }])
    )?.code,
    "INVALID_VALUE"
  );
  // 4. sequence + as: comp
  assert.equal(
    planProblem(
      projPlan([
        { op: "importFile", ref: "p1", file: "C:\\media\\ui.psd", as: "comp", sequence: true }
      ])
    )?.code,
    "INVALID_VALUE"
  );
  // 5. frameRate without sequence
  assert.equal(
    planProblem(
      projPlan([{ op: "importFile", ref: "v1", file: "C:\\media\\clip.png", frameRate: 24 }])
    )?.code,
    "INVALID_VALUE"
  );
  // 6. frameRate out of range
  assert.equal(
    planProblem(
      projPlan([
        {
          op: "importFile",
          ref: "v1",
          file: "C:\\media\\a_001.png",
          sequence: true,
          frameRate: 121
        }
      ])
    )?.code,
    "INVALID_VALUE"
  );
  // 7. folder ref pointing to non-folder
  assert.equal(
    planProblem(
      projPlan([
        { op: "importFile", ref: "v1", file: "C:\\media\\clip.mp4" },
        { op: "importFile", ref: "v2", file: "C:\\media\\a.png", folder: { ref: "v1" } }
      ])
    )?.code,
    "INVALID_VALUE"
  );
  // 8. maxImportsPerPlan
  const tooMany = Array.from(
    { length: BATCH_CONTRACT.importFile.maxImportsPerPlan + 1 },
    (_, i) => ({
      op: "importFile" as const,
      ref: "i" + i,
      file: `C:\\media\\f${i}.png`
    })
  );
  assert.equal(planProblem(projPlan(tooMany))?.code, "LIMIT_EXCEEDED");
});

test("placeItem validates comp-targeted and project-targeted addressing", () => {
  const pCtx = projectContext();
  const oneStep = projPlan(
    [
      { op: "createComp", ref: "c1", size: [1920, 1080], frameRate: 30, durationFrames: 90 },
      { op: "importFile", ref: "v1", file: "C:\\media\\clip.mp4" },
      {
        op: "placeItem",
        ref: "l1",
        comp: { ref: "c1" },
        item: { ref: "v1" },
        position: [960, 540],
        startFrame: 10
      }
    ],
    pCtx.revision
  );
  assert.equal(validatePlan(oneStep, pCtx), undefined);
  const compiled = compilePlan(oneStep, pCtx);
  assert.equal(compiled.batch.operations[2]!.op, "placeItem");

  // Project-targeted placeItem without comp refused
  assert.equal(
    planProblem(
      projPlan([
        { op: "importFile", ref: "v1", file: "C:\\media\\clip.mp4" },
        { op: "placeItem", ref: "l1", item: { ref: "v1" } }
      ])
    )?.code,
    "VALIDATION_FAILED"
  );
  // Project-targeted placeItem with above refused
  assert.equal(
    planProblem(
      projPlan([
        { op: "importFile", ref: "v1", file: "C:\\media\\clip.mp4" },
        { op: "placeItem", ref: "l1", comp: { id: 12 }, item: { ref: "v1" }, above: { id: 1 } }
      ])
    )?.code,
    "VALIDATION_FAILED"
  );
  // Placing a folder refused
  assert.equal(
    planProblem(
      projPlan([
        { op: "createFolder", ref: "f1", name: "F" },
        { op: "placeItem", ref: "l1", comp: { id: 12 }, item: { ref: "f1" } }
      ])
    )?.code,
    "INVALID_VALUE"
  );
  // Placing comp inside itself refused
  assert.equal(
    planProblem(
      projPlan([
        { op: "createComp", ref: "c1", size: [1920, 1080], frameRate: 30, durationFrames: 90 },
        { op: "placeItem", ref: "l1", comp: { ref: "c1" }, item: { ref: "c1" } }
      ])
    )?.code,
    "UNSUPPORTED"
  );

  // Comp-targeted placeItem
  const cCtx = planContext();
  const cPlan = compPlan(
    [{ op: "placeItem", ref: "p1", item: { id: 500 }, position: [960, 540], startFrame: 5 }],
    cCtx.comp.id,
    cCtx.revision
  );
  assert.equal(validatePlan(cPlan, cCtx), undefined);
  // Comp-targeted cross-comp refused
  assert.equal(
    validatePlan(
      compPlan(
        [{ op: "placeItem", ref: "p1", comp: { id: 999 }, item: { id: 500 } }],
        cCtx.comp.id,
        cCtx.revision
      ),
      cCtx
    )?.code,
    "VALIDATION_FAILED"
  );
  // Comp-targeted startFrame past comp duration refused
  assert.equal(
    validatePlan(
      compPlan(
        [{ op: "placeItem", ref: "p1", item: { id: 500 }, startFrame: 9999 }],
        cCtx.comp.id,
        cCtx.revision
      ),
      cCtx
    )?.code,
    "INVALID_VALUE"
  );
});

test("replaceSource and replaceFootage validate targets and refusals", () => {
  const cCtx = planContext();
  // replaceSource on newly placed footage/precomp allowed
  const okSwap = compPlan(
    [
      { op: "placeItem", ref: "l1", item: { id: 500 } },
      { op: "replaceSource", layer: { ref: "l1" }, item: { id: 501 } }
    ],
    cCtx.comp.id,
    cCtx.revision
  );
  assert.equal(validatePlan(okSwap, cCtx), undefined);

  // replaceSource on text/shape/null/solid/adjustment refused
  for (const creator of [
    {
      op: "createText" as const,
      ref: "x",
      text: "Hi",
      style: { font: "ArialMT", size: 48, fill: "#FFFFFF" },
      position: [100, 100] as [number, number]
    },
    {
      op: "createShape" as const,
      ref: "x",
      shape: "rect" as const,
      size: [100, 100] as [number, number],
      fill: "#FFFFFF",
      position: [100, 100] as [number, number]
    },
    { op: "createNull" as const, ref: "x", position: [100, 100] as [number, number] },
    {
      op: "createSolid" as const,
      ref: "x",
      size: [100, 100] as [number, number],
      fill: "#FFFFFF",
      position: [100, 100] as [number, number]
    },
    { op: "createAdjustment" as const, ref: "x" }
  ]) {
    const res = validatePlan(
      compPlan(
        [creator, { op: "replaceSource", layer: { ref: "x" }, item: { id: 501 } }],
        cCtx.comp.id,
        cCtx.revision
      ),
      cCtx
    );
    assert.equal(res?.code, "UNSUPPORTED", `replaceSource on ${creator.op} refused`);
  }

  // replaceSource with own comp refused
  assert.equal(
    validatePlan(
      compPlan(
        [
          { op: "placeItem", ref: "l1", item: { id: 500 } },
          { op: "replaceSource", layer: { ref: "l1" }, item: { id: cCtx.comp.id } }
        ],
        cCtx.comp.id,
        cCtx.revision
      ),
      cCtx
    )?.code,
    "UNSUPPORTED"
  );

  // replaceFootage in project target allowed
  const pCtx = projectContext();
  assert.equal(
    validatePlan(
      projPlan(
        [{ op: "replaceFootage", item: { id: 500 }, file: "C:\\media\\v2.mp4" }],
        pCtx.revision
      ),
      pCtx
    ),
    undefined
  );
  // replaceFootage sequence on non-image refused
  assert.equal(
    planProblem(
      projPlan([
        { op: "replaceFootage", item: { id: 500 }, file: "C:\\media\\v2.mp4", sequence: true }
      ])
    )?.code,
    "INVALID_VALUE"
  );
  // replaceFootage on comp ref refused
  assert.equal(
    planProblem(
      projPlan([
        { op: "createComp", ref: "c1", size: [1920, 1080], frameRate: 30, durationFrames: 90 },
        { op: "replaceFootage", item: { ref: "c1" }, file: "C:\\media\\v2.png" }
      ])
    )?.code,
    "UNSUPPORTED"
  );
  // replaceFootage in comp target refused
  assert.equal(
    validatePlan(
      compPlan(
        [{ op: "replaceFootage", item: { id: 500 }, file: "C:\\media\\v2.png" }],
        cCtx.comp.id,
        cCtx.revision
      ),
      cCtx
    )?.code,
    "VALIDATION_FAILED"
  );
});

test("D34 review: the JSON-schema file pattern accepts any case of whitelisted extensions", () => {
  // The schema pattern carries no regex flags, so the character classes
  // themselves must accept upper/lower case (camera files .MP4/.MOV).
  const schemaPattern = new RegExp(BATCH_CONTRACT.importFile.pattern);
  for (const file of [
    "C:\\media\\clip.MP4",
    "C:\\media\\CLIP.MoV",
    "C:\\media\\shot_0001.PNG",
    "C:\\media\\voice.WAV",
    "C:\\media\\logo.SVG",
    "C:\\media\\ui.PSD",
    "/Users/k/media/clip.MP4",
    "/Users/k/media/ui.PSD"
  ]) {
    assert.ok(schemaPattern.test(file), `${file} matches the schema pattern`);
    assert.ok(importFilePath(file), `${file} passes the TS validator`);
  }
  for (const file of [
    "C:\\media\\a.jsx",
    "C:\\media\\a.AEP",
    "C:\\media\\noext",
    "/\\server\\share\\a.mp4",
    "/tmp/%2e%2e/a.mp4"
  ]) {
    assert.ok(!schemaPattern.test(file), `${file} rejected by the schema pattern`);
    assert.ok(!importFilePath(file), `${file} rejected by the TS validator`);
  }
});

test("D34 review: same-plan placeItem cycles refuse INVALID_VALUE with the op index", () => {
  const pCtx = projectContext();
  const comp = (ref: string) =>
    ({
      op: "createComp" as const,
      ref,
      size: [1920, 1080] as [number, number],
      frameRate: 30,
      durationFrames: 90
    }) satisfies EditPlan["operations"][number];
  const place = (ref: string, compRef: string, itemRef: string) =>
    ({
      op: "placeItem" as const,
      ref,
      comp: { ref: compRef },
      item: { ref: itemRef }
    }) satisfies EditPlan["operations"][number];
  // A into B, then B into A: the second op closes a cycle.
  const cyclic = planProblem(
    projPlan([comp("a"), comp("b"), place("l1", "b", "a"), place("l2", "a", "b")], pCtx.revision)
  );
  assert.equal(cyclic?.code, "INVALID_VALUE");
  assert.equal(cyclic?.operationIndex, 3);
  // A into B, then A into C: no cycle, allowed.
  assert.equal(
    planProblem(
      projPlan(
        [comp("a"), comp("b"), comp("c"), place("l1", "b", "a"), place("l2", "c", "a")],
        pCtx.revision
      )
    ),
    undefined
  );
  // Longer chain: A into B, B into C, then C into A refuses.
  const cyclicChain = planProblem(
    projPlan(
      [
        comp("a"),
        comp("b"),
        comp("c"),
        place("l1", "b", "a"),
        place("l2", "c", "b"),
        place("l3", "a", "c")
      ],
      pCtx.revision
    )
  );
  assert.equal(cyclicChain?.code, "INVALID_VALUE");
  assert.equal(cyclicChain?.operationIndex, 5);
});

test("D34 review: replaceFootage refuses a kind change against a same-plan import", () => {
  const pCtx = projectContext();
  // video -> audio refuses
  assert.equal(
    planProblem(
      projPlan(
        [
          { op: "importFile", ref: "v", file: "C:\\media\\clip.mp4" },
          { op: "replaceFootage", item: { ref: "v" }, file: "C:\\media\\tone.wav" }
        ],
        pCtx.revision
      )
    )?.code,
    "INVALID_VALUE"
  );
  // audio -> video refuses
  assert.equal(
    planProblem(
      projPlan(
        [
          { op: "importFile", ref: "a", file: "C:\\media\\tone.wav" },
          { op: "replaceFootage", item: { ref: "a" }, file: "C:\\media\\clip.mp4" }
        ],
        pCtx.revision
      )
    )?.code,
    "INVALID_VALUE"
  );
  // still -> video refuses
  assert.equal(
    planProblem(
      projPlan(
        [
          { op: "importFile", ref: "s", file: "C:\\media\\still.png" },
          { op: "replaceFootage", item: { ref: "s" }, file: "C:\\media\\clip.mov" }
        ],
        pCtx.revision
      )
    )?.code,
    "INVALID_VALUE"
  );
  // video -> video (different extension) and still -> still are allowed
  assert.equal(
    planProblem(
      projPlan(
        [
          { op: "importFile", ref: "v", file: "C:\\media\\clip.mp4" },
          { op: "replaceFootage", item: { ref: "v" }, file: "C:\\media\\other.MOV" }
        ],
        pCtx.revision
      )
    ),
    undefined
  );
  assert.equal(
    planProblem(
      projPlan(
        [
          { op: "importFile", ref: "s", file: "C:\\media\\a.png" },
          { op: "replaceFootage", item: { ref: "s" }, file: "C:\\media\\b.JPG" }
        ],
        pCtx.revision
      )
    ),
    undefined
  );
});

test("D34 review: replaceSource allows 3D layers (replacing a source keeps 3D state)", () => {
  const cCtx = planContext();
  const threeDContext = structuredClone(cCtx);
  threeDContext.comp.layerCount = 2;
  threeDContext.layers.push({
    ...structuredClone(threeDContext.layers[0]!),
    id: 900,
    type: "footage",
    threeD: true,
    vectors: null,
    textAnimators: null
  });
  assert.equal(
    validatePlan(
      compPlan(
        [{ op: "replaceSource", layer: { id: 900 }, item: { id: 501 } }],
        threeDContext.comp.id,
        threeDContext.revision
      ),
      threeDContext
    ),
    undefined
  );
  // Locked layers still refuse.
  const lockedContext = structuredClone(threeDContext);
  lockedContext.layers[1]!.locked = true;
  assert.equal(
    validatePlan(
      compPlan(
        [{ op: "replaceSource", layer: { id: 900 }, item: { id: 501 } }],
        lockedContext.comp.id,
        lockedContext.revision
      ),
      lockedContext
    )?.code,
    "LAYER_LOCKED"
  );
});
