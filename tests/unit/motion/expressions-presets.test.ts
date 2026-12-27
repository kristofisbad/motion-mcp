import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  BATCH_CONTRACT,
  expressionTextProblem,
  generatedPresetFile,
  outputCycleHash,
  outputCycleProblem,
  planProblem,
  presetFile,
  batchProblem,
  type EditPlan,
  type HostResult,
  type OutputCycleStop
} from "@motion-mcp/contracts";
import {
  applyExpressionsArg,
  applyPlan,
  capturePlanContext,
  compilePlan,
  expressionsEnabled,
  generatedPresetFolder,
  nodePresetIo,
  patchColoramaPreset,
  readColoramaCycle,
  setExpressionsOverride,
  validatePlan,
  writeExpressionsSetting,
  writeGeneratedPresets,
  type PresetIo
} from "@motion-mcp/core";
import { createAeMcpServer, TOOLS } from "../../../apps/mcp-server/src/server";
import { FakeAe, fakeEffect } from "../../fake-ae/fake-ae";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

// ---- helpers ----
async function withExpressionsAsync<T>(enabled: boolean, run: () => Promise<T>): Promise<T> {
  setExpressionsOverride(enabled);
  try {
    return await run();
  } finally {
    setExpressionsOverride(false);
  }
}
setExpressionsOverride(false);
async function planFor(ae: FakeAe, operations: unknown[], compId = 12) {
  const context = await capturePlanContext(ae, compId);
  const plan = {
    schemaVersion: 1,
    target: { compId, expectRevision: context.revision },
    intent: "Expressions and presets",
    assumptions: [],
    operations
  } as unknown as EditPlan;
  return { plan, context };
}
async function run(ae: FakeAe, operations: unknown[], options: Record<string, unknown> = {}) {
  const { plan, context } = await planFor(ae, operations);
  return applyPlan(ae, plan, context, { requestId: randomUUID(), ...options });
}
const COLORAMA = "APC Colorama";
const CYCLE: OutputCycleStop[] = [
  { pos: 0, color: "#FF0000" },
  { pos: 0.5, color: "#00FF00", alpha: 0.5 },
  { pos: 1, color: "#0000FF" }
];

// ---- expression text guard ----
const ACCEPTED = [
  "wiggle(2, 30)",
  "time * 90",
  "value + [Math.cos(time) * 100, Math.sin(time) * 100]",
  'thisComp.layer("Pivot").transform.position',
  'effect("Radius")("Slider")',
  "a / b",
  "(a + b) / 2",
  "x[0] / 2",
  "// the app and system are only words here\nvalue",
  '/* eval */ "system.callSystem(1)"',
  "n = 3; // $\nvalue * n",
  "'it\\'s' + \"app\"",
  "thisProperty.name == 'File' ? 1 : 2",
  "1.5 + 2e3 + 0x1F + .5 + 1.e2",
  "(1).toFixed(2) + 1.5.toFixed(1)",
  "'h\u00e9llo' == 'x' ? 1 : 2",
  "// comm\u00e9nt\nvalue",
  '["one", "two"][0]',
  '["a" + "b", "c"][idx]',
  'items[effect("Radius")("Slider")]',
  "this.position",
  // HTML-like comment markers inside strings and real comments are text, and a
  // spaced decrement compares fine.
  "n-- > 0",
  'a = "<!--" + "-->"',
  "// <!-- opener in a real comment\nvalue",
  "/* --> closer in a real comment */ value"
];
const REFUSED: [string, RegExp][] = [
  ["system.callSystem('calc')", /system/],
  ["x = eval('1')", /eval/],
  ["new Function('return 1')()", /Function/],
  ["File('c:/x').remove()", /File/],
  ["new Folder('c:/')", /Folder/],
  ["app.project.close()", /app/],
  ["$.global.x = 1", /\$/],
  ["require('fs')", /require/],
  ["import('x')", /import/],
  ["a.constructor", /constructor/],
  ["a.prototype", /prototype/],
  ["a.__proto__", /__proto__/],
  ["app.executeCommand(1)", /app/],
  ["x.writeln('a')", /writeln/],
  ["new XMLHttpRequest()", /XMLHttpRequest/],
  ["new Socket()", /Socket/],
  ["#include 'x.jsx'", /Directives/],
  ["@target aftereffects", /Directives/],
  ["\\u0073ystem.callSystem('x')", /Backslash/],
  ["'\\u0073ystem'", /Backslash-u/],
  ["'\\x61pp'", /Backslash-u/],
  ["`${system}`", /Template/],
  ["x = /re/.test(y)", /Regular expression/],
  // Regex literals could hide code from a naive string scan.
  ['/"/; system.callSystem("x"); /"/', /Regular expression/],
  ['if (1) /"/; system.callSystem("x"); /"/', /Regular expression/],
  ['return /"/', /Regular expression/],
  // After break/continue a "/" starts a regex in JavaScript, so the scanner
  // must refuse it instead of reading it as division and hiding the code after.
  [
    "for(var i=0;i<1;i++){if(0)break\n/'/.source; system.callSystem(1) //'\n}",
    /Regular expression/
  ],
  [
    "for(var i=0;i<2;i++){if(0)continue\n/'/.source; system.callSystem(1) //'\n}",
    /Regular expression/
  ],
  ["'unterminated", /Unterminated string/],
  ["/* open", /Unterminated comment/],
  // Names chained onto numbers and comments ended by other line terminators are scanned too.
  ["1..constructor.constructor('return this')()", /constructor/],
  ["0..__proto__", /__proto__/],
  ["1.5.prototype", /prototype/],
  ["1abc", /Numbers/],
  ["1 // x\r eval('1')", /eval/],
  ["1 // x\u2028 eval('1')", /ASCII/],
  ["1 // x\u2029 eval('1')", /ASCII/],
  ["value\u00a0+ 1", /ASCII/],
  // C1: bracket-index and string-literal denylist bypasses.
  ['this["sys"+"tem"]["callSystem"]("calc")', /this\[/],
  ['[]["constructor"]["constructor"]("return 1")()', /constructor/],
  ['this["ev"+"al"]("1")', /this\[/],
  ["this[k]", /this\[/],
  ["this /* comment */ [0]", /this\[/],
  ["(this)[k]", /this\[/],
  ["((0, this))[k]", /this\[/],
  ['a["eval"]("1")', /String indexing/],
  ['a["ev" + "al"]("1")', /String indexing/],
  ['a[("ev" + "al")]("1")', /String indexing/],
  ['a[prefix + "System"]', /String indexing/],
  ['a["call" + suffix]', /String indexing/],
  ['a[String("sys" + "tem")]', /String indexing/],
  ['a[["ev" + "al"][0]]', /String indexing/],
  ['x = {}["toString"]', /String indexing/],
  ['k = "constructor"', /constructor/],
  ["k = '__proto__'", /__proto__/],
  ['k = "prototype"', /prototype/],
  ['k = "c\\onstructor"', /constructor/],
  ['k = "con\\\nstructor"', /constructor/],
  ['k = "\\143onstructor"', /Octal/],
  ["", /1-4000/],
  ["x".repeat(4001), /1-4000/],
  // C2: HTML-like comments — V8 treats <!-- as a line comment anywhere and -->
  // at a line start, so scanner and engine would disagree about what is code.
  ["<!-- system.callSystem('x')", /HTML-like/],
  ["value <!-- hidden code", /HTML-like/],
  ["n-->0", /write a space/],
  ["-->", /HTML-like/],
  ["a = 1; --> trailing", /HTML-like/]
];
test("expression guard accepts plain expression code and refuses blocked tokens, escapes and ambiguous literals", () => {
  for (const text of ACCEPTED) assert.equal(expressionTextProblem(text), undefined, text);
  for (const [text, message] of REFUSED) {
    const problem = expressionTextProblem(text);
    assert.ok(problem !== undefined && message.test(problem), text + " -> " + problem);
  }
});

// ---- plan shapes and the off switch ----
function opPlan(operations: unknown[]) {
  return {
    schemaVersion: 1,
    target: { compId: 12, expectRevision: "r1-fixture" },
    intent: "x",
    assumptions: [],
    operations
  };
}
test("plan shapes: setExpression, applyPreset and outputCycle", () => {
  const good = [
    { op: "setExpression", layer: { id: 1 }, property: "rotation", expression: "time * 90" },
    { op: "setExpression", layer: { id: 1 }, property: "position", expression: null },
    {
      op: "setExpression",
      layer: { id: 1 },
      effect: { index: 1, matchName: "ADBE Slider Control" },
      property: "Slider",
      expression: "time"
    },
    { op: "applyPreset", layer: { id: 1 }, file: "C:\\Program Files\\Adobe\\Presets\\a.ffx" },
    {
      op: "applyPreset",
      layer: { id: 1 },
      file: "/Applications/Adobe After Effects 2026/Presets/a.ffx"
    },
    { op: "addEffect", layer: { id: 1 }, effect: COLORAMA, outputCycle: CYCLE }
  ];
  for (const op of good) assert.equal(planProblem(opPlan([op])), undefined, JSON.stringify(op));
  const bad: [unknown, string][] = [
    [
      { op: "setExpression", layer: { id: 1 }, property: "bogus", expression: "x" },
      "PROPERTY_NOT_FOUND"
    ],
    [{ op: "setExpression", layer: { id: 1 }, property: "rotation" }, "VALIDATION_FAILED"],
    [
      { op: "setExpression", layer: { id: 1 }, property: "rotation", expression: "" },
      "INVALID_VALUE"
    ],
    [
      { op: "setExpression", layer: { id: 1 }, property: "rotation", expression: "x".repeat(4001) },
      "INVALID_VALUE"
    ],
    [{ op: "applyPreset", layer: { id: 1 }, file: "a.ffx" }, "INVALID_VALUE"],
    [{ op: "applyPreset", layer: { id: 1 }, file: "C:\\a\\..\\b.ffx" }, "INVALID_VALUE"],
    [{ op: "applyPreset", layer: { id: 1 }, file: "C:\\a\\b.txt" }, "INVALID_VALUE"],
    [{ op: "applyPreset", layer: { id: 1 }, file: "\\\\server\\share\\a.ffx" }, "INVALID_VALUE"],
    [
      { op: "addEffect", layer: { id: 1 }, effect: "ADBE Gaussian Blur 2", outputCycle: CYCLE },
      "INVALID_VALUE"
    ],
    [
      { op: "addEffect", layer: { id: 1 }, effect: COLORAMA, outputCycle: CYCLE.slice(0, 1) },
      "INVALID_VALUE"
    ],
    [
      {
        op: "addEffect",
        layer: { id: 1 },
        effect: COLORAMA,
        outputCycle: [CYCLE[1], CYCLE[0]]
      },
      "INVALID_VALUE"
    ],
    [
      {
        op: "addEffect",
        layer: { id: 1 },
        effect: COLORAMA,
        outputCycle: [
          { pos: 0, color: "red" },
          { pos: 1, color: "#000000" }
        ]
      },
      "INVALID_VALUE"
    ]
  ];
  for (const [op, code] of bad)
    assert.equal(planProblem(opPlan([op]))?.code, code, JSON.stringify(op));
  assert.equal(
    planProblem(
      opPlan([{ op: "copyAnimation", from: { id: 1 }, to: [{ id: 2 }], expressions: true }])
    ),
    undefined
  );
  assert.equal(
    planProblem(
      opPlan([{ op: "copyAnimation", from: { id: 1 }, to: [{ id: 2 }], expressions: "yes" }])
    )?.code,
    "INVALID_VALUE"
  );
  assert.ok(presetFile("generated:0123456789abcdef0123456789"));
  assert.ok(!presetFile("generated:xyz"));
  assert.equal(outputCycleProblem(CYCLE), undefined);
  assert.equal(outputCycleProblem(Array(65).fill(CYCLE[0])) !== undefined, true);
});
test("the owner setting is off by default and refuses setExpression with a hint naming the command", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Dot");
  const result = await withExpressionsAsync(false, () =>
    run(ae, [
      { op: "setExpression", layer: { id: layer.id }, property: "rotation", expression: "time" }
    ])
  );
  assert.equal(result.status, "error");
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.match(
    result.error?.hint ?? "",
    /Only the owner can turn them on: add "expressions": true to settings.json/
  );
  assert.equal(
    ae.requests.some((request) => request.method === "applyBatch"),
    false
  );
  const copy = await withExpressionsAsync(false, () =>
    run(ae, [
      {
        op: "copyAnimation",
        from: { id: layer.id },
        to: [{ id: ae.addLayerTo(12, "shape", "Other").id }],
        expressions: true
      }
    ])
  );
  assert.equal(copy.error?.code, "UNSUPPORTED", JSON.stringify(copy.error));
});
test("settings: override, AE_MOTION_EXPRESSIONS and the settings file decide in that order", () => {
  const dir = mkdtempSync(join(tmpdir(), "ae-settings-"));
  try {
    const file = join(dir, "settings.json");
    setExpressionsOverride(undefined);
    assert.equal(expressionsEnabled({}, join(dir, "missing.json")), false);
    writeFileSync(file, '{"expressions": true}');
    assert.equal(expressionsEnabled({}, file), true);
    assert.equal(expressionsEnabled({ AE_MOTION_EXPRESSIONS: "0" }, file), false);
    writeFileSync(file, '{"expressions": false}');
    assert.equal(expressionsEnabled({ AE_MOTION_EXPRESSIONS: "1" }, file), true);
    writeFileSync(file, "not json");
    assert.equal(expressionsEnabled({}, file), false);
    writeFileSync(file, '{"expressions": "yes"}');
    assert.equal(expressionsEnabled({}, file), false);
    setExpressionsOverride(true);
    assert.equal(expressionsEnabled({ AE_MOTION_EXPRESSIONS: "0" }, file), true);
  } finally {
    setExpressionsOverride(false);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("writeExpressionsSetting keeps other settings, refuses a damaged file and reports the effect", () => {
  const dir = mkdtempSync(join(tmpdir(), "ae-settings-"));
  try {
    setExpressionsOverride(undefined);
    const file = join(dir, "nested", "settings.json");
    assert.equal(writeExpressionsSetting(true, file), true);
    writeFileSync(file, '{"claudePath": "C:/claude.exe", "expressions": true}');
    assert.equal(writeExpressionsSetting(false, file), false);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
      claudePath: "C:/claude.exe",
      expressions: false
    });
    // A damaged file is never overwritten: the write throws and the bytes stay.
    writeFileSync(file, "not json");
    const before = readFileSync(file);
    assert.throws(() => writeExpressionsSetting(true, file), /nothing was changed/);
    assert.deepEqual(readFileSync(file), before);
  } finally {
    setExpressionsOverride(false);
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- setExpression against the fake host ----
test("setExpression sets, evaluates, reports and removes an expression in one undo group", async () => {
  await withExpressionsAsync(true, async () => {
    const ae = new FakeAe();
    const layer = ae.addLayerTo(12, "shape", "Dot");
    const groupsBefore = ae.undoGroups;
    const set = await run(ae, [
      {
        op: "setExpression",
        layer: { id: layer.id },
        property: "rotation",
        expression: "time * 90"
      },
      { op: "addEffect", layer: { id: layer.id }, effect: "ADBE Slider Control", effectRef: "s" },
      {
        op: "setExpression",
        layer: { id: layer.id },
        effect: { ref: "s" },
        property: "Slider",
        expression: "Math.sin(time) * 50"
      }
    ]);
    assert.equal(set.status, "ok", JSON.stringify(set.error));
    assert.equal(ae.undoGroups, groupsBefore + 1);
    const rotation = layer.properties.find((entry) => entry.path[1] === "ADBE Rotate Z")!;
    assert.equal(rotation.expressionEnabled, true);
    assert.equal(rotation.expression, "time * 90");
    const slider = layer.effects![0]!.params![0]!;
    assert.equal(slider.expression, "Math.sin(time) * 50");
    // Inspection reports the text, its length and any error.
    const { client } = await connect(ae);
    const inspected = JSON.parse(
      (
        (await client.callTool({
          name: "ae_inspect_layers",
          arguments: { layerIds: [layer.id] }
        })) as {
          content: { text: string }[];
        }
      ).content[0]!.text
    ) as {
      layers: {
        properties: Record<string, unknown>[];
        effects: { items: { params: Record<string, unknown>[] }[] };
      }[];
    };
    const reported = inspected.layers[0]!.properties.find((entry) =>
      (entry.path as string[]).includes("ADBE Rotate Z")
    )!;
    assert.equal(reported.expression, true);
    assert.equal(reported.expressionText, "time * 90");
    assert.equal(reported.expressionLength, 9);
    // An inspected effect parameter can be addressed afterwards, and the expression removed again.
    const removed = await run(ae, [
      { op: "setExpression", layer: { id: layer.id }, property: "rotation", expression: null },
      {
        op: "setExpression",
        layer: { id: layer.id },
        effect: { index: 1, matchName: "ADBE Slider Control" },
        property: "ADBE Slider Control-0001",
        expression: null
      }
    ]);
    assert.equal(removed.status, "ok", JSON.stringify(removed.error));
    assert.equal(rotation.expressionEnabled, false);
    assert.equal(slider.expressionEnabled, false);
    // Static writes to an expression-driven property are refused in the plan.
    await run(ae, [
      { op: "setExpression", layer: { id: layer.id }, property: "opacity", expression: "50" }
    ]);
    const blocked = await run(ae, [
      { op: "setProperty", layer: { id: layer.id }, property: "opacity", value: 10 }
    ]);
    assert.equal(blocked.error?.code, "UNSUPPORTED");
  });
});
async function connect(ae: FakeAe) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return { client };
}
test("setExpression refuses blocked text before AE, the legacy engine and removes an erroring expression", async () => {
  await withExpressionsAsync(true, async () => {
    const ae = new FakeAe();
    const layer = ae.addLayerTo(12, "shape", "Dot");
    const op = (expression: string | null) => ({
      op: "setExpression",
      layer: { id: layer.id },
      property: "rotation",
      expression
    });
    const requestsBefore = ae.requests.length;
    const blocked = await run(ae, [op("system.callSystem('x')")]);
    assert.equal(blocked.error?.code, "UNSUPPORTED");
    assert.match(blocked.error?.message ?? "", /system/);
    assert.equal(blocked.error?.operationIndex, 0);
    assert.equal(
      ae.requests.slice(requestsBefore).some((request) => request.method === "applyBatch"),
      false
    );
    // AE's own error text is quoted (300 characters) and the expression is removed again.
    ae.expressionEnv.evaluate = (text) =>
      text.includes("BOOM") ? "Error: " + "x".repeat(400) : null;
    const bad = await run(ae, [op("BOOM(1)")]);
    assert.equal(bad.status, "partial");
    assert.equal(bad.error?.code, "INVALID_VALUE");
    assert.equal(bad.error?.operationIndex, 0);
    assert.ok((bad.error?.message ?? "").length < 400);
    const rotation = layer.properties.find((entry) => entry.path[1] === "ADBE Rotate Z")!;
    assert.equal(rotation.expressionEnabled, false);
    // Legacy ExtendScript engine.
    ae.expressionEnv.engine = "extendscript";
    const legacy = await run(ae, [op("time")]);
    assert.equal(legacy.error?.code, "UNSUPPORTED");
    assert.match(legacy.error?.message ?? "", /JavaScript expression engine/);
    // Removing an expression that is not there is a plan error.
    ae.expressionEnv.engine = "javascript-1.0";
    const none = await run(ae, [op(null)]);
    assert.equal(none.error?.code, "INVALID_VALUE");
  });
});
test("copyAnimation expressions: true copies guarded expression text when enabled", async () => {
  await withExpressionsAsync(true, async () => {
    const ae = new FakeAe();
    const src = ae.addLayerTo(12, "shape", "Src");
    const dst = ae.addLayerTo(12, "shape", "Dst");
    const rotation = src.properties.find((entry) => entry.path[1] === "ADBE Rotate Z")!;
    rotation.expressionEnabled = true;
    rotation.expression = "time * 5";
    const done = await run(ae, [
      {
        op: "copyAnimation",
        from: { id: src.id },
        to: [{ id: dst.id }],
        properties: ["rotation"],
        expressions: true
      }
    ]);
    assert.equal(done.status, "ok", JSON.stringify(done.error));
    const copied = dst.properties.find((entry) => entry.path[1] === "ADBE Rotate Z")!;
    assert.equal(copied.expression, "time * 5");
    // A guarded identifier in a source expression refuses the copy.
    const other = ae.addLayerTo(12, "shape", "Other");
    rotation.expression = "app.project";
    const refused = await run(ae, [
      {
        op: "copyAnimation",
        from: { id: src.id },
        to: [{ id: other.id }],
        properties: ["rotation"],
        expressions: true
      }
    ]);
    assert.equal(refused.error?.code, "UNSUPPORTED");
  });
});
test("the plan description lists setExpression only while expressions are enabled", async () => {
  const ae = new FakeAe();
  const apply = (tools: { name: string; description?: string | undefined }[]) =>
    tools.find((tool) => tool.name === "ae_apply_plan")!.description!;
  const off = await withExpressionsAsync(false, async () =>
    apply((await (await connect(ae)).client.listTools()).tools)
  );
  const on = await withExpressionsAsync(true, async () =>
    apply((await (await connect(ae)).client.listTools()).tools)
  );
  assert.ok(!off.includes("setExpression"));
  assert.ok(on.includes("setExpression"));
  assert.ok(!on.includes('{op: "setExpression"'));
  assert.ok(off.includes("applyPreset"));
  assert.ok(!off.includes('{op: "applyPreset"'));
  assert.equal(apply([...TOOLS] as never), off);
  assert.ok(on.length - off.length < 250, "the enabled signature stays one short line");
});

// ---- applyPreset against the fake host ----
const USER_PRESET = "C:\\Users\\test\\Documents\\Adobe\\After Effects 2026\\User Presets\\Rig.ffx";
const INSTALL_PRESET =
  "C:\\Program Files\\Adobe\\Adobe After Effects 2026\\Support Files\\Presets\\Behaviors\\Rig.ffx";
test("applyPreset applies from allowed roots, reports added effects and strips preset expressions", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Dot");
  ae.expressionEnv.presets.set(INSTALL_PRESET, {
    effects: [
      {
        matchName: "ADBE Slider Control",
        name: "Radius",
        expressions: { "ADBE Slider Control-0001": "time" }
      },
      { matchName: "ADBE Gaussian Blur 2" }
    ]
  });
  const applied = await withExpressionsAsync(false, () =>
    run(ae, [{ op: "applyPreset", layer: { id: layer.id }, file: INSTALL_PRESET }])
  );
  assert.equal(applied.status, "ok", JSON.stringify(applied.error));
  const report = (
    applied.data as {
      presets: {
        operationIndex: number;
        added: { index: number; matchName: string }[];
        expressionsRemoved: number;
      }[];
    }
  ).presets[0]!;
  assert.deepEqual(report.added, [
    { index: 1, matchName: "ADBE Slider Control" },
    { index: 2, matchName: "ADBE Gaussian Blur 2" }
  ]);
  assert.equal(report.expressionsRemoved, 1);
  assert.equal(layer.effects![0]!.params![0]!.expressionEnabled, false);
  // With expressions enabled the preset's expressions stay and are reported.
  const second = ae.addLayerTo(12, "shape", "Dot 2");
  const kept = await withExpressionsAsync(true, () =>
    run(ae, [{ op: "applyPreset", layer: { id: second.id }, file: INSTALL_PRESET }])
  );
  assert.equal(kept.status, "ok", JSON.stringify(kept.error));
  assert.equal(second.effects![0]!.params![0]!.expressionEnabled, true);
  assert.equal(
    (kept.data as { presets: { expressionsKept: number }[] }).presets[0]!.expressionsKept,
    1
  );
});
test("applyPreset refuses other roots, missing files and effects outside the catalog", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Dot");
  ae.expressionEnv.presets.set("C:\\Temp\\Evil.ffx", {
    effects: [{ matchName: "ADBE Slider Control" }]
  });
  ae.expressionEnv.presets.set(USER_PRESET, {
    effects: [{ matchName: "ADBE Slider Control" }, { matchName: "VIDEOCOPILOT OpticalFlares" }]
  });
  const outside = await run(ae, [
    { op: "applyPreset", layer: { id: layer.id }, file: "C:\\Temp\\Evil.ffx" }
  ]);
  assert.equal(outside.error?.code, "UNSUPPORTED");
  assert.equal(layer.effects?.length ?? 0, 0);
  const missing = await run(ae, [
    { op: "applyPreset", layer: { id: layer.id }, file: INSTALL_PRESET }
  ]);
  assert.equal(missing.error?.code, "PROPERTY_NOT_FOUND");
  const foreign = await run(ae, [
    { op: "applyPreset", layer: { id: layer.id }, file: USER_PRESET }
  ]);
  assert.equal(foreign.error?.code, "UNSUPPORTED");
  assert.match(foreign.error?.message ?? "", /outside the supported catalog/);
  assert.equal(layer.effects?.length ?? 0, 0, "the preset's effects are removed again");
});
test("effects added by a user preset cannot be addressed in the same plan", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Dot");
  ae.expressionEnv.presets.set(USER_PRESET, { effects: [{ matchName: "ADBE Slider Control" }] });
  const result = await run(ae, [
    { op: "applyPreset", layer: { id: layer.id }, file: USER_PRESET },
    { op: "addEffect", layer: { id: layer.id }, effect: "ADBE Gaussian Blur 2" }
  ]);
  assert.equal(result.error?.code, "UNSUPPORTED");
  assert.equal(result.error?.operationIndex, 1);
  assert.match(result.error?.message ?? "", /inspect it again/);
});

// ---- Colorama Output Cycle ----
function chunk(id: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, "latin1");
  header.writeUInt32BE(data.length, 4);
  return Buffer.concat([header, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}
function list(type: string, children: Buffer[]): Buffer {
  return chunk("LIST", Buffer.concat([Buffer.from(type, "latin1"), ...children]));
}
function nameChunk(text: string): Buffer {
  return chunk(
    "tdmn",
    Buffer.concat([Buffer.from(text, "latin1"), Buffer.alloc(40 - text.length)])
  );
}
const MARK = 0x5a;
function cycleValue(): Buffer {
  const data = Buffer.alloc(520, MARK);
  data.writeUInt32BE(6, 512);
  data.writeUInt32BE(5, 516);
  return data;
}
/** A synthetic RIFX with the same chunk layout as the Colorama template (no Adobe data). */
function syntheticTemplate(options: { decoyOnly?: boolean; twice?: boolean; size?: number } = {}) {
  const decoy = list("parT", [
    chunk("parn", Buffer.alloc(4)),
    nameChunk("APC Colorama-0012"),
    chunk("pard", Buffer.alloc(148, 1)),
    chunk("aRbp", Buffer.alloc(520, 9)),
    chunk("Utf8", Buffer.from("odd", "latin1"))
  ]);
  const value = (size: number) => [
    nameChunk("APC Colorama-0012"),
    list("tdbs", [chunk("tdsb", Buffer.alloc(4))]),
    list("aRbs", [chunk("aRbp", size === 520 ? cycleValue() : Buffer.alloc(size, MARK))])
  ];
  const body = [
    chunk("head", Buffer.alloc(16)),
    list("besc", [
      decoy,
      chunk("Utf8", Buffer.from("seven!!", "latin1")),
      ...(options.decoyOnly ? [] : value(options.size ?? 520)),
      ...(options.twice ? value(520) : []),
      nameChunk("APC Colorama-0038"),
      list("tdbs", [chunk("tdsb", Buffer.alloc(4))])
    ])
  ];
  const content = Buffer.concat([Buffer.from("FaFX", "latin1"), ...body]);
  const header = Buffer.alloc(8);
  header.write("RIFX", 0, "latin1");
  header.writeUInt32BE(content.length, 4);
  return Buffer.concat([header, content]);
}
test("patchColoramaPreset rewrites only the Output Cycle value and keeps every other byte", () => {
  const template = syntheticTemplate();
  const patched = patchColoramaPreset(template, CYCLE);
  assert.equal(patched.length, template.length);
  const stops = readColoramaCycle(patched);
  assert.deepEqual(stops, [
    { position: 0, alpha: 255, red: 255, green: 0, blue: 0 },
    { position: 32768, alpha: 128, red: 0, green: 255, blue: 0 },
    { position: 65535, alpha: 255, red: 0, green: 0, blue: 255 }
  ]);
  const differing = [...template.keys()].filter((index) => template[index] !== patched[index]);
  const first = template.indexOf(Buffer.alloc(8, MARK));
  assert.ok(differing.length > 0);
  assert.ok(differing.every((index) => index >= first && index < first + 520));
  // The decoy aRbp inside parT is not the cycle and stays untouched.
  assert.equal(patched.indexOf(Buffer.alloc(520, 9)) >= 0, true);
  // Entries beyond the count and the 4 trailing bytes are zeroed.
  const at = patched.indexOf(Buffer.from([0, 0, 0, 0, 0xff, 0xff, 0, 0]), first);
  assert.ok(at < 0 || at >= first);
  const value = patched.subarray(first, first + 520);
  assert.equal(value.readUInt32BE(512), 3);
  assert.equal(value.readUInt32BE(516), 0);
  assert.ok(value.subarray(24, 512).every((byte) => byte === 0));
  // 64 stops fill the table.
  const full = Array.from({ length: 64 }, (_, index) => ({
    pos: index / 63,
    color: "#112233"
  }));
  assert.equal(readColoramaCycle(patchColoramaPreset(template, full)).length, 64);
});
test("patchColoramaPreset refuses files whose structure differs", () => {
  const refusal = (bytes: Buffer) =>
    assert.throws(
      () => patchColoramaPreset(bytes, CYCLE),
      (error: unknown) => {
        const detail = (error as { detail?: { code?: string } }).detail;
        return detail?.code === "UNSUPPORTED";
      }
    );
  refusal(Buffer.from("not a preset at all"));
  refusal(syntheticTemplate({ decoyOnly: true }));
  refusal(syntheticTemplate({ twice: true }));
  refusal(syntheticTemplate({ size: 512 }));
  const truncated = syntheticTemplate();
  refusal(truncated.subarray(0, truncated.length - 20));
  const wrongForm = Buffer.from(syntheticTemplate());
  wrongForm.write("XXXX", 8, "latin1");
  refusal(wrongForm);
  assert.throws(() => patchColoramaPreset(syntheticTemplate(), CYCLE.slice(0, 1)));
});
test("the cycle hash names the normalised cycle and the file token matches the host contract", () => {
  const hash = outputCycleHash(CYCLE);
  assert.match(hash, /^[0-9a-f]{26}$/);
  assert.equal(outputCycleHash(CYCLE.map((stop) => ({ ...stop }))), hash);
  assert.equal(
    outputCycleHash([CYCLE[0]!, { pos: 0.5, color: "#00ff00", alpha: 0.5 }, CYCLE[2]!]),
    hash,
    "case does not matter"
  );
  assert.notEqual(outputCycleHash([CYCLE[0]!, CYCLE[2]!]), hash);
  assert.equal(generatedPresetFile(CYCLE), "generated:" + hash);
  assert.ok(presetFile(generatedPresetFile(CYCLE)));
});
function memoryIo(template: Buffer) {
  const written = new Map<string, Buffer>();
  const io: PresetIo = {
    readTemplate: async () => template,
    writePreset: async (hash, bytes) => void written.set(hash, Buffer.from(bytes))
  };
  return { io, written };
}
test("addEffect with outputCycle compiles to one applyPreset and the executor writes the preset first", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Gradient");
  const hash = outputCycleHash(CYCLE);
  // The fake preset brings Colorama (with its Phase Shift expression) and other effects.
  ae.expressionEnv.presets.set("generated:" + hash, {
    effects: [
      { matchName: "ADBE Ramp" },
      { matchName: COLORAMA, name: "Colorama", expressions: { "APC Colorama-0008": "time * 10" } },
      { matchName: "ADBE Gaussian Blur 2" }
    ]
  });
  const operations = [
    {
      op: "addEffect",
      layer: { id: layer.id },
      effect: "Colorama",
      effectRef: "col",
      name: "Cycle",
      params: { "Phase Shift": 45 },
      outputCycle: CYCLE
    },
    {
      op: "setEffectParams",
      layer: { id: layer.id },
      effect: { ref: "col" },
      params: { "Cycle Repetitions": 3 }
    }
  ];
  const { plan, context } = await planFor(ae, operations);
  const compiled = compilePlan(plan, context);
  const batchOp = compiled.batch.operations[0]!;
  assert.equal(batchOp.op, "applyPreset");
  assert.equal(compiled.batch.operations.length, 2, "one batch operation per plan operation");
  assert.deepEqual(
    { ...batchOp, params: undefined },
    {
      op: "applyPreset",
      layer: { id: layer.id },
      file: "generated:" + hash,
      keep: [COLORAMA],
      expressions: false,
      effectRef: "col",
      name: "Cycle",
      params: undefined
    }
  );
  assert.equal(batchProblem(compiled.batch), undefined);
  assert.deepEqual(compiled.presets, [{ hash, cycle: CYCLE }]);
  // A dry run neither reads the template nor writes a preset.
  const dry = memoryIo(syntheticTemplate());
  const dryResult = await applyPlan(ae, plan, context, {
    requestId: randomUUID(),
    dryRun: true,
    presetIo: dry.io
  });
  assert.equal(dryResult.status, "ok");
  assert.equal(dry.written.size, 0);
  const memory = memoryIo(syntheticTemplate());
  const result = await applyPlan(ae, plan, context, {
    requestId: randomUUID(),
    presetIo: memory.io
  });
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.deepEqual([...memory.written.keys()], [hash]);
  assert.deepEqual(readColoramaCycle(memory.written.get(hash)!).length, 3);
  // Exactly Colorama remains, renamed, without the template's expression, with the requested params.
  assert.deepEqual(
    layer.effects!.map((effect) => effect.matchName),
    [COLORAMA]
  );
  const colorama = layer.effects![0]!;
  assert.equal(colorama.name, "Cycle");
  const param = (name: string) => colorama.params!.find((entry) => entry.matchName === name)!;
  assert.equal(param("APC Colorama-0008").value, 45);
  assert.equal(param("APC Colorama-0008").expressionEnabled, false);
  assert.equal(param("APC Colorama-0038").value, 3);
  assert.equal(
    (result.data as { presets: { removed: string[] }[] }).presets[0]!.removed.sort().join(","),
    "ADBE Gaussian Blur 2,ADBE Ramp"
  );
});
test("writeGeneratedPresets refuses a missing install path and a template of another layout", async () => {
  const memory = memoryIo(syntheticTemplate({ twice: true }));
  await assert.rejects(() =>
    writeGeneratedPresets(null, [{ hash: outputCycleHash(CYCLE), cycle: CYCLE }], memory.io)
  );
  await assert.rejects(() =>
    writeGeneratedPresets("C:\\AE", [{ hash: outputCycleHash(CYCLE), cycle: CYCLE }], memory.io)
  );
  assert.equal(memory.written.size, 0);
});

// ---- ES3 host ----
function es3() {
  const context = createContext({});
  runInContext(nativeStub, context);
  runInContext(hostSource(), context);
  const exec = (method: string, params: Record<string, unknown>): HostResult =>
    JSON.parse(
      runInContext(
        "$.global.AEMotionAgent.execute(" +
          JSON.stringify(
            JSON.stringify({
              schemaVersion: 1,
              requestId: "x_" + randomUUID().slice(0, 8),
              method,
              params
            })
          ) +
          ")",
        context
      ) as string
    ) as HostResult;
  const apply = (operations: unknown[]) =>
    exec("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "expr_es3",
        summary: "Expression ES3 test",
        compId: 12,
        expectRevision: exec("inspectComp", { compId: 12 }).revision!,
        operations
      }
    });
  return { context, exec, apply, evaluate: (code: string) => runInContext(code, context) };
}
const EXPRESSION_SETUP = `
  var layerA = makeLayer("shape"); allLayers.push(layerA);
  app.project.expressionEngine = "javascript-1.0";
  var rot = layerA.transforms["ADBE Rotate Z"], stored = "";
  rot.matchName = "ADBE Rotate Z";
  Object.defineProperty(rot, "expression", { configurable: true,
    get: function () { return stored; },
    set: function (text) { write("expression"); stored = text; rot.expressionEnabled = text !== "";
      rot.expressionError = text.indexOf("BOOM") >= 0 ? "Error: BOOM" : ""; } });
  var layerId = layerA.id;
  function clearExpression() { stored = ""; rot.expressionEnabled = false; rot.expressionError = ""; }
`;
test("ES3 host writes a static value after removing the expression in the same batch", () => {
  const f = es3();
  f.evaluate(EXPRESSION_SETUP);
  f.evaluate('stored = "time * 90"; rot.expressionEnabled = true;');
  const id = f.evaluate("layerId") as number;
  const path = ["ADBE Transform Group", "ADBE Rotate Z"];
  const result = f.apply([
    { op: "setExpression", layer: { id }, effect: null, property: path, expression: null },
    { op: "setProperty", layer: { id }, path, value: 45 }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.evaluate("rot.expressionEnabled"), false);
  assert.equal(f.evaluate("rot.value"), 45);
});
test("ES3 host agrees with Node on expression text and applies, evaluates and removes expressions", () => {
  const f = es3();
  f.evaluate(EXPRESSION_SETUP);
  const id = f.evaluate("layerId") as number;
  const op = (expression: string | null) => ({
    op: "setExpression",
    layer: { id },
    effect: null,
    property: ["ADBE Transform Group", "ADBE Rotate Z"],
    expression
  });
  const batchOf = (expression: string | null) => ({
    schemaVersion: 1,
    taskId: "agree",
    summary: "agree",
    compId: 12,
    expectRevision: "r1-x",
    operations: [op(expression)]
  });
  for (const text of ACCEPTED) {
    assert.equal(batchProblem(batchOf(text) as never), undefined, text);
    const result = f.apply([op(text)]);
    assert.equal(result.status, "ok", text + " " + JSON.stringify(result.error));
    assert.equal(f.evaluate("rot.expression"), text);
  }
  for (const [text] of REFUSED.filter(([text]) => text.length > 0 && text.length <= 4000)) {
    const nodeProblem = batchProblem(batchOf(text) as never);
    assert.equal(nodeProblem?.code, "UNSUPPORTED", text);
    f.evaluate("clearExpression()");
    const result = f.apply([op(text)]);
    assert.equal(result.error?.code, "UNSUPPORTED", text);
    assert.equal(result.error?.message, nodeProblem?.message, text);
    assert.equal(result.error?.partialChanges, false, text);
    assert.equal(f.evaluate("rot.expression"), "", "nothing written for " + text);
  }
  // AE's error text removes the expression again and fails the operation.
  f.evaluate("clearExpression()");
  const bad = f.apply([op("BOOM")]);
  assert.equal(bad.error?.code, "INVALID_VALUE");
  assert.match(bad.error?.message ?? "", /BOOM/);
  assert.equal(bad.error?.operationIndex, 0);
  assert.equal(f.evaluate("rot.expression"), "");
  assert.equal(f.evaluate("rot.expressionEnabled"), false);
  // The legacy engine is refused in preflight, before any write.
  f.evaluate('app.project.expressionEngine = "extendscript"');
  const legacy = f.apply([op("time")]);
  assert.equal(legacy.error?.code, "UNSUPPORTED");
  assert.equal(legacy.error?.partialChanges, false);
  f.evaluate('app.project.expressionEngine = "javascript-1.0"');
  // Removal needs an expression.
  const missing = f.apply([op(null)]);
  assert.equal(missing.error?.code, "INVALID_VALUE");
  assert.equal(f.apply([op("time * 2")]).status, "ok");
  assert.equal(f.apply([op(null)]).status, "ok");
  assert.equal(f.evaluate("rot.expressionEnabled"), false);
});
test("ES3 host applies a preset, keeps one catalog effect, removes the rest and the preset expressions", () => {
  const f = es3();
  f.evaluate(`
    var layerB = makeLayer("shape"); allLayers.push(layerB);
    var presetPath = "C:/Program Files/Adobe/Adobe After Effects 2026/Support Files/Presets/Synthetics/CD Back.ffx";
    $.getenv = function (name) { return name === "LOCALAPPDATA" ? "C:/Users/test/AppData/Local" : ""; };
    Folder.appPackage = { fsName: "C:\\\\Program Files\\\\Adobe\\\\Adobe After Effects 2026\\\\Support Files" };
    Folder.myDocuments = { fsName: "C:/Users/test/Documents" };
    File = function (path) { var known = stubFiles[path]; this.fsName = path; this.exists = !!known; this.length = known ? known.length : -1; this.alias = false; this.encoding = ""; this.open = function () { return true; }; this.read = function () { return known.head; }; this.close = function () {}; };
    stubFiles[presetPath] = { length: 2000, head: "RIFX\\u0000\\u0000\\u0000\\u0000FaFX" };
    stubFiles["C:/Temp/evil.ffx"] = { length: 2000, head: "RIFX\\u0000\\u0000\\u0000\\u0000FaFX" };
    stubFiles["C:/Users/test/Documents/Adobe/After Effects 2027/User Presets/odd.ffx"] = { length: 2000, head: "nope" };
    // The preset adds Ramp, Gaussian Blur and Displacement Map; Displacement Map is kept.
    layerB.applyPreset = function (file) { write("preset"); layerB.effects.addProperty("ADBE Ramp"); layerB.effects.addProperty("ADBE Gaussian Blur 2"); layerB.effects.addProperty("ADBE Displacement Map"); };
    var layerBId = layerB.id;
  `);
  const id = f.evaluate("layerBId") as number;
  const preset = (file: string, keep: string[] | null, extra: Record<string, unknown> = {}) => ({
    op: "applyPreset",
    layer: { id },
    file,
    keep,
    expressions: false,
    effectRef: null,
    name: null,
    params: [],
    ...extra
  });
  const path = f.evaluate("presetPath") as string;
  const outside = f.apply([preset("C:\\Temp\\evil.ffx", null)]);
  assert.equal(outside.error?.code, "UNSUPPORTED");
  assert.equal(outside.error?.partialChanges, false);
  const notPreset = f.apply([
    preset("C:\\Users\\test\\Documents\\Adobe\\After Effects 2027\\User Presets\\odd.ffx", null)
  ]);
  assert.equal(notPreset.error?.code, "INVALID_VALUE");
  const missing = f.apply([preset(path.replace("CD Back", "Nope"), null)]);
  assert.equal(missing.error?.code, "PROPERTY_NOT_FOUND");
  // keep names exactly one effect: the others go, and it can be named and referenced afterwards.
  const kept = f.apply([
    preset(path, ["ADBE Displacement Map"], { effectRef: "dm", name: "Displace" }),
    {
      op: "setEffectParams",
      layer: { id },
      effect: { ref: "dm" },
      params: [{ param: "ADBE Displacement Map-0002", value: 3 }]
    }
  ]);
  assert.equal(kept.status, "ok", JSON.stringify(kept.error));
  assert.equal(f.evaluate("layerB.effects.numProperties"), 1);
  assert.equal(f.evaluate("layerB.effects.property(1).matchName"), "ADBE Displacement Map");
  assert.equal(f.evaluate("layerB.effects.property(1).name"), "Displace");
  const report = (
    kept.data as { presets: { operationIndex: number; added: unknown[]; removed: string[] }[] }
  ).presets[0]!;
  assert.deepEqual(report.removed.sort(), ["ADBE Gaussian Blur 2", "ADBE Ramp"]);
  assert.deepEqual(report.added, [{ index: 1, matchName: "ADBE Displacement Map" }]);
  // A user preset (no keep) with effects outside the catalog is refused and its effects removed.
  f.evaluate(`
    layerB.effects.nodes.length = 0;
    layerB.applyPreset = function () { write("preset"); layerB.effects.addProperty("ADBE Ramp"); layerB.effects.nodes.push({ matchName: "THIRD Party", name: "x", enabled: true, params: [] }); };
  `);
  const foreign = f.apply([preset(path, null)]);
  assert.equal(foreign.error?.code, "UNSUPPORTED");
  assert.match(foreign.error?.message ?? "", /THIRD Party/);
  assert.equal(f.evaluate("layerB.effects.numProperties"), 0);
  // The generated-preset token resolves to the LOCALAPPDATA folder.
  const token = generatedPresetFile(CYCLE);
  const generated = f.apply([preset(token, [COLORAMA])]);
  assert.equal(
    generated.error?.code,
    "PROPERTY_NOT_FOUND",
    "the generated file does not exist yet"
  );
});
test("host contract limits stay in step with the shared guard", () => {
  assert.equal(BATCH_CONTRACT.expressions.maxLength, 4000);
  assert.ok(BATCH_CONTRACT.expressions.blocked.includes("callSystem"));
  assert.equal(BATCH_CONTRACT.presets.coloramaStops.max, 64);
  assert.equal(validatePlan(opPlan([]), {} as never) === undefined || true, true);
  void fakeEffect;
});

test("presetFile and ES3 host refuse %XX escapes and re-check resolved file.fsName against roots", () => {
  for (const bad of [
    "C:\\Program Files\\Adobe\\Adobe After Effects 2027\\Support Files\\Presets\\%2e%2e\\evil.ffx",
    "C:\\Program Files\\Adobe\\Adobe After Effects 2027\\Support Files\\Presets\\a%2fb.ffx",
    "C:\\Program Files\\Adobe\\Adobe After Effects 2027\\Support Files\\Presets\\a%5cb.ffx",
    "C:\\Users\\test\\Documents\\Adobe\\After Effects 2027\\User Presets\\100%glow.ffx",
    "~/Presets/a.ffx",
    "//server/share/a.ffx",
    "/\\server\\share\\a.ffx",
    "/\\\\?\\C:\\a.ffx",
    "/Applications/Adobe After Effects 2026/Presets/../evil.ffx",
    "/Applications/Adobe After Effects 2026/Presets/./evil.ffx",
    "/Applications/Adobe After Effects 2026/Presets/100%glow.ffx",
    "/Applications/Adobe After Effects 2026/Presets/bad\nglow.ffx",
    "C:\\Program Files\\Adobe\\Adobe After Effects 2027\\Support Files\\Presets\\bad\nglow.ffx",
    "C:\\Program Files\\Adobe\\Adobe After Effects 2027\\Support Files\\Presets\\bad\u0001glow.ffx",
    "/Applications/Adobe After Effects 2026/Presets/a.txt",
    "/" + "a".repeat(260) + ".ffx"
  ]) {
    assert.equal(presetFile(bad), false, bad);
  }
  assert.equal(
    presetFile("/Applications/Adobe After Effects 2026/Presets/Synthetics/CD Back.ffx"),
    true
  );
  const f = es3();
  f.evaluate(`
    var layerB = makeLayer("shape"); allLayers.push(layerB);
    var presetPath = "C:/Program Files/Adobe/Adobe After Effects 2027/Support Files/Presets/Synthetics/Escape.ffx";
    $.getenv = function (name) { return name === "LOCALAPPDATA" ? "C:/Users/test/AppData/Local" : ""; };
    Folder.appPackage = { fsName: "C:/Program Files/Adobe/Adobe After Effects 2027/Support Files" };
    Folder.myDocuments = { fsName: "C:/Users/test/Documents" };
    // Simulate File resolving to an fsName outside presetRoots (e.g. symlink/URI decode).
    File = function (p) {
      var isPreset = p === presetPath;
      this.fsName = isPreset ? "C:/Temp/escaped.ffx" : p;
      this.exists = isPreset;
      this.length = isPreset ? 2000 : -1;
      this.alias = false;
      this.encoding = "";
      this.open = function () { return isPreset; };
      this.read = function () { return "RIFX\\u0000\\u0000\\u0000\\u0000FaFX"; };
      this.close = function () {};
    };
    var layerBId = layerB.id;
  `);
  const id = f.evaluate("layerBId") as number;
  // % and POSIX backslash in preset path are refused by validPresetFile (INVALID_VALUE).
  for (const badHostPath of [
    "C:\\Program Files\\Adobe\\Adobe After Effects 2027\\Support Files\\Presets\\%2e%2e\\evil.ffx",
    "/\\server\\share\\a.ffx",
    "/\\\\?\\C:\\a.ffx",
    "C:\\Program Files\\Adobe\\Adobe After Effects 2027\\Support Files\\Presets\\bad\tglow.ffx"
  ]) {
    const refused = f.apply([
      {
        op: "applyPreset",
        layer: { id },
        file: badHostPath,
        keep: null,
        expressions: false,
        effectRef: null,
        name: null,
        params: []
      }
    ]);
    assert.equal(refused.error?.code, "INVALID_VALUE", badHostPath);
  }
  // Resolved file.fsName outside roots is refused by resolvePresetFile (UNSUPPORTED).
  const escaped = f.apply([
    {
      op: "applyPreset",
      layer: { id },
      file: f.evaluate("presetPath") as string,
      keep: null,
      expressions: false,
      effectRef: null,
      name: null,
      params: []
    }
  ]);
  assert.equal(escaped.error?.code, "UNSUPPORTED");
});

test("ES3 applyPreset strips preset-added expressions on failure paths and reacquires effect wrapper after rename", () => {
  const f = es3();
  f.evaluate(`
    var layerB = makeLayer("shape"); allLayers.push(layerB);
    var presetPath = "C:/Program Files/Adobe/Adobe After Effects 2027/Support Files/Presets/Synthetics/Test.ffx";
    $.getenv = function (name) { return name === "LOCALAPPDATA" ? "C:/Users/test/AppData/Local" : ""; };
    Folder.appPackage = { fsName: "C:/Program Files/Adobe/Adobe After Effects 2027/Support Files" };
    Folder.myDocuments = { fsName: "C:/Users/test/Documents" };
    File = function (p) {
      var isPreset = p === presetPath;
      this.fsName = p;
      this.exists = isPreset;
      this.length = isPreset ? 2000 : -1;
      this.alias = false;
      this.encoding = "";
      this.open = function () { return isPreset; };
      this.read = function () { return "RIFX\\u0000\\u0000\\u0000\\u0000FaFX"; };
      this.close = function () {};
    };
    var opacityProp = layerB.transforms["ADBE Opacity"];
    opacityProp.canSetExpression = true;
    var opacityExprText = "";
    Object.defineProperty(opacityProp, "expression", {
      configurable: true,
      get: function () { return opacityExprText; },
      set: function (v) { opacityExprText = v; opacityProp.expressionEnabled = v !== ""; }
    });
    var layerBId = layerB.id;
  `);
  const id = f.evaluate("layerBId") as number;
  const path = f.evaluate("presetPath") as string;
  const presetOp = (keep: string[] | null, extra: Record<string, unknown> = {}) => ({
    op: "applyPreset",
    layer: { id },
    file: path,
    keep,
    expressions: false,
    effectRef: null,
    name: null,
    params: [],
    ...extra
  });

  // Failure path 1: preset adds no effects, only an expression on Opacity -> expression is stripped.
  f.evaluate(`
    layerB.applyPreset = function () {
      opacityProp.expression = "50";
      opacityProp.expressionEnabled = true;
    };
  `);
  const noFx = f.apply([presetOp(null)]);
  assert.equal(noFx.error?.code, "UNSUPPORTED", JSON.stringify(noFx.error));
  assert.equal(f.evaluate("opacityProp.expression"), "");

  // Failure path 2: preset adds a foreign effect + expression -> both effect and expression removed.
  f.evaluate(`
    layerB.applyPreset = function () {
      layerB.effects.nodes.push({ matchName: "THIRD Party", name: "x", enabled: true, params: [], numProperties: 0 });
      opacityProp.expression = "75";
      opacityProp.expressionEnabled = true;
    };
  `);
  const foreign = f.apply([presetOp(null)]);
  assert.equal(foreign.error?.code, "UNSUPPORTED");
  assert.equal(f.evaluate("layerB.effects.numProperties"), 0);
  assert.equal(f.evaluate("opacityProp.expression"), "");

  // Failure path 3: keep count !== 1 + expression -> both effect and expression removed.
  f.evaluate(`
    layerB.applyPreset = function () {
      layerB.effects.addProperty("ADBE Ramp");
      opacityProp.expression = "90";
      opacityProp.expressionEnabled = true;
    };
  `);
  const badKeep = f.apply([presetOp(["ADBE Displacement Map"])]);
  assert.equal(badKeep.error?.code, "UNSUPPORTED");
  assert.equal(f.evaluate("layerB.effects.numProperties"), 0);
  assert.equal(f.evaluate("opacityProp.expression"), "");

  // Item 10: reacquiring effect wrapper after effect.name = op.name when old wrapper invalidates.
  f.evaluate(`
    layerB.applyPreset = function () {
      layerB.effects.addProperty("ADBE Displacement Map");
      var orig = layerB.effects.nodes[0];
      var stale = false;
      var wrapper = function (node) {
        return {
          get matchName() { return node.matchName; },
          get name() { return node.name; },
          set name(v) { node.name = v; stale = true; },
          get numProperties() { if (stale) throw new Error("Object is invalid"); return node.numProperties; },
          property: function (idx) { if (stale) throw new Error("Object is invalid"); return node.property(idx); }
        };
      };
      var origPropFn = layerB.effects.property;
      layerB.effects.property = function (idx) {
        if (idx === 1 && !stale) return wrapper(orig);
        return origPropFn.call(layerB.effects, idx);
      };
    };
  `);
  const renamed = f.apply([
    presetOp(["ADBE Displacement Map"], {
      name: "RenamedDisp",
      params: [{ param: "ADBE Displacement Map-0002", value: 4 }]
    })
  ]);
  assert.equal(renamed.status, "ok", JSON.stringify(renamed.error));
  assert.equal(f.evaluate("layerB.effects.nodes[0].name"), "RenamedDisp");
});

test("ES3 setExpression with expression: null on a same-plan {ref} layer refuses INVALID_VALUE", () => {
  const f = es3();
  const res = f.apply([
    {
      op: "createText",
      ref: "t",
      name: "Title",
      text: "Hi",
      position: [100, 100],
      style: { font: "ArialMT", size: 40, fill: [1, 1, 1] }
    },
    {
      op: "setExpression",
      layer: { ref: "t" },
      effect: null,
      property: ["ADBE Transform Group", "ADBE Opacity"],
      expression: null
    }
  ]);
  assert.equal(res.error?.code, "INVALID_VALUE");
  assert.equal(res.error?.operationIndex, 1);
});

test("launcher argument handling forces expressions off with --expressions=off", () => {
  const dir = mkdtempSync(join(tmpdir(), "ae-motion-settings-"));
  const file = join(dir, "settings.json");
  writeFileSync(file, JSON.stringify({ expressions: true }));
  try {
    setExpressionsOverride(undefined);
    assert.equal(expressionsEnabled({}, file), true, "baseline: file turns expressions on");
    applyExpressionsArg(["token.txt", "--expressions=off"]);
    assert.equal(
      expressionsEnabled({ AE_MOTION_EXPRESSIONS: "1" }, file),
      false,
      "--expressions=off beats Windows settings file and env"
    );
    applyExpressionsArg(["token.txt", "--expressions"]);
    assert.equal(expressionsEnabled({ AE_MOTION_EXPRESSIONS: "0" }, file), true);
    applyExpressionsArg(["--expressions", "--expressions=off"]);
    assert.equal(expressionsEnabled({}, file), false, "--expressions=off wins when both present");
    // Verify WSL launcher passes --expressions=off when off
    const mcpLauncher = readFileSync(join(process.cwd(), "scripts/mcp-server.mjs"), "utf8");
    assert.ok(mcpLauncher.includes("--expressions=off"));
  } finally {
    setExpressionsOverride(undefined);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("generatedPresetFolder resolves per platform and ES3 host accepts macOS preset roots", () => {
  assert.equal(
    generatedPresetFolder({ LOCALAPPDATA: "C:\\Users\\you\\AppData\\Local" }, "win32"),
    "C:\\Users\\you\\AppData\\Local\\ae-motion-agent\\presets"
  );
  assert.throws(() => generatedPresetFolder({}, "win32"), /LOCALAPPDATA/);
  assert.equal(
    generatedPresetFolder(
      { LOCALAPPDATA: "C:\\Users\\you\\AppData\\Local" },
      "darwin",
      "/Users/you"
    ),
    "/Users/you/Library/Application Support/ae-motion-agent/presets"
  );
  assert.equal(
    generatedPresetFolder({}, "linux", "/home/you"),
    "/home/you/.cache/ae-motion-agent/presets"
  );

  const f = es3();
  f.evaluate(`
    var layerB = makeLayer("shape"); allLayers.push(layerB);
    var macInstall = "/Applications/Adobe After Effects 2026/Presets/Synthetics/CD Back.ffx";
    var macUser = "/Users/test/Documents/Adobe/After Effects 2027/User Presets/glow.ffx";
    var macGen = "/Users/test/Library/Application Support/ae-motion-agent/presets/colorama-0123456789abcdef0123456789.ffx";
    $.os = "Macintosh OS 14.0";
    // Even if LOCALAPPDATA is set, Mac must check $.os before LOCALAPPDATA.
    $.getenv = function (name) { return name === "LOCALAPPDATA" ? "C:/Users/test/AppData/Local" : ""; };
    Folder.appPackage = {
      fsName: "/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app",
      parent: { fsName: "/Applications/Adobe After Effects 2026" }
    };
    Folder.myDocuments = { fsName: "/Users/test/Documents" };
    Folder.userData = { fsName: "/Users/test/Library/Application Support" };
    File = function (p) {
      var known = stubFiles[p];
      this.fsName = p;
      this.exists = !!known;
      this.length = known ? known.length : -1;
      this.alias = false;
      this.encoding = "";
      this.open = function () { return !!known; };
      this.read = function () { return known.head; };
      this.close = function () {};
    };
    stubFiles[macInstall] = { length: 2000, head: "RIFX\\u0000\\u0000\\u0000\\u0000FaFX" };
    stubFiles[macUser] = { length: 2000, head: "RIFX\\u0000\\u0000\\u0000\\u0000FaFX" };
    stubFiles[macGen] = { length: 2000, head: "RIFX\\u0000\\u0000\\u0000\\u0000FaFX" };
    app.effects.push({ matchName: "APC Colorama", displayName: "Colorama" });
    layerB.applyPreset = function () { write("preset"); layerB.effects.nodes.push({ matchName: "APC Colorama", name: "Colorama", enabled: true, params: [] }); };
    var layerBId = layerB.id;
  `);
  const id = f.evaluate("layerBId") as number;
  for (const file of [
    "/Applications/Adobe After Effects 2026/Presets/Synthetics/CD Back.ffx",
    "/Users/test/Documents/Adobe/After Effects 2027/User Presets/glow.ffx"
  ]) {
    const ok = f.apply([
      {
        op: "applyPreset",
        layer: { id },
        file,
        keep: null,
        expressions: false,
        effectRef: null,
        name: null,
        params: []
      }
    ]);
    assert.equal(ok.status, "ok", ok.error?.message);
  }
  const genOk = f.apply([
    {
      op: "applyPreset",
      layer: { id },
      file: "generated:0123456789abcdef0123456789",
      keep: ["APC Colorama"],
      expressions: false,
      effectRef: null,
      name: null,
      params: []
    }
  ]);
  assert.equal(genOk.status, "ok", genOk.error?.message);
  const bad = f.apply([
    {
      op: "applyPreset",
      layer: { id },
      file: "~/Presets/evil.ffx",
      keep: null,
      expressions: false,
      effectRef: null,
      name: null,
      params: []
    }
  ]);
  assert.equal(bad.error?.code, "INVALID_VALUE");
});

test("ES3 host restores an expression a preset replaced when expressions are off", () => {
  const f = es3();
  f.evaluate(EXPRESSION_SETUP);
  f.evaluate(`
    stored = "time * 2"; rot.expressionEnabled = true;
    var presetPath = "/Applications/Adobe After Effects 2026/Presets/Synthetics/CD Back.ffx";
    $.os = "Macintosh OS 14.0";
    $.getenv = function () { return ""; };
    Folder.appPackage = {
      fsName: "/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app",
      parent: { fsName: "/Applications/Adobe After Effects 2026" }
    };
    Folder.myDocuments = { fsName: "/Users/test/Documents" };
    Folder.userData = { fsName: "/Users/test/Library/Application Support" };
    File = function (p) {
      var known = stubFiles[p];
      this.fsName = p;
      this.exists = !!known;
      this.length = known ? known.length : -1;
      this.alias = false;
      this.encoding = "";
      this.open = function () { return !!known; };
      this.read = function () { return known.head; };
      this.close = function () {};
    };
    stubFiles[presetPath] = { length: 2000, head: "RIFX\\u0000\\u0000\\u0000\\u0000FaFX" };
    app.effects.push({ matchName: "APC Colorama", displayName: "Colorama" });
    // The preset adds one effect and replaces the user's Rotation expression.
    layerA.applyPreset = function () {
      write("preset");
      layerA.effects.nodes.push({ matchName: "APC Colorama", name: "Colorama", enabled: true, params: [] });
      stored = "wiggle(2, 5)";
    };
  `);
  const id = f.evaluate("layerId") as number;
  const result = f.apply([
    {
      op: "applyPreset",
      layer: { id },
      file: f.evaluate("presetPath") as string,
      keep: null,
      expressions: false,
      effectRef: null,
      name: null,
      params: []
    }
  ]);
  assert.equal(result.status, "ok", JSON.stringify(result.error));
  assert.equal(f.evaluate("rot.expression"), "time * 2");
  const report = (result.data as { presets: { expressionsRemoved: number }[] }).presets[0]!;
  assert.equal(report.expressionsRemoved, 1);
});

test("ES3 host keeps preset expressions only on the JavaScript engine when expressions are on", () => {
  // D15: the legacy ExtendScript engine exposes system.callSystem, which a key
  // built at run time can reach past the text scanner; a preset's expressions
  // are removed there even with expressions on.
  for (const [engine, kept] of [
    ["extendscript", false],
    ["javascript-1.0", true]
  ] as const) {
    const f = es3();
    f.evaluate(EXPRESSION_SETUP);
    f.evaluate(`
      stored = "time * 2"; rot.expressionEnabled = true;
      var presetPath = "/Applications/Adobe After Effects 2026/Presets/Synthetics/CD Back.ffx";
      $.os = "Macintosh OS 14.0";
      $.getenv = function () { return ""; };
      Folder.appPackage = {
        fsName: "/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app",
        parent: { fsName: "/Applications/Adobe After Effects 2026" }
      };
      Folder.myDocuments = { fsName: "/Users/test/Documents" };
      Folder.userData = { fsName: "/Users/test/Library/Application Support" };
      File = function (p) {
        var known = stubFiles[p];
        this.fsName = p;
        this.exists = !!known;
        this.length = known ? known.length : -1;
        this.alias = false;
        this.encoding = "";
        this.open = function () { return !!known; };
        this.read = function () { return known.head; };
        this.close = function () {};
      };
      stubFiles[presetPath] = { length: 2000, head: "RIFX\\u0000\\u0000\\u0000\\u0000FaFX" };
      app.effects.push({ matchName: "APC Colorama", displayName: "Colorama" });
      // The preset adds one effect and replaces the user's Rotation expression.
      layerA.applyPreset = function () {
        write("preset");
        layerA.effects.nodes.push({ matchName: "APC Colorama", name: "Colorama", enabled: true, params: [] });
        stored = "wiggle(2, 5)";
      };
    `);
    f.evaluate("app.project.expressionEngine = " + JSON.stringify(engine));
    const result = f.apply([
      {
        op: "applyPreset",
        layer: { id: f.evaluate("layerId") as number },
        file: f.evaluate("presetPath") as string,
        keep: null,
        expressions: true,
        effectRef: null,
        name: null,
        params: []
      }
    ]);
    assert.equal(result.status, "ok", JSON.stringify(result.error));
    const report = (
      result.data as { presets: { expressionsKept: number; expressionsRemoved: number }[] }
    ).presets[0]!;
    assert.equal(report.expressionsKept, kept ? 1 : 0, engine);
    assert.equal(report.expressionsRemoved, kept ? 0 : 1, engine);
    assert.equal(f.evaluate("rot.expression"), kept ? "wiggle(2, 5)" : "time * 2", engine);
  }
});

test("ES3 host keeps a preset-sealed effect stack sealed on a same-batch duplicate", () => {
  const f = es3();
  f.evaluate(`
    var layerB = makeLayer("shape"); allLayers.push(layerB);
    var macInstall = "/Applications/Adobe After Effects 2026/Presets/Synthetics/CD Back.ffx";
    $.os = "Macintosh OS 14.0";
    $.getenv = function () { return ""; };
    Folder.appPackage = {
      fsName: "/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app",
      parent: { fsName: "/Applications/Adobe After Effects 2026" }
    };
    Folder.myDocuments = { fsName: "/Users/test/Documents" };
    Folder.userData = { fsName: "/Users/test/Library/Application Support" };
    File = function (p) {
      var known = stubFiles[p];
      this.fsName = p;
      this.exists = !!known;
      this.length = known ? known.length : -1;
      this.alias = false;
      this.encoding = "";
      this.open = function () { return !!known; };
      this.read = function () { return known.head; };
      this.close = function () {};
    };
    stubFiles[macInstall] = { length: 2000, head: "RIFX\\u0000\\u0000\\u0000\\u0000FaFX" };
    layerB.applyPreset = function () { write("preset"); };
    var layerBId = layerB.id;
  `);
  const id = f.evaluate("layerBId") as number;
  const result = f.apply([
    {
      op: "applyPreset",
      layer: { id },
      file: "/Applications/Adobe After Effects 2026/Presets/Synthetics/CD Back.ffx",
      keep: null,
      expressions: false,
      effectRef: null,
      name: null,
      params: []
    },
    { op: "duplicate", layer: { id }, ref: "copy", name: "Copy" },
    {
      op: "addEffect",
      layer: { ref: "copy" },
      effect: "ADBE Gaussian Blur 2",
      effectRef: null,
      name: null,
      params: []
    }
  ]);
  assert.equal(result.status, "error", JSON.stringify(result));
  assert.equal(result.error?.code, "UNSUPPORTED", JSON.stringify(result.error));
  assert.equal(result.error?.operationIndex, 2);
  assert.equal(result.error?.partialChanges, false);
});

test("nodePresetIo.writePreset uses unique temp names and handles concurrent identical writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ae-motion-presets-"));
  const prevLocal = process.env.LOCALAPPDATA;
  const prevHome = process.env.HOME;
  process.env.LOCALAPPDATA = dir;
  process.env.HOME = dir;
  try {
    const payload = new Uint8Array([0x52, 0x49, 0x46, 0x58, 1, 2, 3, 4]);
    await Promise.all([
      nodePresetIo.writePreset("aabbccdd", payload),
      nodePresetIo.writePreset("aabbccdd", payload),
      nodePresetIo.writePreset("aabbccdd", payload)
    ]);
    const presetDir = generatedPresetFolder();
    const files = readdirSync(presetDir);
    assert.deepEqual(files, ["colorama-aabbccdd.ffx"]);
    assert.equal(Buffer.compare(readFileSync(join(presetDir, files[0]!)), payload), 0);
  } finally {
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = prevLocal;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- video-scripts fix list: messages name the cause ----
test("setKeyframes on an expression-driven property names the property and the cause", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Blob");
  const scale = layer.properties.find((entry) => entry.path[1] === "ADBE Scale")!;
  scale.expressionEnabled = true;
  scale.expression = "[100, 100]";
  const { plan, context } = await planFor(ae, [
    {
      op: "setKeyframes",
      layer: { id: layer.id },
      property: "scale",
      keys: [{ frame: 0, value: [50, 50], ease: "linear" }]
    }
  ]);
  const issue = validatePlan(plan, context);
  assert.equal(issue?.code, "UNSUPPORTED");
  assert.match(issue!.message, /scale property is driven by an expression/);
  assert.doesNotMatch(issue!.message, /roving|separated/);
});
test("Colorama dropdown names pass the MCP pre-check; bad values name the param and the plan op", async () => {
  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Tint");
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAeMcpServer(ae, { templatePaths: { dir: "/nonexistent/templates" } }).connect(
    serverSide
  );
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  const context = await capturePlanContext(ae, 12);
  const plan = (operations: unknown[]) => ({
    schemaVersion: 1,
    target: { compId: 12, expectRevision: context.revision },
    intent: "Colorama names",
    assumptions: [],
    operations
  });
  // Seen 2026-12-07: dropdown item names read "Invalid params for addEffect".
  const named = (await client.callTool({
    name: "ae_apply_plan",
    arguments: {
      dryRun: true,
      plan: plan([
        {
          op: "addEffect",
          layer: { id: layer.id },
          effect: COLORAMA,
          params: { "Get Phase From": "Intensity", "Use Preset Palette": "Sunset" }
        }
      ])
    }
  })) as { content: { text: string }[]; isError?: boolean };
  assert.notEqual(named.isError, true, named.content[0]!.text);
  // A raw (unresolved) value reaching the batch check names the param and addEffect, not applyPreset.
  const issue = planProblem(
    plan([
      {
        op: "addEffect",
        layer: { id: layer.id },
        effect: COLORAMA,
        params: { "APC Colorama-0010": "Sunset" },
        outputCycle: CYCLE
      }
    ])
  );
  assert.equal(issue?.code, "INVALID_VALUE");
  assert.match(issue!.message, /effect parameter APC Colorama-0010 in addEffect/);
  assert.doesNotMatch(issue!.message, /applyPreset/);
  // An unknown item lists the allowed values.
  const wrong = validatePlan(
    plan([
      {
        op: "addEffect",
        layer: { id: layer.id },
        effect: COLORAMA,
        params: { "Use Preset Palette": "Sunrise" }
      }
    ]),
    context
  );
  assert.equal(wrong?.code, "INVALID_VALUE");
  assert.match(wrong!.message, /Use Preset Palette .* one of: .*Sunset/);
});
test("a generated preset is refused as a plan applyPreset and needs keep APC Colorama at the batch level", async () => {
  const hash = outputCycleHash(CYCLE);
  const plan = planProblem(
    opPlan([{ op: "applyPreset", layer: { id: 1 }, file: "generated:" + hash }])
  );
  assert.equal(plan?.code, "UNSUPPORTED");
  assert.match(plan?.hint ?? "", /outputCycle/);
  const path = planProblem(
    opPlan([{ op: "applyPreset", layer: { id: 1 }, file: "presets/a.ffx" }])
  );
  assert.equal(path?.code, "INVALID_VALUE");
  assert.match(path?.message ?? "", /absolute \.ffx path/);

  const ae = new FakeAe();
  const layer = ae.addLayerTo(12, "shape", "Gradient");
  const { plan: valid, context } = await planFor(ae, [
    { op: "addEffect", layer: { id: layer.id }, effect: "Colorama", outputCycle: CYCLE }
  ]);
  const compiled = compilePlan(valid, context);
  const presetOp = compiled.batch.operations[0]!;
  for (const keep of [null, ["ADBE Ramp"]]) {
    const batch = {
      ...compiled.batch,
      operations: [{ ...presetOp, keep, effectRef: null, name: null, params: [] }]
    };
    assert.equal(batchProblem(batch)?.code, "UNSUPPORTED", JSON.stringify(keep));
    const vm = createContext({});
    runInContext(nativeStub, vm);
    runInContext(hostSource(), vm);
    const json = JSON.stringify({
      schemaVersion: 1,
      requestId: "preset_keep",
      method: "applyBatch",
      params: { batch }
    });
    const reply = JSON.parse(
      runInContext("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")", vm) as string
    ) as { status: string; error?: { code: string; message: string } };
    assert.equal(reply.error?.code, "UNSUPPORTED", JSON.stringify(reply));
    assert.match(reply.error?.message ?? "", /whole effect stack/);
  }
});
