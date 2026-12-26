import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  BATCH_CONTRACT,
  batchProblem,
  contextProblem,
  masksProblem,
  planOperations,
  planProblem,
  validateHostResult,
  type BatchOperation,
  type HostBatch,
  type HostResult,
  type MaskItemState,
  type MaskSpec,
  type PlanOperation
} from "@motion-mcp/contracts";
import { checkFrames, checkTargets, compilePlan, validatePlan } from "@motion-mcp/core";
import { card, editPlan, maskPlans, planContext } from "../../fixtures/plans";
import { hostSource } from "../../fixtures/host-source";
import { nativeStub } from "../../fixtures/native-stub";

function native() {
  const vm = createContext({});
  runInContext(nativeStub, vm);
  runInContext(hostSource(), vm);
  const evaluate = <T>(source: string): T => runInContext(source, vm) as T;
  function call(method: string, params: unknown = {}): HostResult {
    const json = JSON.stringify({ schemaVersion: 1, requestId: "masks_native", method, params });
    const result: unknown = JSON.parse(
      evaluate<string>("$.global.AEMotionAgent.execute(" + JSON.stringify(json) + ")")
    );
    assert.ok(validateHostResult(result), JSON.stringify(result));
    return result;
  }
  const apply = (operations: unknown[]) =>
    call("applyBatch", {
      batch: {
        schemaVersion: 1,
        taskId: "masks_check",
        summary: "Masks check",
        compId: 12,
        expectRevision: call("inspectComp").revision!,
        operations
      }
    });
  return { evaluate, call, apply };
}

function batchOf(operations: unknown[]): HostBatch {
  return {
    schemaVersion: 1,
    taskId: "mask_batch",
    summary: "Mask batch",
    compId: 12,
    expectRevision: "r1-fixture",
    operations: operations as BatchOperation[]
  };
}

const rectMask: MaskSpec = {
  shape: { rect: { x: 10, y: 20, width: 300, height: 150 } }
};

function makeMaskItem(index: number, overrides: Partial<MaskItemState> = {}): MaskItemState {
  return {
    index,
    name: "Mask " + index,
    mode: "add",
    inverted: false,
    path: { vertices: 4, closed: true, keyed: false, expressionEnabled: false },
    feather: { value: [0, 0], keyed: false, expressionEnabled: false },
    opacity: { value: 100, keyed: false, expressionEnabled: false },
    expansion: { value: 0, keyed: false, expressionEnabled: false },
    ...overrides
  };
}

test("plan compilation normalizes addMask defaults and setMaskKeys optional ease", () => {
  const context = planContext();
  const plan = editPlan(context, [
    card,
    { op: "addMask", layer: { ref: "card" }, ref: "m1", mask: rectMask },
    {
      op: "setMaskKeys",
      layer: { ref: "card" },
      mask: { ref: "m1" },
      property: "opacity",
      keys: [
        { frame: 0, value: 0 },
        { frame: 10, value: 100, ease: "easeOut" }
      ]
    }
  ]);
  assert.equal(planProblem(plan), undefined);
  const ops = planOperations(plan);
  assert.deepEqual(ops[1], {
    op: "addMask",
    layer: { ref: "card" },
    ref: "m1",
    mask: {
      shape: rectMask.shape,
      mode: "add",
      inverted: false,
      feather: [0, 0],
      expansion: 0,
      opacity: 100
    }
  });
  assert.deepEqual(ops[2], {
    op: "setMaskKeys",
    layer: { ref: "card" },
    mask: { ref: "m1" },
    property: "opacity",
    keys: [
      { frame: 0, value: 0, ease: "linear" },
      { frame: 10, value: 100, ease: "easeOut" }
    ]
  });
  const compiled = compilePlan(plan, context);
  assert.equal(compiled.batch.operations.length, 3);
});

test("maskPlans fixtures compile cleanly", () => {
  const context = planContext();
  context.layers = [];
  context.comp.layerCount = 0;
  for (const [name, plan] of Object.entries(maskPlans(context))) {
    const compiled = compilePlan(plan, context);
    assert.ok(compiled.batch.operations.length > 0, name);
  }
});

test("Node and ES3 batch validators agree on mask refusal classes", () => {
  const f = native();
  const cases: [string, unknown[], string][] = [
    [
      "empty shape object",
      [{ op: "addMask", layer: { id: 431 }, ref: null, mask: { shape: {} } }],
      "INVALID_VALUE"
    ],
    [
      "both rect and ellipse in shape",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: {
            shape: {
              rect: { x: 0, y: 0, width: 10, height: 10 },
              ellipse: { x: 0, y: 0, width: 10, height: 10 }
            }
          }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "rect zero width",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { shape: { rect: { x: 0, y: 0, width: 0, height: 10 } } }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "rect negative height",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { shape: { rect: { x: 0, y: 0, width: 10, height: -5 } } }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "rect right edge past geometryCoordinate",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { shape: { rect: { x: 10000, y: 0, width: 7000, height: 100 } } }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "ellipse x past -geometryCoordinate",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { shape: { ellipse: { x: -16001, y: 0, width: 100, height: 100 } } }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "path fewer than 3 vertices",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: {
            shape: {
              path: {
                vertices: [
                  [0, 0],
                  [10, 10]
                ],
                closed: false
              }
            }
          }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "path over 1000 vertices",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: {
            shape: {
              path: {
                vertices: Array.from({ length: 1001 }, (_, i) => [i, 0]),
                closed: true
              }
            }
          }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "path mismatched tangent length",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: {
            shape: {
              path: {
                vertices: [
                  [0, 0],
                  [10, 0],
                  [10, 10]
                ],
                inTangents: [[0, 0]],
                closed: true
              }
            }
          }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "invalid mask mode",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { ...rectMask, mode: "multiply" }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "feather out of range",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { ...rectMask, feather: [1001, 0] }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "negative feather",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { ...rectMask, feather: [-1, 0] }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "expansion out of range",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { ...rectMask, expansion: 16001 }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "opacity out of range",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { ...rectMask, opacity: 101 }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "mask name too long",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { ...rectMask, name: "a".repeat(65) }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "mask name control char",
      [
        {
          op: "addMask",
          layer: { id: 431 },
          ref: null,
          mask: { ...rectMask, name: "bad\nname" }
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "empty setMask patch",
      [{ op: "setMask", layer: { id: 431 }, mask: { index: 1 }, patch: {} }],
      "INVALID_VALUE"
    ],
    [
      "duplicate mask ref",
      [
        { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
        { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask }
      ],
      "VALIDATION_FAILED"
    ],
    [
      "forward mask ref",
      [
        { op: "setMask", layer: { id: 431 }, mask: { ref: "m1" }, patch: { opacity: 50 } },
        { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask }
      ],
      "VALIDATION_FAILED"
    ],
    [
      "cross-layer mask ref",
      [
        {
          op: "createShape",
          ref: "s1",
          name: "s1",
          shape: "rect",
          size: [100, 100],
          fill: [1, 1, 1],
          position: [100, 100]
        },
        { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
        { op: "setMask", layer: { ref: "s1" }, mask: { ref: "m1" }, patch: { opacity: 50 } }
      ],
      "VALIDATION_FAILED"
    ],
    [
      "inspected index on created layer",
      [
        {
          op: "createShape",
          ref: "s1",
          name: "s1",
          shape: "rect",
          size: [100, 100],
          fill: [1, 1, 1],
          position: [100, 100]
        },
        { op: "setMask", layer: { ref: "s1" }, mask: { index: 1 }, patch: { opacity: 50 } }
      ],
      "VALIDATION_FAILED"
    ],
    [
      "setMaskKeys mismatched path vertex counts",
      [
        { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
        {
          op: "setMaskKeys",
          layer: { id: 431 },
          mask: { ref: "m1" },
          property: "path",
          keys: [
            { frame: 0, value: { rect: { x: 0, y: 0, width: 100, height: 100 } }, ease: "linear" },
            {
              frame: 10,
              value: {
                path: {
                  vertices: [
                    [0, 0],
                    [50, 0],
                    [25, 50]
                  ],
                  closed: true
                }
              },
              ease: "linear"
            }
          ]
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "setMaskKeys path keys mismatched closed flag (paths)",
      [
        { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
        {
          op: "setMaskKeys",
          layer: { id: 431 },
          mask: { ref: "m1" },
          property: "path",
          keys: [
            {
              frame: 0,
              value: {
                path: {
                  vertices: [
                    [0, 0],
                    [10, 0],
                    [10, 10],
                    [0, 10]
                  ],
                  closed: true
                }
              },
              ease: "linear"
            },
            {
              frame: 10,
              value: {
                path: {
                  vertices: [
                    [0, 0],
                    [20, 0],
                    [20, 20],
                    [0, 20]
                  ],
                  closed: false
                }
              },
              ease: "linear"
            }
          ]
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "setMaskKeys path keys mismatched closed flag (rect vs open 4-vertex path)",
      [
        { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
        {
          op: "setMaskKeys",
          layer: { id: 431 },
          mask: { ref: "m1" },
          property: "path",
          keys: [
            {
              frame: 0,
              value: { rect: { x: 0, y: 0, width: 10, height: 10 } },
              ease: "linear"
            },
            {
              frame: 10,
              value: {
                path: {
                  vertices: [
                    [0, 0],
                    [20, 0],
                    [20, 20],
                    [0, 20]
                  ],
                  closed: false
                }
              },
              ease: "linear"
            }
          ]
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "setMaskKeys non-ascending frames",
      [
        { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
        {
          op: "setMaskKeys",
          layer: { id: 431 },
          mask: { ref: "m1" },
          property: "opacity",
          keys: [
            { frame: 10, value: 50, ease: "linear" },
            { frame: 10, value: 100, ease: "linear" }
          ]
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "setMaskKeys wrong value type for feather",
      [
        { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
        {
          op: "setMaskKeys",
          layer: { id: 431 },
          mask: { ref: "m1" },
          property: "feather",
          keys: [{ frame: 0, value: 50, ease: "linear" }]
        }
      ],
      "INVALID_VALUE"
    ],
    [
      "more than 32 addMask operations in one batch",
      Array.from({ length: BATCH_CONTRACT.limits.masksAdded + 1 }, () => ({
        op: "addMask",
        layer: { id: 431 },
        ref: null,
        mask: rectMask
      })),
      "LIMIT_EXCEEDED"
    ],
    [
      "key retime conflict with setMaskKeys",
      [
        { op: "offsetKeys", layer: { id: 431 }, frames: 5 },
        {
          op: "setMaskKeys",
          layer: { id: 431 },
          mask: { index: 1 },
          property: "opacity",
          keys: [{ frame: 0, value: 50, ease: "linear" }]
        }
      ],
      "VALIDATION_FAILED"
    ],
    [
      "key retime conflict with removeMask",
      [
        { op: "offsetKeys", layer: { id: 431 }, frames: 5 },
        { op: "removeMask", layer: { id: 431 }, mask: { index: 1 } }
      ],
      "VALIDATION_FAILED"
    ]
  ];
  for (const [label, ops, code] of cases) {
    const nodeIssue = batchProblem(batchOf(ops));
    assert.equal(nodeIssue?.code, code, "Node batchProblem for: " + label);
    const hostResult = f.apply(ops);
    assert.equal(hostResult.status, "error", "ES3 host status for: " + label);
    assert.equal(hostResult.error?.code, code, "ES3 host code for: " + label);
    assert.equal(f.evaluate("events.length"), 0, "no native writes for: " + label);
  }
});

test("inspection masksProblem validates camera/light, complete, bounds and per-item fields", () => {
  assert.equal(masksProblem("camera", null), false);
  assert.equal(masksProblem("light", null), false);
  assert.equal(masksProblem("camera", { complete: true, items: [] }), true);
  assert.equal(masksProblem("shape", null), true);
  assert.equal(masksProblem("shape", { complete: true, items: [] }), false);
  assert.equal(masksProblem("shape", { complete: false, items: [] }), false);
  assert.equal(masksProblem("shape", { complete: false, items: [makeMaskItem(1)] }), true);
  assert.equal(masksProblem("shape", { complete: true, items: [makeMaskItem(1)] }), false);
  assert.equal(masksProblem("shape", { complete: true, items: [makeMaskItem(2)] }), true);
  assert.equal(
    masksProblem("shape", {
      complete: true,
      items: [
        makeMaskItem(1, {
          path: { vertices: 4, closed: true, keyed: true, keys: 2, expressionEnabled: false }
        })
      ]
    }),
    false
  );
  // Keyed mismatch (keys: 0 while keyed: true)
  assert.equal(
    masksProblem("shape", {
      complete: true,
      items: [
        makeMaskItem(1, {
          path: { vertices: 4, closed: true, keyed: true, keys: 0, expressionEnabled: false }
        })
      ]
    }),
    true
  );
  // Bad mode
  assert.equal(
    masksProblem("shape", {
      complete: true,
      items: [makeMaskItem(1, { mode: "multiply" as unknown as "add" })]
    }),
    true
  );
  // Full PlanContext validation rejects missing maskItems
  const ctx = planContext();
  delete (ctx.layers[0] as unknown as Record<string, unknown>).maskItems;
  assert.equal(contextProblem(ctx)?.code, "PROTOCOL_MISMATCH");
});

test("semantic validator enforces camera, incomplete, keyed, expression and index-stability rules", () => {
  // Camera layer
  const camCtx = planContext();
  camCtx.layers[0]!.type = "camera";
  camCtx.layers[0]!.oneNode = false;
  camCtx.layers[0]!.effects = null;
  camCtx.layers[0]!.maskItems = null;
  camCtx.layers[0]!.textAnimators = null;
  assert.equal(
    validatePlan(editPlan(camCtx, [{ op: "addMask", layer: { id: 431 }, mask: rectMask }]), camCtx)
      ?.code,
    "UNSUPPORTED"
  );

  // Incomplete (>32 masks)
  const incCtx = planContext();
  incCtx.layers[0]!.maskItems = { complete: false, items: [] };
  assert.equal(
    validatePlan(editPlan(incCtx, [{ op: "addMask", layer: { id: 431 }, mask: rectMask }]), incCtx)
      ?.code,
    "LIMIT_EXCEEDED"
  );

  // Keyed path refuses static shape patch, allows static opacity patch, allows setMaskKeys
  const keyedCtx = planContext();
  keyedCtx.layers[0]!.maskItems = {
    complete: true,
    items: [
      makeMaskItem(1, {
        path: { vertices: 4, closed: true, keyed: true, keys: 2, expressionEnabled: false }
      }),
      makeMaskItem(2, {
        expansion: { value: 0, keyed: false, expressionEnabled: true }
      })
    ]
  };
  const staticOverKeyed = validatePlan(
    editPlan(keyedCtx, [
      { op: "setMask", layer: { id: 431 }, mask: { index: 1 }, patch: { shape: rectMask.shape } }
    ]),
    keyedCtx
  );
  assert.equal(staticOverKeyed?.code, "INVALID_VALUE");
  assert.match(staticOverKeyed?.message ?? "", /Remove keys before setting a static value/);

  assert.equal(
    validatePlan(
      editPlan(keyedCtx, [
        { op: "setMask", layer: { id: 431 }, mask: { index: 1 }, patch: { opacity: 60 } }
      ]),
      keyedCtx
    ),
    undefined
  );

  // Expression-driven refuses setMask and setMaskKeys
  assert.equal(
    validatePlan(
      editPlan(keyedCtx, [
        { op: "setMask", layer: { id: 431 }, mask: { index: 2 }, patch: { expansion: 5 } }
      ]),
      keyedCtx
    )?.code,
    "UNSUPPORTED"
  );
  assert.equal(
    validatePlan(
      editPlan(keyedCtx, [
        {
          op: "setMaskKeys",
          layer: { id: 431 },
          mask: { index: 2 },
          property: "expansion",
          keys: [{ frame: 0, value: 5 }]
        }
      ]),
      keyedCtx
    )?.code,
    "UNSUPPORTED"
  );

  // setMaskKeys marks simulated property keyed, so later static setMask in same plan refuses
  assert.equal(
    validatePlan(
      editPlan(keyedCtx, [
        {
          op: "setMaskKeys",
          layer: { id: 431 },
          mask: { index: 1 },
          property: "opacity",
          keys: [{ frame: 0, value: 10 }]
        },
        { op: "setMask", layer: { id: 431 }, mask: { index: 1 }, patch: { opacity: 50 } }
      ]),
      keyedCtx
    )?.code,
    "INVALID_VALUE"
  );

  // Frame outside comp duration (2s * 30fps = 60 frames -> frame 60 out of range)
  assert.equal(
    validatePlan(
      editPlan(keyedCtx, [
        {
          op: "setMaskKeys",
          layer: { id: 431 },
          mask: { index: 1 },
          property: "opacity",
          keys: [{ frame: 60, value: 50 }]
        }
      ]),
      keyedCtx
    )?.code,
    "INVALID_VALUE"
  );

  // removeMask index 1 keeps index 2 addressable, refuses index 1 afterward
  assert.equal(
    validatePlan(
      editPlan(keyedCtx, [
        { op: "removeMask", layer: { id: 431 }, mask: { index: 1 } },
        { op: "setMask", layer: { id: 431 }, mask: { index: 2 }, patch: { mode: "subtract" } }
      ]),
      keyedCtx
    ),
    undefined
  );
  assert.equal(
    validatePlan(
      editPlan(keyedCtx, [
        { op: "removeMask", layer: { id: 431 }, mask: { index: 1 } },
        { op: "setMask", layer: { id: 431 }, mask: { index: 1 }, patch: { opacity: 50 } }
      ]),
      keyedCtx
    )?.code,
    "PROPERTY_NOT_FOUND"
  );
});

test("checks.ts includes mask targets and setMaskKeys frames", () => {
  const ops: BatchOperation[] = [
    { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
    {
      op: "setMaskKeys",
      layer: { id: 431 },
      mask: { ref: "m1" },
      property: "opacity",
      keys: [
        { frame: 5, value: 0, ease: "linear" },
        { frame: 25, value: 100, ease: "easeIn" }
      ]
    }
  ];
  assert.deepEqual(checkTargets(ops, {}), [431]);
  assert.deepEqual(checkFrames(ops, 60, 0), [5, 25]);
});

test("ES3 host adds, patches, keys, removes, inspects and protects masks in one undo group", () => {
  const f = native();
  const context = planContext();
  const planOps: PlanOperation[] = [
    card,
    {
      op: "addMask",
      layer: { ref: "card" },
      ref: "m1",
      mask: {
        shape: { ellipse: { x: 100, y: 50, width: 200, height: 100 } },
        mode: "subtract",
        inverted: true,
        feather: [10, 5],
        expansion: -2,
        opacity: 75,
        name: "Ellipse Cut"
      }
    },
    {
      op: "addMask",
      layer: { ref: "card" },
      ref: "m2",
      mask: {
        shape: {
          path: {
            vertices: [
              [0, 0],
              [100, 0],
              [50, 100]
            ],
            closed: false
          }
        },
        mode: "difference"
      }
    },
    {
      op: "setMask",
      layer: { ref: "card" },
      mask: { ref: "m1" },
      patch: { mode: "darken", opacity: 90 }
    },
    {
      op: "setMaskKeys",
      layer: { ref: "card" },
      mask: { ref: "m1" },
      property: "path",
      keys: [
        { frame: 0, value: { rect: { x: 0, y: 0, width: 100, height: 100 } }, ease: "easeOut" },
        { frame: 15, value: { ellipse: { x: 0, y: 0, width: 200, height: 100 } }, ease: "easeIn" }
      ]
    },
    { op: "removeMask", layer: { ref: "card" }, mask: { ref: "m2" } }
  ];
  const batch = compilePlan(editPlan(context, planOps), context).batch;
  const applied = f.apply(batch.operations);
  assert.equal(applied.status, "ok", applied.error?.message);
  assert.equal(f.evaluate("events.filter(function(e){return e==='begin'}).length"), 1);
  assert.equal(f.evaluate("events.filter(function(e){return e==='end'}).length"), 1);

  const cardId = (applied.data as { createdRefs: Record<string, number> }).createdRefs.card!;
  const inspected = f.call("inspectLayers", { compId: 12, layerIds: [cardId] });
  assert.equal(inspected.status, "ok");
  const layers = (
    inspected.data as unknown as {
      layers: { maskItems: { complete: boolean; items: MaskItemState[] } }[];
    }
  ).layers;
  assert.equal(layers[0]!.maskItems.complete, true);
  assert.equal(layers[0]!.maskItems.items.length, 1);
  const item = layers[0]!.maskItems.items[0]!;
  assert.equal(item.name, "Ellipse Cut");
  assert.equal(item.mode, "darken");
  assert.equal(item.inverted, true);
  assert.deepEqual(item.feather.value, [10, 5]);
  assert.equal(item.opacity.value, 90);
  assert.equal(item.expansion.value, -2);
  assert.equal(item.path.keyed, true);
  assert.equal(item.path.keys, 2);

  // Verify ellipse tangent math (0.5523) on key 2
  const k2 = JSON.parse(
    f.evaluate<string>(
      `JSON.stringify(comp.layer(1).masks.nodes[0].props["ADBE Mask Shape"].keys[1].value)`
    )
  ) as { vertices: number[][]; inTangents: number[][]; outTangents: number[][] };
  assert.deepEqual(k2.vertices, [
    [100, 0],
    [200, 50],
    [100, 100],
    [0, 50]
  ]);
  assert.ok(Math.abs(k2.outTangents[0]![0]! - 55.23) < 0.001);
  assert.ok(Math.abs(k2.inTangents[1]![1]! - -27.615) < 0.001);

  // Static write over keyed path refuses before mutation
  const beforeEvents = f.evaluate<number>("events.length");
  const refused = f.apply([
    { op: "setMask", layer: { id: cardId }, mask: { index: 1 }, patch: { shape: rectMask.shape } }
  ]);
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "INVALID_VALUE");
  assert.equal(f.evaluate<number>("events.length"), beforeEvents);

  // Locked mask refuses before mutation
  f.evaluate("comp.layer(1).masks.nodes[0].locked = true");
  const lockedRefusal = f.apply([
    { op: "setMask", layer: { id: cardId }, mask: { index: 1 }, patch: { opacity: 10 } }
  ]);
  assert.equal(lockedRefusal.status, "error");
  assert.equal(lockedRefusal.error?.code, "LAYER_LOCKED");
  assert.equal(f.evaluate<number>("events.length"), beforeEvents);

  // Camera layer inspects maskItems: null and refuses addMask UNSUPPORTED
  f.evaluate(
    "Object.setPrototypeOf(user, CameraLayer.prototype); user.property = function(){ return null; };"
  );
  const camInspect = f.call("inspectLayers", { compId: 12, layerIds: [431] });
  assert.equal(
    (camInspect.data as { layers: { maskItems: unknown }[] }).layers[0]!.maskItems,
    null
  );
  const camRefusal = f.apply([{ op: "addMask", layer: { id: 431 }, ref: null, mask: rectMask }]);
  assert.equal(camRefusal.status, "error");
  assert.equal(camRefusal.error?.code, "UNSUPPORTED");
});

test("ES3 host reports maskItems complete:false beyond 32 masks and refuses edits", () => {
  const f = native();
  f.evaluate("for (var k = 0; k < 33; k++) user.masks.nodes.push(maskNode(k + 1));");
  const inspected = f.call("inspectLayers", { compId: 12, layerIds: [431] });
  const maskItems = (
    inspected.data as { layers: { maskItems: { complete: boolean; items: unknown[] } }[] }
  ).layers[0]!.maskItems;
  assert.deepEqual(maskItems, { complete: false, items: [] });
  const refused = f.apply([{ op: "removeMask", layer: { id: 431 }, mask: { index: 1 } }]);
  assert.equal(refused.status, "error");
  assert.equal(refused.error?.code, "LIMIT_EXCEEDED");
});

test("validator and ES3 host refuse addMask when layer total would exceed 32, counting earlier removals", () => {
  const limit = BATCH_CONTRACT.limits.inspectMasks;
  const makeItems = (n: number) => Array.from({ length: n }, (_, i) => makeMaskItem(i + 1));

  // Validator: 31 existing + 1 add = 32 ok; 31 + 2 refuses LIMIT_EXCEEDED at op 1
  const ctx31 = planContext();
  ctx31.layers[0]!.maskItems = { complete: true, items: makeItems(limit - 1) };
  assert.equal(
    validatePlan(editPlan(ctx31, [{ op: "addMask", layer: { id: 431 }, mask: rectMask }]), ctx31),
    undefined
  );
  const over31 = validatePlan(
    editPlan(ctx31, [
      { op: "addMask", layer: { id: 431 }, mask: rectMask },
      { op: "addMask", layer: { id: 431 }, mask: rectMask }
    ]),
    ctx31
  );
  assert.equal(over31?.code, "LIMIT_EXCEEDED");
  assert.equal(over31?.operationIndex, 1);

  // Validator: 32 existing -> add refuses; remove then add succeeds; add then remove refuses
  const ctx32 = planContext();
  ctx32.layers[0]!.maskItems = { complete: true, items: makeItems(limit) };
  assert.equal(
    validatePlan(editPlan(ctx32, [{ op: "addMask", layer: { id: 431 }, mask: rectMask }]), ctx32)
      ?.code,
    "LIMIT_EXCEEDED"
  );
  assert.equal(
    validatePlan(
      editPlan(ctx32, [
        { op: "removeMask", layer: { id: 431 }, mask: { index: 1 } },
        { op: "addMask", layer: { id: 431 }, mask: rectMask }
      ]),
      ctx32
    ),
    undefined
  );
  const addBeforeRemove = validatePlan(
    editPlan(ctx32, [
      { op: "addMask", layer: { id: 431 }, mask: rectMask },
      { op: "removeMask", layer: { id: 431 }, mask: { index: 1 } }
    ]),
    ctx32
  );
  assert.equal(addBeforeRemove?.code, "LIMIT_EXCEEDED");
  assert.equal(addBeforeRemove?.operationIndex, 0);

  // Validator: duplicate of a 32-mask layer also refuses addMask
  assert.equal(
    validatePlan(
      editPlan(ctx32, [
        { op: "duplicate", layer: { id: 431 }, ref: "dup" },
        { op: "addMask", layer: { ref: "dup" }, mask: rectMask }
      ]),
      ctx32
    )?.code,
    "LIMIT_EXCEEDED"
  );

  // ES3 host preflight: 31 + 2 refuses with 0 writes; 32 + 1 refuses; 32 - 1 + 1 succeeds
  const f = native();
  f.evaluate(`for (var k = 0; k < ${limit - 1}; k++) user.masks.nodes.push(maskNode(k + 1));`);
  const hostOver31 = f.apply([
    { op: "addMask", layer: { id: 431 }, ref: null, mask: rectMask },
    { op: "addMask", layer: { id: 431 }, ref: null, mask: rectMask }
  ]);
  assert.equal(hostOver31.status, "error");
  assert.equal(hostOver31.error?.code, "LIMIT_EXCEEDED");
  assert.equal(f.evaluate<number>("events.length"), 0);

  // Add one more to reach 32, then verify 32 + 1 refuses, dup + 1 refuses, and remove + add succeeds
  const reach32 = f.apply([{ op: "addMask", layer: { id: 431 }, ref: null, mask: rectMask }]);
  assert.equal(reach32.status, "ok", reach32.error?.message);
  assert.equal(f.evaluate<number>("user.masks.nodes.length"), limit);

  const beforeEvents = f.evaluate<number>("events.length");
  const hostOver32 = f.apply([{ op: "addMask", layer: { id: 431 }, ref: null, mask: rectMask }]);
  assert.equal(hostOver32.status, "error");
  assert.equal(hostOver32.error?.code, "LIMIT_EXCEEDED");
  assert.equal(f.evaluate<number>("events.length"), beforeEvents);

  const dupOver32 = f.apply([
    { op: "duplicate", layer: { id: 431 }, ref: "dup", name: "Dup" },
    { op: "addMask", layer: { ref: "dup" }, ref: null, mask: rectMask }
  ]);
  assert.equal(dupOver32.status, "error");
  assert.equal(dupOver32.error?.code, "LIMIT_EXCEEDED");
  assert.equal(f.evaluate<number>("events.length"), beforeEvents);

  const swapAt32 = f.apply([
    { op: "removeMask", layer: { id: 431 }, mask: { index: 1 } },
    { op: "addMask", layer: { id: 431 }, ref: null, mask: { ...rectMask, name: "Replacement" } }
  ]);
  assert.equal(swapAt32.status, "ok", swapAt32.error?.message);
  assert.equal(f.evaluate<number>("user.masks.nodes.length"), limit);
});

test("setMaskKeys path keys enforce matching closed flag across plan, validator, batch and host", () => {
  const ctx = planContext();
  const quad = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100]
  ] as [number, number][];
  const mixedPaths = editPlan(ctx, [
    { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
    {
      op: "setMaskKeys",
      layer: { id: 431 },
      mask: { ref: "m1" },
      property: "path",
      keys: [
        { frame: 0, value: { path: { vertices: quad, closed: true } } },
        { frame: 10, value: { path: { vertices: quad, closed: false } } }
      ]
    }
  ]);
  assert.equal(planProblem(mixedPaths)?.code, "INVALID_VALUE");
  assert.equal(validatePlan(mixedPaths, ctx)?.code, "INVALID_VALUE");

  const rectAndOpen = editPlan(ctx, [
    { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
    {
      op: "setMaskKeys",
      layer: { id: 431 },
      mask: { ref: "m1" },
      property: "path",
      keys: [
        { frame: 0, value: { rect: { x: 0, y: 0, width: 100, height: 100 } } },
        { frame: 10, value: { path: { vertices: quad, closed: false } } }
      ]
    }
  ]);
  assert.equal(planProblem(rectAndOpen)?.code, "INVALID_VALUE");
  assert.equal(validatePlan(rectAndOpen, ctx)?.code, "INVALID_VALUE");

  // Matching closed:true (rect + closed 4-vertex path) and matching closed:false both pass
  const rectAndClosed = editPlan(ctx, [
    { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
    {
      op: "setMaskKeys",
      layer: { id: 431 },
      mask: { ref: "m1" },
      property: "path",
      keys: [
        { frame: 0, value: { rect: { x: 0, y: 0, width: 100, height: 100 } } },
        { frame: 10, value: { path: { vertices: quad, closed: true } } }
      ]
    }
  ]);
  assert.equal(validatePlan(rectAndClosed, ctx), undefined);

  const bothOpen = editPlan(ctx, [
    { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
    {
      op: "setMaskKeys",
      layer: { id: 431 },
      mask: { ref: "m1" },
      property: "path",
      keys: [
        { frame: 0, value: { path: { vertices: quad, closed: false } } },
        { frame: 10, value: { path: { vertices: quad, closed: false } } }
      ]
    }
  ]);
  assert.equal(validatePlan(bothOpen, ctx), undefined);
});

test("a setMaskKeys path key refusal names the mask shape forms it wants", () => {
  const ctx = planContext();
  const bad = editPlan(ctx, [
    { op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask },
    {
      op: "setMaskKeys",
      layer: { id: 431 },
      mask: { ref: "m1" },
      property: "path",
      keys: [{ frame: 0, value: 42 }]
    }
  ]);
  const problem = planProblem(bad);
  assert.equal(problem?.code, "INVALID_VALUE", JSON.stringify(problem));
  assert.match(problem?.message ?? "", /keys\[0\]/);
  assert.match(problem?.message ?? "", /\{rect: \{x, y, width, height\}\}/);
  assert.match(problem?.message ?? "", /\{ellipse: \{x, y, width, height\}\}/);
  assert.match(problem?.message ?? "", /\{path: \{vertices/);
});

test("ES3 host addMask binds via returned propertyIndex and fails HOST_EXCEPTION on mismatch", () => {
  const f = native();
  f.evaluate("user.masks.nodes.push(maskNode(1));");
  f.evaluate(`
    var origAdd = user.masks.addProperty;
    user.masks.addProperty = function (name) {
      var atom = origAdd.call(user.masks, name);
      atom.propertyIndex = 1;
      return atom;
    };
  `);
  const wrongIndex = f.apply([
    { op: "addMask", layer: { id: 431 }, ref: "m1", mask: { ...rectMask, name: "BadBind" } }
  ]);
  assert.equal(wrongIndex.status, "partial");
  assert.equal(wrongIndex.error?.code, "HOST_EXCEPTION");
  assert.equal(
    f.evaluate("events.filter(function(e){return e==='begin'}).length"),
    f.evaluate("events.filter(function(e){return e==='end'}).length")
  );

  const f2 = native();
  f2.evaluate(`
    var origAdd = user.masks.addProperty;
    user.masks.addProperty = function (name) {
      var atom = origAdd.call(user.masks, name);
      delete atom.propertyIndex;
      return atom;
    };
  `);
  const missingIndex = f2.apply([{ op: "addMask", layer: { id: 431 }, ref: "m1", mask: rectMask }]);
  assert.equal(missingIndex.status, "partial");
  assert.equal(missingIndex.error?.code, "HOST_EXCEPTION");
  assert.equal(
    f2.evaluate("events.filter(function(e){return e==='begin'}).length"),
    f2.evaluate("events.filter(function(e){return e==='end'}).length")
  );
});
