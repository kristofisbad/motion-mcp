import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { validateHostResult, type HostResult } from "@motion-mcp/contracts";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

function native() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "imp", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const projectRev = () => {
    const res = call("inspectProject", {});
    assert.equal(res.status, "ok");
    return res.revision!;
  };
  const compRev = (compId = 12) => {
    const res = call("inspectComp", { compId });
    assert.equal(res.status, "ok");
    return res.revision!;
  };
  const applyProject = (operations: unknown[]) => {
    const rev = projectRev();
    evaluate("events.length = 0");
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "import_test",
        summary: "Import test",
        compId: null,
        expectRevision: rev,
        operations
      }
    });
  };
  const applyComp = (operations: unknown[], compId = 12) => {
    const rev = compRev(compId);
    evaluate("events.length = 0");
    return call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "import_comp_test",
        summary: "Import comp test",
        compId,
        expectRevision: rev,
        operations
      }
    });
  };
  return { evaluate, call, projectRev, compRev, applyProject, applyComp };
}

test("ES3 host importFile imports still, audio, sequence with frameRate, SVG, and layered PSD as comp", () => {
  const h = native();
  h.evaluate(`
    stubFiles["C:\\\\media\\\\still.png"] = { length: 1024, width: 800, height: 600, isStill: true };
    stubFiles["C:\\\\media\\\\tone.wav"] = { length: 4096, width: 0, height: 0, hasVideo: false, hasAudio: true, duration: 1.5, isStill: false };
    stubFiles["C:\\\\media\\\\seq_001.png"] = { length: 512, width: 640, height: 360, isStill: false, frameRate: 30, duration: 0.1 };
    stubFiles["C:\\\\media\\\\icon.svg"] = { length: 256, width: 128, height: 128, isStill: true };
    stubFiles["C:\\\\media\\\\ui.psd"] = { length: 8192, width: 1920, height: 1080, canImportAsComp: true };
    stubFiles["C:\\\\media\\\\nosvg.svg"] = { length: 256, width: 128, height: 128, importable: false };
  `);

  const res = h.applyProject([
    {
      op: "importFile",
      ref: "img",
      file: "C:\\media\\still.png",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    },
    {
      op: "importFile",
      ref: "aud",
      file: "C:\\media\\tone.wav",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    },
    {
      op: "importFile",
      ref: "seq",
      file: "C:\\media\\seq_001.png",
      as: "footage",
      sequence: true,
      frameRate: 24,
      folder: null
    },
    {
      op: "importFile",
      ref: "vec",
      file: "C:\\media\\icon.svg",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    },
    {
      op: "importFile",
      ref: "psd",
      file: "C:\\media\\ui.psd",
      as: "compCroppedLayers",
      sequence: false,
      frameRate: null,
      folder: null
    },
    // Place same-plan imported footage and audio into existing comp 12 in one plan step!
    {
      op: "placeItem",
      ref: "lImg",
      item: { ref: "img" },
      comp: { id: 12 },
      name: "Hero Still",
      position: [960, 540],
      startFrame: 0,
      above: null
    },
    {
      op: "placeItem",
      ref: "lAud",
      item: { ref: "aud" },
      comp: { id: 12 },
      name: "Tone",
      position: null,
      startFrame: 5,
      above: null
    }
  ]);
  assert.equal(res.status, "ok", JSON.stringify(res));
  const data = res.data as {
    createdSourceRefs: Record<string, number>;
    createdCompRefs: Record<string, number>;
    createdFolderIds: number[];
    importedItems: {
      ref: string;
      itemId: number;
      kind: string;
      layerCount: number | null;
      layersFolderId: number | null;
      folderId: number;
    }[];
  };
  assert.equal(data.importedItems.length, 5);
  assert.equal(data.importedItems[0]!.kind, "footage");
  assert.equal(data.importedItems[0]!.layerCount, null);
  assert.equal(data.importedItems[4]!.kind, "comp");
  assert.equal(data.importedItems[4]!.layerCount, 1);
  assert.ok(
    data.importedItems[4]!.layersFolderId !== null,
    "layered PSD auxiliary folder reported"
  );
  // Motion MCP Assets folder created once + 1 PSD Layers folder = 2
  assert.equal(data.createdFolderIds.length, 2);

  // Sequence conformFrameRate was set to 24
  const seqId = data.createdSourceRefs.seq!;
  const seqFps = h.evaluate<number>(
    `(function(){ for(var i=0;i<nativeItems.length;i++) if(nativeItems[i].id===${seqId}) return nativeItems[i].mainSource.conformFrameRate; return -1; })()`
  );
  assert.equal(seqFps, 24);

  // listItems reports footageKind, durationFrames, frameRate, hasVideo, hasAudio, width, height
  const listed = h.call("listItems", { type: "footage" });
  assert.equal(listed.status, "ok");
  const items = (listed.data as { items: Record<string, unknown>[] }).items;
  const byId = new Map(items.map((entry) => [entry.id as number, entry]));
  assert.equal(byId.get(data.createdSourceRefs.img!)?.footageKind, "still");
  assert.equal(byId.get(data.createdSourceRefs.img!)?.width, 800);
  assert.equal(byId.get(data.createdSourceRefs.img!)?.height, 600);
  assert.equal(byId.get(data.createdSourceRefs.aud!)?.footageKind, "audio");
  assert.equal(byId.get(data.createdSourceRefs.aud!)?.hasVideo, false);
  assert.equal(byId.get(data.createdSourceRefs.aud!)?.hasAudio, true);
  assert.equal(byId.get(data.createdSourceRefs.seq!)?.footageKind, "sequence");
  assert.equal(byId.get(data.createdSourceRefs.vec!)?.footageKind, "vector");

  // Unimportable SVG refuses UNSUPPORTED cleanly before any mutation
  const badSvg = h.applyProject([
    {
      op: "importFile",
      ref: "bad",
      file: "C:\\media\\nosvg.svg",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    }
  ]);
  assert.equal(badSvg.status, "error");
  assert.equal(badSvg.error?.code, "UNSUPPORTED");
  assert.equal(h.evaluate<number>("events.length"), 0);

  // Missing file refuses INVALID_VALUE cleanly
  const missing = h.applyProject([
    {
      op: "importFile",
      ref: "miss",
      file: "C:\\media\\nope.png",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    }
  ]);
  assert.equal(missing.status, "error");
  assert.equal(missing.error?.code, "INVALID_VALUE");
});

test("ES3 host placeItem, replaceSource and replaceFootage execute and enforce all refusals", () => {
  const h = native();
  h.evaluate(`
    stubFiles["C:\\\\media\\\\a.png"] = { length: 1024, width: 400, height: 300, isStill: true };
    stubFiles["C:\\\\media\\\\b.png"] = { length: 2048, width: 600, height: 400, isStill: true };
    stubFiles["C:\\\\media\\\\seq_001.png"] = { length: 512, width: 640, height: 360, isStill: false };
    stubFiles["C:\\\\media\\\\sfx.wav"] = { length: 2048, width: 0, height: 0, hasVideo: false, hasAudio: true, duration: 1, isStill: false };
  `);
  const imp = h.applyProject([
    {
      op: "importFile",
      ref: "a",
      file: "C:\\media\\a.png",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    },
    {
      op: "importFile",
      ref: "b",
      file: "C:\\media\\b.png",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    },
    {
      op: "importFile",
      ref: "aud",
      file: "C:\\media\\sfx.wav",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    }
  ]);
  assert.equal(imp.status, "ok");
  const ids = (imp.data as { createdSourceRefs: Record<string, number> }).createdSourceRefs;

  // Audio-only placeItem with explicit position is refused
  const badAudioPos = h.applyComp([
    {
      op: "placeItem",
      ref: "la",
      item: { id: ids.aud! },
      comp: null,
      name: null,
      position: [100, 100],
      startFrame: 0,
      above: null
    }
  ]);
  assert.equal(badAudioPos.status, "error");
  assert.equal(badAudioPos.error?.code, "INVALID_VALUE");

  // Place footage A in comp 12, then replaceSource with footage B
  const placed = h.applyComp([
    {
      op: "placeItem",
      ref: "l1",
      item: { id: ids.a! },
      comp: null,
      name: "Clip",
      position: [500, 500],
      startFrame: 0,
      above: null
    },
    { op: "replaceSource", layer: { ref: "l1" }, item: { id: ids.b! } }
  ]);
  assert.equal(placed.status, "ok", JSON.stringify(placed));
  const layerId = (placed.data as { createdRefs: Record<string, number> }).createdRefs.l1!;
  const newSourceId = h.evaluate<number>(
    `(function(){ for(var i=0;i<allLayers.length;i++) if(allLayers[i].id===${layerId}) return allLayers[i].source.id; return -1; })()`
  );
  assert.equal(newSourceId, ids.b!);

  // replaceSource on solid layer refuses UNSUPPORTED
  const solidSwap = h.applyComp([
    {
      op: "createSolid",
      ref: "s1",
      name: "S",
      size: [100, 100],
      fill: [1, 0, 0],
      position: [100, 100]
    },
    { op: "replaceSource", layer: { ref: "s1" }, item: { id: ids.b! } }
  ]);
  assert.equal(solidSwap.status, "error");
  assert.equal(solidSwap.error?.code, "UNSUPPORTED");

  // replaceSource with own comp refuses UNSUPPORTED
  const selfSwap = h.applyComp([{ op: "replaceSource", layer: { id: layerId }, item: { id: 12 } }]);
  assert.equal(selfSwap.status, "error");
  assert.equal(selfSwap.error?.code, "UNSUPPORTED");

  // replaceFootage replaces file and sequence
  const repl = h.applyProject([
    { op: "replaceFootage", item: { id: ids.a! }, file: "C:\\media\\b.png", sequence: false },
    { op: "replaceFootage", item: { id: ids.b! }, file: "C:\\media\\seq_001.png", sequence: true }
  ]);
  assert.equal(repl.status, "ok", JSON.stringify(repl));

  // replaceFootage on comp refuses UNSUPPORTED
  const replComp = h.applyProject([
    { op: "replaceFootage", item: { id: 12 }, file: "C:\\media\\b.png", sequence: false }
  ]);
  assert.equal(replComp.status, "error");
  assert.equal(replComp.error?.code, "UNSUPPORTED");

  // replaceFootage on solid or placeholder refuses UNSUPPORTED
  const solidId = h.evaluate<number>(`nativeSource("Solid", [100,100], [1,1,1], 1).id`);
  const replSolid = h.applyProject([
    { op: "replaceFootage", item: { id: solidId }, file: "C:\\media\\b.png", sequence: false }
  ]);
  assert.equal(replSolid.status, "error");
  assert.equal(replSolid.error?.code, "UNSUPPORTED");

  const placeholderId = h.evaluate<number>(
    `(function(){ var f=new FootageItem(); f.id=nextItemId++; f.name="PH"; f.mainSource=new PlaceholderSource(); f.parentFolder=rootFolder; nativeItems.push(f); app.project.numItems=nativeItems.length; return f.id; })()`
  );
  const replPh = h.applyProject([
    { op: "replaceFootage", item: { id: placeholderId }, file: "C:\\media\\b.png", sequence: false }
  ]);
  assert.equal(replPh.status, "error");
  assert.equal(replPh.error?.code, "UNSUPPORTED");
});

test("ES3 host D34 review: layered import only claims items created by that import", () => {
  const h = native();
  h.evaluate(`
    stubFiles["C:\\\\media\\\\ui.psd"] = { length: 8192, width: 1920, height: 1080, canImportAsComp: true };
  `);
  const res = h.applyProject([
    { op: "createFolder", ref: "F", name: "My Folder", parent: { root: true } },
    {
      op: "importFile",
      ref: "psd",
      file: "C:\\media\\ui.psd",
      as: "comp",
      sequence: false,
      frameRate: null,
      folder: { ref: "F" }
    }
  ]);
  assert.equal(res.status, "ok", JSON.stringify(res));
  const data = res.data as {
    createdFolderRefs: Record<string, number>;
    createdFolderIds: number[];
    importedItems: { layersFolderId: number | null; itemId: number; folderId: number }[];
  };
  const folderId = data.createdFolderRefs.F!;
  const entry = data.importedItems[0]!;
  // The layers folder is the import's auxiliary folder, never the target folder F.
  assert.ok(entry.layersFolderId !== null);
  assert.notEqual(entry.layersFolderId, folderId);
  assert.deepEqual(data.createdFolderIds, [entry.layersFolderId]);
  // F was created earlier in the same plan: not re-marked, not moved, not self-parented.
  assert.equal(entry.folderId, folderId);
  const folderParentId = h.evaluate<number>(
    `(function(){ for(var i=0;i<nativeItems.length;i++) if(nativeItems[i].id===${folderId}) return nativeItems[i].parentFolder.id; return -1; })()`
  );
  assert.equal(folderParentId, 1);
  const folderComment = h.evaluate<string>(
    `(function(){ for(var i=0;i<nativeItems.length;i++) if(nativeItems[i].id===${folderId}) return nativeItems[i].comment; return ""; })()`
  );
  // markCreated appends the marker, so a re-marked folder would carry it twice.
  assert.equal(
    folderComment.split("AEMotionAgent:v1").length - 1,
    1,
    "same-plan folder is not re-marked by the import"
  );
});

test("ES3 host D34 review: same-plan placeItem cycles refuse INVALID_VALUE before any mutation", () => {
  const h = native();
  const res = h.applyProject([
    {
      op: "createComp",
      ref: "a",
      name: "A",
      size: [640, 480],
      pixelAspect: 1,
      frameRate: 30,
      durationFrames: 90,
      background: [0, 0, 0]
    },
    {
      op: "createComp",
      ref: "b",
      name: "B",
      size: [640, 480],
      pixelAspect: 1,
      frameRate: 30,
      durationFrames: 90,
      background: [0, 0, 0]
    },
    {
      op: "placeItem",
      ref: "l1",
      item: { ref: "a" },
      comp: { ref: "b" },
      name: null,
      position: null,
      startFrame: 0,
      above: null
    },
    {
      op: "placeItem",
      ref: "l2",
      item: { ref: "b" },
      comp: { ref: "a" },
      name: null,
      position: null,
      startFrame: 0,
      above: null
    }
  ]);
  assert.equal(res.status, "error");
  assert.equal(res.error?.code, "INVALID_VALUE");
  assert.equal((res.error as { operationIndex?: number }).operationIndex, 3);
  assert.equal(h.evaluate<number>("events.length"), 0);
  // The non-cyclic direction works.
  const ok = h.applyProject([
    {
      op: "createComp",
      ref: "a",
      name: "A",
      size: [640, 480],
      pixelAspect: 1,
      frameRate: 30,
      durationFrames: 90,
      background: [0, 0, 0]
    },
    {
      op: "createComp",
      ref: "b",
      name: "B",
      size: [640, 480],
      pixelAspect: 1,
      frameRate: 30,
      durationFrames: 90,
      background: [0, 0, 0]
    },
    {
      op: "placeItem",
      ref: "l1",
      item: { ref: "a" },
      comp: { ref: "b" },
      name: null,
      position: null,
      startFrame: 0,
      above: null
    }
  ]);
  assert.equal(ok.status, "ok", JSON.stringify(ok));
});

test("ES3 host D34 review: replaceFootage reports usedIn and refuses kind changes", () => {
  const h = native();
  h.evaluate(`
    stubFiles["C:\\\\media\\\\a.png"] = { length: 1024, width: 400, height: 300, isStill: true };
    stubFiles["C:\\\\media\\\\b.png"] = { length: 2048, width: 600, height: 400, isStill: true };
    stubFiles["C:\\\\media\\\\clip.mp4"] = { length: 99999, width: 1920, height: 1080, hasVideo: true, hasAudio: true, duration: 3, isStill: false, frameRate: 30 };
    stubFiles["C:\\\\media\\\\clip2.mov"] = { length: 88888, width: 1920, height: 1080, hasVideo: true, hasAudio: false, duration: 2, isStill: false, frameRate: 24 };
    stubFiles["C:\\\\media\\\\tone.wav"] = { length: 4096, width: 0, height: 0, hasVideo: false, hasAudio: true, duration: 1.5, isStill: false };
  `);
  const imp = h.applyProject([
    {
      op: "importFile",
      ref: "a",
      file: "C:\\media\\a.png",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    },
    {
      op: "importFile",
      ref: "vid",
      file: "C:\\media\\clip.mp4",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    },
    {
      op: "placeItem",
      ref: "l1",
      item: { ref: "a" },
      comp: { id: 12 },
      name: null,
      position: null,
      startFrame: 0,
      above: null
    }
  ]);
  assert.equal(imp.status, "ok", JSON.stringify(imp));
  const ids = (imp.data as { createdSourceRefs: Record<string, number> }).createdSourceRefs;

  // still -> still works and reports the comp using the item
  const repl = h.applyProject([
    { op: "replaceFootage", item: { id: ids.a! }, file: "C:\\media\\b.png", sequence: false }
  ]);
  assert.equal(repl.status, "ok", JSON.stringify(repl));
  const replaced = (repl.data as { replacedFootage: { itemId: number; usedIn: number[] }[] })
    .replacedFootage;
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0]!.itemId, ids.a);
  assert.deepEqual(replaced[0]!.usedIn, [12]);

  // still -> video refuses INVALID_VALUE
  const stillToVideo = h.applyProject([
    { op: "replaceFootage", item: { id: ids.a! }, file: "C:\\media\\clip.mp4", sequence: false }
  ]);
  assert.equal(stillToVideo.status, "error");
  assert.equal(stillToVideo.error?.code, "INVALID_VALUE");

  // video -> audio refuses INVALID_VALUE; video -> video works
  const videoToAudio = h.applyProject([
    { op: "replaceFootage", item: { id: ids.vid! }, file: "C:\\media\\tone.wav", sequence: false }
  ]);
  assert.equal(videoToAudio.status, "error");
  assert.equal(videoToAudio.error?.code, "INVALID_VALUE");
  const videoToVideo = h.applyProject([
    { op: "replaceFootage", item: { id: ids.vid! }, file: "C:\\media\\clip2.mov", sequence: false }
  ]);
  assert.equal(videoToVideo.status, "ok", JSON.stringify(videoToVideo));
});

test("ES3 host D34 review: footageKind classifies gif as video, missing/placeholder, audio durations", () => {
  const h = native();
  h.evaluate(`
    stubFiles["C:\\\\media\\\\anim.gif"] = { length: 2048, width: 320, height: 240, isStill: false };
    stubFiles["C:\\\\media\\\\tone.wav"] = { length: 4096, width: 0, height: 0, hasVideo: false, hasAudio: true, duration: 1.5, isStill: false };
    stubFiles["C:\\\\media\\\\tone30.wav"] = { length: 4096, width: 0, height: 0, hasVideo: false, hasAudio: true, duration: 2, isStill: false, frameRate: 30 };
  `);
  const imp = h.applyProject([
    {
      op: "importFile",
      ref: "gif",
      file: "C:\\media\\anim.gif",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    },
    {
      op: "importFile",
      ref: "aud",
      file: "C:\\media\\tone.wav",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    },
    {
      op: "importFile",
      ref: "aud30",
      file: "C:\\media\\tone30.wav",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    }
  ]);
  assert.equal(imp.status, "ok", JSON.stringify(imp));
  const ids = (imp.data as { createdSourceRefs: Record<string, number> }).createdSourceRefs;
  // A missing-file footage item and a placeholder classify as missing/placeholder.
  const missingId = h.evaluate<number>(
    `(function(){ var f=new FootageItem(); f.id=nextItemId++; f.name="gone.mp4"; f.hasVideo=true; f.hasAudio=false; f.usedIn=[]; f.frameRate=0; f.frameDuration=0; f.duration=0; f.width=0; f.height=0; var s=new FileSource(); s.file=new File("C:\\\\\\\\media\\\\\\\\gone.mp4"); s.isStill=false; f.mainSource=s; f.parentFolder=rootFolder; nativeItems.push(f); app.project.numItems=nativeItems.length; return f.id; })()`
  );
  const placeholderId = h.evaluate<number>(
    `(function(){ var f=new FootageItem(); f.id=nextItemId++; f.name="PH"; f.hasVideo=false; f.hasAudio=false; f.usedIn=[]; f.frameRate=0; f.frameDuration=0; f.duration=0; f.width=0; f.height=0; f.mainSource=new PlaceholderSource(); f.parentFolder=rootFolder; nativeItems.push(f); app.project.numItems=nativeItems.length; return f.id; })()`
  );
  const listed = h.call("listItems", { type: "footage" });
  assert.equal(listed.status, "ok");
  const items = (listed.data as { items: Record<string, unknown>[] }).items;
  const byId = new Map(items.map((entry) => [entry.id as number, entry]));
  assert.equal(byId.get(ids.gif!)?.footageKind, "video", "animated GIF is video");
  assert.equal(byId.get(missingId)?.footageKind, "missing");
  assert.equal(byId.get(placeholderId)?.footageKind, "placeholder");
  // Audio-only without a frame duration: durationSeconds + frameRate null.
  const aud = byId.get(ids.aud!)!;
  assert.equal(aud.footageKind, "audio");
  assert.equal(aud.durationFrames, null);
  assert.equal(aud.durationSeconds, 1.5);
  assert.equal(aud.frameRate, null);
  // Audio-only with frameDuration > 0: durationFrames at the 1/frameDuration rate.
  const aud30 = byId.get(ids.aud30!)!;
  assert.equal(aud30.footageKind, "audio");
  assert.equal(aud30.durationFrames, 60);
  assert.equal(aud30.frameRate, 30);
});

test("ES3 host importFile accepts macOS POSIX paths and refuses traversal or ~", () => {
  const h = native();
  h.evaluate(`
    stubFiles["/Users/k/media/clip.mp4"] = { length: 1024, width: 1920, height: 1080, isStill: false, duration: 2, frameRate: 24 };
  `);
  const ok = h.applyProject([
    {
      op: "importFile",
      ref: "vid",
      file: "/Users/k/media/clip.mp4",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    }
  ]);
  assert.equal(ok.status, "ok", JSON.stringify(ok.error));
  for (const bad of [
    "~/media/clip.mp4",
    "/Users/k/../clip.mp4",
    "//server/clip.mp4",
    "/\\server\\share\\clip.mp4",
    "/\\\\?\\C:\\clip.mp4",
    "C:\\media\\%2e%2e\\clip.mp4",
    "C:\\media\\a%2fb.mp4",
    "C:\\media\\a%5cb.mp4",
    "/Users/k/%2e%2e/clip.mp4",
    "/Users/k/a%2fb.mp4",
    "/Users/k/a%5cb.mp4",
    "/Users/k/a.jsx"
  ]) {
    const res = h.applyProject([
      {
        op: "importFile",
        ref: "bad",
        file: bad,
        as: "footage",
        sequence: false,
        frameRate: null,
        folder: null
      }
    ]);
    assert.equal(res.error?.code, "INVALID_VALUE", bad);
  }
});

test("ES3 host project preflight refuses a positioned placeItem of a same-plan audio import", () => {
  const h = native();
  h.evaluate(`
    stubFiles["C:\\\\media\\\\sfx.wav"] = { length: 2048, width: 0, height: 0, hasVideo: false, hasAudio: true, duration: 1, isStill: false };
  `);
  const before = h.projectRev();
  const result = h.applyProject([
    {
      op: "importFile",
      ref: "aud",
      file: "C:\\media\\sfx.wav",
      as: "footage",
      sequence: false,
      frameRate: null,
      folder: null
    },
    {
      op: "placeItem",
      ref: "la",
      item: { ref: "aud" },
      comp: { id: 12 },
      name: null,
      position: [100, 100],
      startFrame: 0,
      above: null
    }
  ]);
  assert.equal(result.status, "error", JSON.stringify(result));
  assert.equal(result.error!.code, "INVALID_VALUE");
  assert.equal(result.error!.partialChanges, false, JSON.stringify(result.error));
  assert.equal(h.projectRev(), before);
});

test("ES3 host project preflight refuses comp cycles through several plan edges and native nesting", () => {
  const h = native();
  const ids = h.evaluate<number[]>(`(function () {
    app.beginUndoGroup("comps");
    var a = app.project.items.addComp("A", 100, 100, 1, 2, 30);
    var b = app.project.items.addComp("B", 100, 100, 1, 2, 30);
    var c = app.project.items.addComp("C", 100, 100, 1, 2, 30);
    var d = app.project.items.addComp("D", 100, 100, 1, 2, 30);
    var e = app.project.items.addComp("E", 100, 100, 1, 2, 30);
    d.layers.add(e);
    app.endUndoGroup();
    return [a.id, b.id, c.id, d.id, e.id];
  })()`);
  const [a, b, c, d, e] = ids as [number, number, number, number, number];
  const place = (item: number, comp: number) => ({
    op: "placeItem",
    ref: "p" + item + "_" + comp,
    item: { id: item },
    comp: { id: comp },
    name: null,
    position: null,
    startFrame: 0,
    above: null
  });
  for (const operations of [
    // A into B, A into C (a second container of A), then B into A.
    [place(a, b), place(a, c), place(b, a)],
    // D natively holds E: D into C, then C into E.
    [place(d, c), place(c, e)]
  ]) {
    const before = h.projectRev();
    const result = h.applyProject(operations);
    assert.equal(result.status, "error", JSON.stringify(operations));
    assert.equal(result.error?.code, "INVALID_VALUE", JSON.stringify(result.error));
    assert.equal(result.error?.partialChanges, false);
    assert.equal(h.projectRev(), before);
  }
});

// Field report 3: the stub's replaceSource kept Collapse Transformation
// settable only for comps and solids; AE keeps it true for vector files too.
// (Solids are not covered here: the stub's nativeSource solids predate this
// finding and lack hasVideo, which replaceSource also requires. The footage
// items are built from the stub's own primitives so this test still runs
// against an older stub and fails on the assertion, not on a missing helper.)
test("FR8b: stub replaceSource keeps collapse settable for vector footage", () => {
  const h = native();
  const [vectorOk, rasterOk] = h.evaluate<[boolean, boolean]>(
    "(function () {" +
      "app.beginUndoGroup('t');" +
      "function footage(name, path, isStill) {" +
      "  var item = new FootageItem(); item.id = nextItemId++; item.name = name;" +
      "  item.width = 100; item.height = 100; item.hasVideo = true; item.hasAudio = false;" +
      "  item.frameRate = 30; item.frameDuration = 1 / 30; item.duration = isStill ? 0 : 2;" +
      "  item.file = new File(path);" +
      "  var src = new FileSource(); src.file = item.file; src.isStill = !!isStill;" +
      "  item.mainSource = src; nativeItems.push(item);" +
      "  return item;" +
      "}" +
      "var vec = footage('Vec', '/media/vec.ai', true);" +
      "var ras = footage('Rast', '/media/rast.mov', false);" +
      "var lay = makeLayer('footage'); lay.source = ras; allLayers.unshift(lay);" +
      "lay.replaceSource(vec); var vectorOk = lay.canSetCollapseTransformation;" +
      "lay.replaceSource(ras); var rasterOk = lay.canSetCollapseTransformation;" +
      "app.endUndoGroup();" +
      "return [vectorOk, rasterOk];" +
      "})()"
  );
  assert.equal(vectorOk, true);
  assert.equal(rasterOk, false);
});
