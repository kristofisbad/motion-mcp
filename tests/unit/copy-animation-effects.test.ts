import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  batchProblem,
  planProblem,
  validateHostResult,
  type AgentError,
  type EditPlan,
  type HostBatch,
  type HostResult
} from "@motion-mcp/contracts";
import {
  applyPlan,
  capturePlanContext,
  captureProjectContext,
  compilePlan,
  setExpressionsOverride,
  validatePlan
} from "@motion-mcp/core";
import { createAeMcpServer } from "../../apps/mcp-server/src/server";
import { FakeAe, fakeEffect, type FakeLayer } from "../fake-ae/fake-ae";
import { card, editPlan, planContext, projectContext } from "../fixtures/plans";
import { hostSource } from "../fixtures/host-source";
import { nativeStub } from "../fixtures/native-stub";

// The owner's settings file must not change these tests: expressions are off.
setExpressionsOverride(false);
function projectPlan(operations: unknown[], expectRevision = projectContext().revision): unknown {
  return {
    schemaVersion: 1,
    target: { project: true, expectRevision },
    intent: "Cross-comp copy",
    assumptions: [],
    operations
  };
}

async function connectMcp(ae: FakeAe) {
  const server = createAeMcpServer(ae);
  const client = new Client({ name: "copy-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const reply = await client.callTool({ name, arguments: args });
    const text = (reply.content as { type: string; text: string }[])[0]!.text;
    return { isError: Boolean(reply.isError), data: JSON.parse(text) };
  };
  return { call, client, server };
}

function nativeVm() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "copy_native", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  return { evaluate, call };
}

test("planProblem and batchProblem enforce copyAnimation and copyEffects bounds, scopes and refusals", () => {
  const ctx = planContext();
  // expressions: true is a valid plan field; the core refuses it while expressions are off (D15).
  const exprIssue = validatePlan(
    {
      schemaVersion: 1,
      target: { compId: ctx.comp.id, expectRevision: ctx.revision },
      intent: "Try copying expressions",
      assumptions: [],
      operations: [
        {
          op: "copyAnimation",
          from: { id: 431 },
          to: [{ id: 432 }],
          expressions: true
        }
      ]
    },
    ctx
  );
  assert.equal(exprIssue?.code, "UNSUPPORTED");
  assert.match(exprIssue?.message ?? "", /expressions are not copied while expressions are off/);
  assert.match(
    exprIssue?.hint ?? "",
    /Only the owner can turn them on: add "expressions": true to settings.json/
  );

  const structuralCases: [string, unknown, AgentError["code"], boolean][] = [
    [
      "wildcard count > 8",
      {
        op: "copyAnimation",
        from: { compId: 12, id: 1 },
        to: { comps: [12], match: "a*b*c*d*e*f*g*h*i*" }
      },
      "LIMIT_EXCEEDED",
      true
    ],
    [
      "explicit targets > 50",
      {
        op: "copyAnimation",
        from: { compId: 12, id: 1 },
        to: Array.from({ length: 51 }, (_, idx) => ({ compId: 12, id: idx + 2 }))
      },
      "LIMIT_EXCEEDED",
      true
    ],
    [
      "distinct comps in explicit targets > 20",
      {
        op: "copyAnimation",
        from: { compId: 1, id: 1 },
        to: Array.from({ length: 21 }, (_, idx) => ({ compId: idx + 1, id: idx + 2 }))
      },
      "LIMIT_EXCEEDED",
      true
    ],
    [
      "pattern comps > 20",
      {
        op: "copyEffects",
        from: { compId: 1, id: 1 },
        to: { comps: Array.from({ length: 21 }, (_, idx) => idx + 1), match: "card-*" }
      },
      "LIMIT_EXCEEDED",
      true
    ],
    [
      "properties > 32",
      {
        op: "copyAnimation",
        from: { compId: 12, id: 1 },
        to: [{ compId: 12, id: 2 }],
        properties: Array.from({ length: 33 }, (_, idx) => `ADBE Effect Parade/${idx + 1}/Param`)
      },
      "LIMIT_EXCEEDED",
      true
    ],
    [
      "bare {id} in project plan",
      {
        op: "copyAnimation",
        from: { id: 1 },
        to: [{ compId: 12, id: 2 }]
      },
      "VALIDATION_FAILED",
      true
    ],
    [
      "foreign compId in comp plan",
      {
        op: "copyAnimation",
        from: { id: 431 },
        to: [{ compId: 99, id: 500 }]
      },
      "VALIDATION_FAILED",
      false
    ],
    [
      "foreign comp in pattern of comp plan",
      {
        op: "copyEffects",
        from: { id: 431 },
        to: { comps: [ctx.comp.id, 99], match: "card-*" }
      },
      "VALIDATION_FAILED",
      false
    ],
    ["non-cross-comp op in project plan", card, "VALIDATION_FAILED", true],
    [
      "copy layer onto itself",
      {
        op: "copyAnimation",
        from: { compId: 12, id: 1 },
        to: [{ compId: 12, id: 1 }]
      },
      "INVALID_VALUE",
      true
    ],
    [
      "duplicate explicit target",
      {
        op: "copyAnimation",
        from: { compId: 12, id: 1 },
        to: [
          { compId: 12, id: 2 },
          { compId: 12, id: 2 }
        ]
      },
      "INVALID_VALUE",
      true
    ],
    [
      "duplicate comp in pattern",
      {
        op: "copyEffects",
        from: { compId: 12, id: 1 },
        to: { comps: [12, 12], match: "card-*" }
      },
      "INVALID_VALUE",
      true
    ],
    [
      "unsupported property root",
      {
        op: "copyAnimation",
        from: { compId: 12, id: 1 },
        to: [{ compId: 12, id: 2 }],
        properties: ["ADBE Layer Styles"]
      },
      "INVALID_VALUE",
      true
    ],
    [
      "duplicate effect selector",
      {
        op: "copyEffects",
        from: { compId: 12, id: 1 },
        to: [{ compId: 12, id: 2 }],
        effects: [1, 1]
      },
      "INVALID_VALUE",
      true
    ]
  ];

  for (const [label, op, expectedCode, isProject] of structuralCases) {
    const plan = isProject
      ? projectPlan([op])
      : {
          schemaVersion: 1,
          target: { compId: ctx.comp.id, expectRevision: ctx.revision },
          intent: label,
          assumptions: [],
          operations: [op]
        };
    const issue = planProblem(plan);
    assert.equal(issue?.code, expectedCode, `${label}: got ${JSON.stringify(issue)}`);
  }

  // Retime conflict with copyAnimation in same comp plan
  const retimeIssue = planProblem(
    editPlan(ctx, [
      { op: "offsetKeys", layer: { id: 431 }, frames: 5 },
      { op: "copyAnimation", from: { id: 431 }, to: [{ id: 431 }] }
    ])
  );
  assert.ok(retimeIssue !== undefined);
  const retimeTargetIssue = planProblem(
    editPlan(ctx, [
      { op: "copyAnimation", from: { id: 431 }, to: { comps: [ctx.comp.id], match: "card-*" } },
      { op: "offsetKeys", layer: { id: 431 }, frames: 5 }
    ])
  );
  assert.equal(retimeTargetIssue?.code, "VALIDATION_FAILED");
});

test("Node batchProblem and ES3 validateBatch agree on cross-comp batch rules", () => {
  const f = nativeVm();
  const rev = { projectRevision: f.call("inspectProject").revision! };
  const invalidBatches: [string, unknown, AgentError["code"]][] = [
    [
      "project batch rejects bare {id}",
      {
        schemaVersion: 1,
        taskId: "t1",
        summary: "bad",
        compId: null,
        expectRevision: rev.projectRevision,
        operations: [
          {
            op: "copyAnimation",
            from: { id: 431 },
            to: [{ compId: 12, id: 432 }],
            properties: ["ADBE Transform Group"],
            timing: false,
            expressions: false
          }
        ]
      },
      "VALIDATION_FAILED"
    ],
    [
      "project batch rejects wildcard > 8",
      {
        schemaVersion: 1,
        taskId: "t2",
        summary: "bad",
        compId: null,
        expectRevision: rev.projectRevision,
        operations: [
          {
            op: "copyAnimation",
            from: { compId: 12, id: 431 },
            to: { comps: [12], match: "*1*2*3*4*5*6*7*8*" },
            properties: ["ADBE Transform Group"],
            timing: false,
            expressions: false
          }
        ]
      },
      "LIMIT_EXCEEDED"
    ],
    [
      "comp batch rejects foreign compId",
      {
        schemaVersion: 1,
        taskId: "t3",
        summary: "bad",
        compId: 12,
        expectRevision: f.call("inspectComp").revision!,
        operations: [
          {
            op: "copyEffects",
            from: { id: 431 },
            to: [{ compId: 99, id: 500 }],
            effects: null,
            keys: true,
            replace: false
          }
        ]
      },
      "VALIDATION_FAILED"
    ],
    [
      "copyAnimation rejects > 16 path segments",
      {
        schemaVersion: 1,
        taskId: "t4",
        summary: "bad",
        compId: null,
        expectRevision: rev.projectRevision,
        operations: [
          {
            op: "copyAnimation",
            from: { compId: 12, id: 431 },
            to: [{ compId: 12, id: 432 }],
            properties: [
              "ADBE Root Vectors Group/" + Array.from({ length: 16 }, () => "g").join("/")
            ],
            timing: false,
            expressions: false
          }
        ]
      },
      "INVALID_VALUE"
    ]
  ];

  for (const [label, batch, expectedCode] of invalidBatches) {
    const nodeIssue = batchProblem(batch as HostBatch);
    assert.equal(nodeIssue?.code, expectedCode, `Node ${label}: ${JSON.stringify(nodeIssue)}`);
    const hostReply = f.call("applyBatch", { batch });
    assert.equal(hostReply.status, "error", `ES3 ${label}`);
    assert.equal(hostReply.error?.code, expectedCode, `ES3 ${label}: ${JSON.stringify(hostReply)}`);
    assert.equal(hostReply.error?.partialChanges, false);
  }
});

function posKey(frame: number, value: [number, number], out: number[]) {
  return {
    time: frame / 30,
    value,
    key: {
      frame,
      value,
      interpolation: "bezier" as const,
      inInterpolation: "bezier" as const,
      outInterpolation: "bezier" as const,
      incoming: [{ speed: 0, influence: 33 }],
      outgoing: [{ speed: 5, influence: 70 }]
    },
    spatialInTangent: [0, 0],
    spatialOutTangent: out,
    spatialContinuous: false,
    spatialAutoBezier: false,
    temporalContinuous: true,
    temporalAutoBezier: false,
    roving: frame === 15
  };
}
function propOf(layer: FakeLayer, matchName: string) {
  return layer.properties.find((p) => p.path[1] === matchName)!;
}
function fakeScene() {
  const ae = new FakeAe();
  ae.addComp(13, "Card B", 30, 4);
  const src = ae.addLayerTo(12, "shape", "restaurant-1");
  const dstA = ae.addLayerTo(12, "shape", "restaurant-2");
  const dstB1 = ae.addLayerTo(13, "shape", "restaurant-3");
  const dstB2 = ae.addLayerTo(13, "shape", "restaurant-4");
  src.timing = { startTime: 5 / 30, inPoint: 10 / 30, outPoint: 90 / 30 };
  const pos = propOf(src, "ADBE Position");
  pos.keys = [posKey(5, [200, 300], [60, -20]), posKey(15, [500, 200], [40, 0])];
  pos.rovingKeys = true;
  src.effects = [fakeEffect("ADBE Gaussian Blur 2")];
  src.effects[0]!.params![0]!.keys = [
    { time: 5 / 30, value: 0, ease: "easeOut" },
    { time: 15 / 30, value: 24, ease: "easeIn" }
  ];
  return { ae, src, dstA, dstB1, dstB2 };
}

test("MCP cross-comp copyAnimation and copyEffects copy eases, tangents, roving, timing and effect keys", async () => {
  const { ae, src, dstA, dstB1, dstB2 } = fakeScene();
  const { call } = await connectMcp(ae);
  const status = await call("ae_status");
  assert.equal(status.isError, false);
  const rev = status.data.projectRevision as string;
  const applied = await call("ae_apply_plan", {
    plan: projectPlan(
      [
        {
          op: "copyAnimation",
          from: { compId: 12, id: src.id },
          to: { comps: [12, 13], match: "restaurant-*" },
          timing: true
        },
        {
          op: "copyEffects",
          from: { compId: 12, id: src.id },
          to: [
            { compId: 12, id: dstA.id },
            { compId: 13, id: dstB1.id }
          ]
        }
      ],
      rev
    )
  });
  assert.equal(applied.isError, false, JSON.stringify(applied.data).slice(0, 600));
  const srcPos = propOf(src, "ADBE Position");
  for (const dst of [dstA, dstB1, dstB2]) {
    const p = propOf(dst, "ADBE Position");
    assert.deepEqual(p.keys, srcPos.keys);
    assert.equal(p.rovingKeys, true);
    assert.deepEqual(dst.timing, src.timing);
  }
  assert.equal(src.effects!.length, 1, "source effects untouched");
  assert.equal(dstA.effects![0]!.params![0]!.keys.length, 2);
  assert.equal(dstA.effects![0]!.params![0]!.keys[1]!.ease, "easeIn");
  assert.equal(dstB1.effects!.length, 1);
  assert.equal(dstB2.effects?.length ?? 0, 0, "unlisted target gets no effects");
  // The applied plan changed the project revision: replaying the old one is stale.
  const stale = await call("ae_apply_plan", {
    plan: projectPlan(
      [
        {
          op: "copyAnimation",
          from: { compId: 12, id: src.id },
          to: [{ compId: 13, id: dstB1.id }]
        }
      ],
      rev
    )
  });
  assert.equal(stale.isError, true);
  assert.match(JSON.stringify(stale.data), /STALE_STATE/);
});

test("copyAnimation timing:false shifts by target startTime, converts across fps and refuses sub-frame keys", async () => {
  const ae = new FakeAe();
  ae.addComp(24, "Film 24", 24, 4);
  const src = ae.addLayerTo(12, "shape", "card-src");
  const dst = ae.addLayerTo(24, "shape", "card-dst");
  dst.timing = { startTime: 0.5, inPoint: 0.5, outPoint: 3 };
  const pos = propOf(src, "ADBE Position");
  pos.keys = [posKey(0, [0, 0], [0, 0]), posKey(15, [100, 0], [0, 0])];
  const { call } = await connectMcp(ae);
  const rev = (await call("ae_status")).data.projectRevision as string;
  const plan = (r: string) =>
    projectPlan(
      [
        {
          op: "copyAnimation",
          from: { compId: 12, id: src.id },
          to: [{ compId: 24, id: dst.id }],
          properties: ["ADBE Transform Group"]
        }
      ],
      r
    );
  const ok = await call("ae_apply_plan", { plan: plan(rev) });
  assert.equal(ok.isError, false, JSON.stringify(ok.data).slice(0, 600));
  const keys = propOf(dst, "ADBE Position").keys;
  assert.deepEqual(
    keys.map((k) => k.key.frame),
    [12, 24]
  );
  // A key at 1/30 s is 0.8 frames at 24 fps: refused, nothing written.
  pos.keys = [posKey(1, [0, 0], [0, 0]), posKey(15, [100, 0], [0, 0])];
  dst.properties.forEach((p) => (p.keys = []));
  ae.edit(dst, () => {});
  const rev2 = (await call("ae_status")).data.projectRevision as string;
  const refused = await call("ae_apply_plan", { plan: plan(rev2) });
  assert.equal(refused.isError, true);
  assert.match(JSON.stringify(refused.data), /INVALID_VALUE/);
  assert.equal(propOf(dst, "ADBE Position").keys.length, 0);
});

test("wildcard, missing source effect and unknown comp refuse cleanly", async () => {
  const { ae, src, dstA } = fakeScene();
  ae.addLayerTo(12, "shape", "dup");
  ae.addLayerTo(12, "shape", "dup");
  const { call } = await connectMcp(ae);
  const rev = (await call("ae_status")).data.projectRevision as string;
  const run = async (op: Record<string, unknown>) =>
    call("ae_apply_plan", {
      plan: projectPlan([{ from: { compId: 12, id: src.id }, ...op }], rev)
    });
  const zero = await run({ op: "copyAnimation", to: { comps: [13], match: "nothing-*" } });
  assert.match(JSON.stringify(zero.data), /INVALID_VALUE/);
  const multi = await run({ op: "copyAnimation", to: { comps: [12], match: "dup" } });
  assert.match(JSON.stringify(multi.data), /INVALID_VALUE/);
  const badFx = await run({ op: "copyEffects", effects: [9], to: [{ compId: 12, id: dstA.id }] });
  assert.equal(badFx.isError, true);
  const noComp = await run({ op: "copyAnimation", to: { comps: [99], match: "a*" } });
  assert.equal(noComp.isError, true);
  const expr = await run({
    op: "copyAnimation",
    expressions: true,
    to: [{ compId: 12, id: dstA.id }]
  });
  assert.match(JSON.stringify(expr.data), /UNSUPPORTED/);
  assert.equal(dstA.effects?.length ?? 0, 0);
});

test("ES3 host executes cross-comp copyAnimation and copyEffects in one undo group and restores selection in every comp", () => {
  const f = nativeVm();
  f.evaluate(`
    var compB = nativeComp("Comp B", 1920, 1080, 1, 4, 30);
    Object.defineProperty(compB, "selectedLayers", {
      get: function () { return compB.nativeLayers.filter(function (l) { return l.selected; }); }
    });
    function addToCompB(layer) {
      layer.containingComp = compB;
      compB.nativeLayers.push(layer);
      otherLayers.push(layer);
      Object.defineProperty(layer, "index", {
        get: function () { return compB.nativeLayers.indexOf(layer) + 1; }
      });
      return layer;
    }

    var sentinelA = makeLayer("shape"); sentinelA.name = "SentinelA"; sentinelA.selected = true; allLayers.unshift(sentinelA);
    user.selected = false;

    var mapA = makeLayer("shape"); mapA.name = "depth-map"; mapA.selected = false; allLayers.push(mapA);
    var src = makeLayer("shape"); src.name = "restaurant-1"; src.selected = false; src.locked = true;
    src.fixtureTiming(5 / 30, 10 / 30, 50 / 30);
    src.transforms["ADBE Position"].isSpatial = true;
    src.transforms["ADBE Position"].propertyValueType = PropertyValueType.ThreeD_SPATIAL;
    src.transforms["ADBE Position"].keys = [
      { time: 5 / 30, value: [200, 300, 0], incoming: "bezier", outgoing: "bezier", incomingEase: [new KeyframeEase(0, 33)], outgoingEase: [new KeyframeEase(0, 70)], spatialIncoming: [0, 0, 0], spatialOutgoing: [60, -20, 0], spatialContinuous: false, spatialAuto: false, roving: false },
      { time: 19.2 / 30, value: [500, 200, 0], incoming: "bezier", outgoing: "bezier", incomingEase: [new KeyframeEase(50, 50)], outgoingEase: [new KeyframeEase(50, 50)], spatialIncoming: [-40, 0, 0], spatialOutgoing: [40, 0, 0], spatialContinuous: true, spatialAuto: false, roving: true },
      { time: 35 / 30, value: [800, 300, 0], incoming: "bezier", outgoing: "bezier", incomingEase: [new KeyframeEase(0, 85)], outgoingEase: [new KeyframeEase(0, 33)], spatialIncoming: [-60, 20, 0], spatialOutgoing: [0, 0, 0], spatialContinuous: false, spatialAuto: false, roving: false }
    ];
    var grpSrc = vectorNode("ADBE Vector Group");
    var rectSrc = vectorNode("ADBE Vector Shape - Rect");
    rectSrc.properties["ADBE Vector Rect Size"].keys = [
      { time: 5 / 30, value: [180, 90], incoming: "bezier", outgoing: "bezier", incomingEase: [new KeyframeEase(0, 33)], outgoingEase: [new KeyframeEase(0, 65)] },
      { time: 35 / 30, value: [360, 180], incoming: "bezier", outgoing: "bezier", incomingEase: [new KeyframeEase(0, 80)], outgoingEase: [new KeyframeEase(0, 33)] }
    ];
    grpSrc.children.push(rectSrc);
    src.root.groups.push(grpSrc);

    var blurSrc = effectNode("ADBE Gaussian Blur 2");
    blurSrc.params[0].keys = [
      { time: 5 / 30, value: 0, incoming: "bezier", outgoing: "bezier", incomingEase: [new KeyframeEase(0, 33)], outgoingEase: [new KeyframeEase(0, 75)] },
      { time: 35 / 30, value: 30, incoming: "bezier", outgoing: "bezier", incomingEase: [new KeyframeEase(0, 85)], outgoingEase: [new KeyframeEase(0, 33)] }
    ];
    var dispSrc = effectNode("ADBE Displacement Map");
    dispSrc.params[0].value = mapA.index;
    src.effects.nodes.push(blurSrc, dispSrc);
    allLayers.push(src);

    function makeDst(name) {
      var l = makeLayer("shape"); l.name = name; l.selected = false;
      l.transforms["ADBE Position"].isSpatial = true;
      l.transforms["ADBE Position"].propertyValueType = PropertyValueType.ThreeD_SPATIAL;
      var g = vectorNode("ADBE Vector Group");
      g.children.push(vectorNode("ADBE Vector Shape - Rect"));
      l.root.groups.push(g);
      return l;
    }

    var dstA = makeDst("restaurant-2");
    dstA.effects.nodes.push(effectNode("ADBE Gaussian Blur 2"));
    allLayers.push(dstA);

    var sentinelB = addToCompB(makeLayer("shape")); sentinelB.name = "SentinelB"; sentinelB.selected = true;
    var fillerB = addToCompB(makeLayer("footage")); fillerB.name = "bg"; fillerB.selected = false;
    var mapB = addToCompB(makeLayer("shape")); mapB.name = "depth-map"; mapB.selected = false;
    var dstB = addToCompB(makeDst("restaurant-3"));

    events = [];
  `);

  const ids = f.evaluate<{
    compA: number;
    compB: number;
    src: number;
    dstA: number;
    dstB: number;
    sentinelA: number;
    sentinelB: number;
    mapBIndex: number;
  }>(
    `({ compA: comp.id, compB: compB.id, src: src.id, dstA: dstA.id, dstB: dstB.id, sentinelA: sentinelA.id, sentinelB: sentinelB.id, mapBIndex: mapB.index })`
  );

  const pCtx = projectContext();
  const statusData = { projectRevision: f.call("inspectProject").revision! };
  pCtx.revision = statusData.projectRevision;

  const plan: EditPlan = {
    schemaVersion: 1,
    target: { project: true, expectRevision: pCtx.revision },
    intent: "Cross-comp host copy",
    assumptions: [],
    operations: [
      {
        op: "copyAnimation",
        from: { compId: ids.compA, id: ids.src },
        to: { comps: [ids.compA, ids.compB], match: "restaurant-*" },
        properties: ["ADBE Transform Group", "ADBE Root Vectors Group"],
        timing: true
      },
      {
        op: "copyEffects",
        from: { compId: ids.compA, id: ids.src },
        to: { comps: [ids.compA, ids.compB], match: "restaurant-*" },
        effects: ["Gaussian Blur", "ADBE Displacement Map"],
        keys: true,
        replace: true
      }
    ]
  };
  assert.equal(validatePlan(plan, pCtx), undefined);
  const compiled = compilePlan(plan, pCtx);

  // Force native mutation of selection during writes to verify multi-comp selection restore
  f.evaluate(`
    var origAdd = dstB.effects.addProperty;
    dstB.effects.addProperty = function (name) {
      sentinelB.selected = false;
      dstB.selected = true;
      return origAdd(name);
    };
  `);

  const result = f.call("applyBatch", { batch: compiled.batch });
  assert.equal(result.status, "ok", JSON.stringify(result));

  const verify = f.evaluate<{
    begins: number;
    ends: number;
    selA: number[];
    selB: number[];
    dstBPosKeys: number;
    dstBRoving: boolean;
    dstBSpatialCont: boolean;
    dstBSpatialOut0: number[];
    dstBRectEnd: number[];
    dstBStart: number;
    dstAEffects: number;
    dstBBlurKeys: number;
    dstBDispLayerIndex: number;
  }>(`({
    begins: events.filter(function (e) { return e === "begin"; }).length,
    ends: events.filter(function (e) { return e === "end"; }).length,
    selA: comp.selectedLayers.map(function (l) { return l.id; }),
    selB: compB.selectedLayers.map(function (l) { return l.id; }),
    dstBPosKeys: dstB.transforms["ADBE Position"].keys.length,
    dstBRoving: !!dstB.transforms["ADBE Position"].keys[1].roving,
    dstBSpatialCont: !!dstB.transforms["ADBE Position"].keys[1].spatialContinuous,
    dstBSpatialOut0: dstB.transforms["ADBE Position"].keys[0].spatialOutgoing,
    dstBRectEnd: dstB.root.groups[0].children[0].properties["ADBE Vector Rect Size"].keys[1].value,
    dstBStart: dstB.startTime,
    dstAEffects: dstA.effects.nodes.length,
    dstBBlurKeys: dstB.effects.nodes[0].params[0].keys.length,
    dstBDispLayerIndex: dstB.effects.nodes[1].params[0].value
  })`);

  assert.equal(verify.begins, 1);
  assert.equal(verify.ends, 1);
  assert.deepEqual([...verify.selA], [ids.sentinelA]);
  assert.deepEqual([...verify.selB], [ids.sentinelB]);
  assert.equal(verify.dstBPosKeys, 3);
  assert.equal(verify.dstBRoving, true);
  assert.equal(verify.dstBSpatialCont, true);
  assert.deepEqual([...verify.dstBSpatialOut0], [60, -20, 0]);
  assert.deepEqual([...verify.dstBRectEnd], [360, 180]);
  assert.ok(Math.abs(verify.dstBStart - 5 / 30) < 1e-9);
  assert.equal(verify.dstAEffects, 2);
  assert.equal(verify.dstBBlurKeys, 2);
  assert.equal(verify.dstBDispLayerIndex, ids.mapBIndex);
});

test("compilePlan and dryRun run batchProblem to refuse invalid project and copy batches", async () => {
  const ae = new FakeAe();
  const l1 = ae.addLayerTo(12, "shape", "One");
  const proj = await captureProjectContext(ae);
  const comp = await capturePlanContext(ae, 12);

  // Project-target plan with non-allowed op (rename) refused via dryRun.
  const badProj = await applyPlan(
    ae,
    {
      schemaVersion: 1,
      target: { project: true, expectRevision: proj.revision },
      intent: "Bad project op",
      assumptions: [],
      operations: [{ op: "rename", layer: { id: l1.id }, name: "Two" }]
    } as unknown as EditPlan,
    proj,
    { dryRun: true, requestId: "dry-proj" }
  );
  assert.equal(badProj.status, "error");
  assert.equal(badProj.error?.code, "VALIDATION_FAILED");

  // Copy op targeting self refused via dryRun.
  const selfCopy = await applyPlan(
    ae,
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: comp.revision },
      intent: "Self copy",
      assumptions: [],
      operations: [{ op: "copyAnimation", from: { id: l1.id }, to: [{ id: l1.id }] }]
    },
    comp,
    { dryRun: true, requestId: "dry-self" }
  );
  assert.equal(selfCopy.status, "error");
  assert.equal(selfCopy.error?.code, "INVALID_VALUE");

  // Duplicate copy targets refused via dryRun.
  const l2 = ae.addLayerTo(12, "shape", "Two");
  const comp2 = await capturePlanContext(ae, 12);
  const dupTarget = await applyPlan(
    ae,
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: comp2.revision },
      intent: "Dup copy",
      assumptions: [],
      operations: [{ op: "copyAnimation", from: { id: l1.id }, to: [{ id: l2.id }, { id: l2.id }] }]
    },
    comp2,
    { dryRun: true, requestId: "dry-dup" }
  );
  assert.equal(dupTarget.status, "error");
  assert.equal(dupTarget.error?.code, "INVALID_VALUE");
});

test("plan-executor rejects copyAnimation/copyEffects when host reports wrong explicit {compId, layerId} pairs", async () => {
  let swapId = 0;
  class LyingCopyHost extends FakeAe {
    override async request(req: Parameters<FakeAe["request"]>[0], pin?: string) {
      const reply = await super.request(req, pin);
      if (req.method === "applyBatch" && reply.result.status === "ok") {
        const data = reply.result.data as {
          copied?: { targets: { compId: number; layerId: number }[] }[];
        };
        if (data.copied?.[0]?.targets[0]) {
          data.copied[0].targets[0].layerId = swapId;
          reply.result.changedLayerIds = [swapId];
        }
      }
      return reply;
    }
  }
  const host = new LyingCopyHost();
  const src = host.addLayerTo(12, "shape", "Src");
  const dst = host.addLayerTo(12, "shape", "Dst");
  const other = host.addLayerTo(12, "shape", "Other");
  swapId = other.id;
  const ctx = await capturePlanContext(host, 12);
  const res = await applyPlan(
    host,
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: ctx.revision },
      intent: "Explicit copy check",
      assumptions: [],
      operations: [{ op: "copyAnimation", from: { id: src.id }, to: [{ id: dst.id }] }]
    },
    ctx,
    { requestId: "req-lying-copy" }
  );
  assert.equal(res.status, "partial");
  assert.equal(res.error?.code, "PROTOCOL_MISMATCH");
});

test("validator refuses copyEffects from or to a layer sealed by applyPreset in the same plan", async () => {
  const ae = new FakeAe();
  const a = ae.addLayerTo(12, "shape", "A");
  const b = ae.addLayerTo(12, "shape", "B");
  ae.edit(a, (l) => {
    l.effects = [fakeEffect("ADBE Gaussian Blur 2")];
  });
  const ctx = await capturePlanContext(ae, 12);
  const presetPath =
    "C:\\Users\\test\\Documents\\Adobe\\After Effects 2027\\User Presets\\Glow.ffx";

  const fromSealed = validatePlan(
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: ctx.revision },
      intent: "copy from sealed",
      assumptions: [],
      operations: [
        { op: "applyPreset", layer: { id: a.id }, file: presetPath },
        { op: "copyEffects", from: { id: a.id }, to: [{ id: b.id }] }
      ]
    },
    ctx
  );
  assert.equal(fromSealed?.code, "UNSUPPORTED");
  assert.equal(fromSealed?.operationIndex, 1);

  const toSealed = validatePlan(
    {
      schemaVersion: 1,
      target: { compId: 12, expectRevision: ctx.revision },
      intent: "copy to sealed",
      assumptions: [],
      operations: [
        { op: "applyPreset", layer: { id: b.id }, file: presetPath },
        { op: "copyEffects", from: { id: a.id }, to: [{ id: b.id }] }
      ]
    },
    ctx
  );
  assert.equal(toSealed?.code, "UNSUPPORTED");
  assert.equal(toSealed?.operationIndex, 1);
});

test("ES3 preflight refuses same-plan edits after copyAnimation/copyEffects and reversed destination timing", () => {
  const f = nativeVm();
  f.evaluate(`
    groupDepth = 1;
    var src = makeLayer("shape"); src.name = "Src";
    src.effects.nodes.push(effectNode("ADBE Gaussian Blur 2"));
    var dst = makeLayer("shape"); dst.name = "Dst";
    var revDst = makeLayer("shape"); revDst.name = "RevDst";
    revDst.fixtureTiming(0, 2, 1);
    allLayers.push(src, dst, revDst);
    groupDepth = 0;
    events = [];
    var srcId = src.id, dstId = dst.id, revDstId = revDst.id;
  `);
  const ids = f.evaluate<{ srcId: number; dstId: number; revDstId: number }>(
    "({ srcId: srcId, dstId: dstId, revDstId: revDstId })"
  );
  const rev = f.call("inspectComp", { compId: 12 }).revision!;
  const runBatch = (operations: unknown[]) =>
    f.call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "t_cp",
        summary: "copy preflight",
        compId: 12,
        expectRevision: rev,
        operations
      }
    });

  // Item 9: copyAnimation timing: true refuses destination with inPoint >= outPoint.
  const revRes = runBatch([
    {
      op: "copyAnimation",
      from: { id: ids.srcId },
      to: [{ id: ids.revDstId }],
      properties: ["ADBE Transform Group"],
      timing: true,
      expressions: false
    }
  ]);
  assert.equal(revRes.error?.code, "UNSUPPORTED");

  // Item 8(a): copyAnimation followed by setProperty on copied property refuses VALIDATION_FAILED.
  const afterAnim = runBatch([
    {
      op: "copyAnimation",
      from: { id: ids.srcId },
      to: [{ id: ids.dstId }],
      properties: ["ADBE Transform Group"],
      timing: false,
      expressions: false
    },
    {
      op: "setProperty",
      layer: { id: ids.dstId },
      path: ["ADBE Transform Group", "ADBE Opacity"],
      value: 50
    }
  ]);
  assert.equal(afterAnim.error?.code, "VALIDATION_FAILED");
  assert.equal(afterAnim.error?.operationIndex, 1);

  // Item 8(a): copyEffects followed by addEffect on destination refuses VALIDATION_FAILED.
  const afterFx = runBatch([
    {
      op: "copyEffects",
      from: { id: ids.srcId },
      to: [{ id: ids.dstId }],
      effects: null,
      keys: true,
      replace: false
    },
    {
      op: "addEffect",
      layer: { id: ids.dstId },
      matchName: "ADBE Gaussian Blur 2",
      effectRef: null,
      name: null,
      params: []
    }
  ]);
  assert.equal(afterFx.error?.code, "VALIDATION_FAILED");
  assert.equal(afterFx.error?.operationIndex, 1);
});

test("ES3 preflight lets placement ops follow unrelated copies and duplicates keep expression state", () => {
  const f = nativeVm();
  f.evaluate(`
    groupDepth = 1;
    var src = makeLayer("shape"); src.name = "Src";
    var dst = makeLayer("shape"); dst.name = "Dst";
    allLayers.push(src, dst);
    var rot = src.property("ADBE Transform Group").property("ADBE Rotate Z");
    rot.expressionEnabled = true; rot.expression = "time * 10";
    groupDepth = 0;
    events = [];
    var srcId = src.id, dstId = dst.id;
  `);
  const ids = f.evaluate<{ srcId: number; dstId: number }>("({ srcId: srcId, dstId: dstId })");
  const rev = f.call("inspectComp", { compId: 12 }).revision!;
  const runBatch = (operations: unknown[]) =>
    f.call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "t_cp2",
        summary: "copy preflight 2",
        compId: 12,
        expectRevision: rev,
        operations
      }
    });
  // An opacity-only copy does not block centerAnchor (it neither reads nor writes Opacity).
  const anchor = runBatch([
    {
      op: "copyAnimation",
      from: { id: ids.srcId },
      to: [{ id: ids.dstId }],
      properties: ["ADBE Transform Group/ADBE Opacity"],
      timing: false,
      expressions: false
    },
    { op: "centerAnchor", layer: { id: ids.dstId }, frame: 0 }
  ]);
  assert.ok(!/copyAnimation/.test(anchor.error?.message ?? ""), JSON.stringify(anchor.error));
  // A duplicate inherits its origin's expression, so removing it on the clone is valid.
  const dup = runBatch([
    { op: "duplicate", layer: { id: ids.srcId }, ref: "copy", name: "Copy" },
    {
      op: "setExpression",
      layer: { ref: "copy" },
      effect: null,
      property: ["ADBE Transform Group", "ADBE Rotate Z"],
      expression: null
    }
  ]);
  assert.ok(!/no expression to remove/.test(dup.error?.message ?? ""), JSON.stringify(dup.error));
});

test("ES3 preflight caps copyEffects onto a same-plan ref without a slot model", () => {
  // Batch review 25: a precompose moveAttributes: false ref of a same-plan comp
  // layer has no effect slot model; 17 copied effects exceed the 16 cap.
  const f = nativeVm();
  f.evaluate(`
    groupDepth = 1;
    var src = makeLayer("shape"); src.name = "Src";
    for (var e = 0; e < 17; e += 1) src.effects.nodes.push(effectNode("ADBE Gaussian Blur 2"));
    allLayers.push(src);
    var source = app.project.items.addComp("Source comp", 320, 180, 1, 2, 30);
    groupDepth = 0;
    events = [];
    var srcId = src.id, sourceId = source.id;
  `);
  const ids = f.evaluate<{ srcId: number; sourceId: number }>(
    "({ srcId: srcId, sourceId: sourceId })"
  );
  const rev = f.call("inspectComp", { compId: 12 }).revision!;
  const result = f.call("applyBatch", {
    batch: {
      schemaVersion: 1,
      taskId: "t_cap",
      summary: "copy cap",
      compId: 12,
      expectRevision: rev,
      operations: [
        {
          op: "placeComp",
          ref: "plate",
          comp: ids.sourceId,
          name: "plate",
          position: [0, 0],
          startFrame: 0,
          above: null
        },
        {
          op: "precompose",
          layers: [{ ref: "plate" }],
          ref: "kept",
          name: "Kept",
          moveAttributes: false
        },
        {
          op: "copyEffects",
          from: { id: ids.srcId },
          to: [{ ref: "kept" }],
          effects: null,
          keys: true,
          replace: false
        }
      ]
    }
  });
  assert.equal(result.status, "error", JSON.stringify(result));
  assert.equal(result.error?.code, "LIMIT_EXCEEDED", JSON.stringify(result.error));
  assert.equal(result.error?.partialChanges, false);
});
