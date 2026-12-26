import assert from "node:assert/strict";
import { test } from "node:test";
import { templateProblem, classifyLets, type TemplateFile } from "@motion-mcp/contracts";
import { loadTemplates } from "@motion-mcp/core";
import { BUNDLED_TEMPLATE_SOURCES } from "../../templates/index";

function valid(): Record<string, unknown> {
  return {
    template: 1,
    id: "test-template",
    version: 1,
    name: "Test",
    category: "entrance",
    summary: "A test template",
    description: "A valid test template.",
    targets: { type: "any", min: 1, max: 4 },
    anchor: "in",
    params: [
      { name: "amount", type: "number", description: "How much.", default: 2, min: 0, max: 10 },
      { name: "delay", type: "frames", description: "Wait.", default: 0.5, min: 0, max: 2 },
      { name: "on", type: "boolean", description: "Switch.", default: true },
      {
        name: "dir",
        type: "choice",
        description: "Direction.",
        default: "left",
        options: { left: { dx: -1, dy: 0 }, right: { dx: 1, dy: 0 } }
      },
      { name: "tint", type: "color", description: "Colour.", default: "#FF0000" },
      { name: "label", type: "text", description: "Label.", default: "hi" }
    ],
    let: [
      ["span", "amount * 2"],
      ["offset", "x + span"]
    ],
    steps: [
      {
        repeat: "targets",
        when: "on",
        do: [
          {
            op: "setKeyframes",
            layer: "target",
            property: "opacity",
            keys: [
              { frame: "=t + i*delay", value: 0, ease: "linear" },
              { frame: "=t + i*delay + span", value: "=o", ease: "linear" }
            ]
          },
          {
            op: "setProperty",
            layer: "target",
            property: "position",
            value: ["=x + dx", "=y + dy"]
          }
        ]
      },
      { do: [{ op: "createNull", ref: "n{{uid}}", name: "N {{uid}}", position: ["=W/2", "=H/2"] }] }
    ],
    status: "draft"
  };
}

test("a full valid template passes and classifies its lets", () => {
  const template = valid();
  assert.equal(templateProblem(template), undefined);
  assert.deepEqual(classifyLets(template as unknown as TemplateFile), ["global", "target"]);
});

test("every option of one choice param may give the same number names (review 7a)", () => {
  const template = valid();
  // valid() already carries left/right options that both give dx and dy.
  assert.equal(templateProblem(template), undefined);
  const params = template.params as Record<string, unknown>[];
  const choice = params[3]!;
  (choice.options as Record<string, unknown>).up = { dx: 0, dy: -1 };
  assert.equal(templateProblem(template), undefined);
});

test("every bundled template passes templateProblem and its id equals the file name", () => {
  for (const source of BUNDLED_TEMPLATE_SOURCES) {
    assert.equal(templateProblem(source.value), undefined, source.file);
    assert.equal(
      (source.value as { id: string }).id,
      source.file.replace(/\.json$/, ""),
      source.file
    );
  }
});

test("loadTemplates validates, keeps drafts out unless asked and injects sources", () => {
  assert.deepEqual(loadTemplates(), []);
  const drafts = loadTemplates({ includeDrafts: true });
  assert.deepEqual(drafts.map((template) => template.id).sort(), [
    "circle",
    "column",
    "fade-out",
    "float-rig",
    "grid",
    "logo-reveal",
    "lower-third",
    "pop-in",
    "row",
    "scale-in",
    "scale-out",
    "slide-in",
    "slide-out",
    "spin-loop",
    "stack",
    "stagger-in",
    "typewriter"
  ]);
  const injected = loadTemplates({
    sources: [
      { file: "good.json", value: { ...valid(), status: "approved", approvedAt: "2026-12-30" } },
      { file: "bad.json", value: { ...valid(), id: "BAD ID" } },
      { file: "draft.json", value: valid() }
    ]
  });
  assert.deepEqual(
    injected.map((template) => template.id),
    ["test-template"]
  );
  assert.equal(
    loadTemplates({ sources: [{ file: "d.json", value: valid() }], includeDrafts: true }).length,
    1
  );
});

const cases: [string, (template: Record<string, unknown>) => void, RegExp][] = [
  ["non-JSON data", (t) => (t.extra = undefined), /./],
  ["a wrong format version", (t) => (t.template = 2), /format version/],
  ["a bad id", (t) => (t.id = "Bad_ID"), /id matches/],
  ["a bad version", (t) => (t.version = 0), /version is an integer/],
  ["a long name", (t) => (t.name = "x".repeat(41)), /name is 1-40/],
  ["a missing summary", (t) => delete t.summary, /fields are|summary/],
  ["a long summary", (t) => (t.summary = "x".repeat(61)), /summary is 1-60/],
  ["a two-line summary", (t) => (t.summary = "one\ntwo"), /summary is 1-60/],
  ["an unknown category", (t) => (t.category = "wipes"), /category is/],
  ["a long description", (t) => (t.description = "x".repeat(301)), /description is 1-300/],
  ["targets min over max", (t) => ((t.targets as Record<string, unknown>).min = 5), /min <= max/],
  ["an unknown anchor", (t) => (t.anchor = "middle"), /anchor is/],
  ["approvedAt on a draft", (t) => (t.approvedAt = "2026-12-30"), /approvedAt exists only/],
  [
    "an approved template without approvedAt",
    (t) => (t.status = "approved"),
    /approvedAt as an ISO date/
  ],
  [
    "too many params",
    (t) =>
      (t.params = Array.from({ length: 17 }, (_, i) => ({
        name: "p" + i,
        type: "number",
        description: "d"
      }))),
    /at most 16/
  ],
  [
    "a param reusing a built-in name",
    (t) => ((t.params as Record<string, unknown>[])[0]!.name = "x"),
    /reuses a built-in name/
  ],
  [
    "duplicate param names",
    (t) => ((t.params as Record<string, unknown>[])[1]!.name = "amount"),
    /already used/
  ],
  [
    "a number param with a string default",
    (t) => ((t.params as Record<string, unknown>[])[0]!.default = "2"),
    /default is a number/
  ],
  [
    "min over max",
    (t) => {
      const p = (t.params as Record<string, unknown>[])[0]!;
      p.min = 5;
      p.max = 1;
    },
    /min is over max/
  ],
  [
    "a number param without a default (review 7c)",
    (t) => delete (t.params as Record<string, unknown>[])[0]!.default,
    /fields are/
  ],
  [
    "a choice param without a default (review 7c)",
    (t) => delete (t.params as Record<string, unknown>[])[3]!.default,
    /fields are/
  ],
  [
    "a number default below its min (review 7c)",
    (t) => {
      const p = (t.params as Record<string, unknown>[])[0]!;
      p.default = -1;
    },
    /default is below its minimum 0/
  ],
  [
    "a number default above its max (review 7c)",
    (t) => {
      const p = (t.params as Record<string, unknown>[])[0]!;
      p.default = 11;
    },
    /default is above its maximum 10/
  ],
  [
    "a frames default above its max in seconds (review 7c)",
    (t) => {
      const p = (t.params as Record<string, unknown>[])[1]!;
      p.default = 3;
    },
    /default is above its maximum 2/
  ],
  [
    "a frames param with a negative default",
    (t) => ((t.params as Record<string, unknown>[])[1]!.default = -1),
    /seconds, 0 or more/
  ],
  [
    "a boolean param with min",
    (t) => ((t.params as Record<string, unknown>[])[2]!.min = 0),
    /fields are/
  ],
  [
    "choice options with different names",
    (t) => {
      const p = (t.params as Record<string, unknown>[])[3]!;
      (p.options as Record<string, unknown>).right = { dx: 1 };
    },
    /same named numbers/
  ],
  [
    "a choice default outside its options",
    (t) => ((t.params as Record<string, unknown>[])[3]!.default = "up"),
    /one of its option names/
  ],
  [
    "a bad color default",
    (t) => ((t.params as Record<string, unknown>[])[4]!.default = "red"),
    /#RRGGBB/
  ],
  [
    "an over-long text default",
    (t) => ((t.params as Record<string, unknown>[])[5]!.default = "x".repeat(201)),
    /at most 200|1-200/
  ],
  [
    "too many lets",
    (t) => (t.let = Array.from({ length: 25 }, (_, i) => ["l" + i, "1"])),
    /at most 24/
  ],
  ["a let reusing a param name", (t) => (t.let = [["amount", "1"]]), /already used/],
  ["a let with a broken formula", (t) => (t.let = [["a", "1+"]]), /formula/],
  ["a let with an unknown name", (t) => (t.let = [["a", "nope + 1"]]), /unknown name "nope"/],
  [
    "a let that references a later let (review 8a)",
    (t) =>
      (t.let = [
        ["a", "b + 1"],
        ["b", "2"]
      ]),
    /unknown name "b"/
  ],
  [
    "too many steps",
    (t) => (t.steps = Array.from({ length: 17 }, () => ({ do: [] }))),
    /at most 16/
  ],
  [
    "a step with an unknown field",
    (t) => ((t.steps as Record<string, unknown>[])[0]!.extra = 1),
    /repeat\?, when\?, do/
  ],
  [
    "a repeat formula using a target name",
    (t) => ((t.steps as Record<string, unknown>[])[0]!.repeat = "x + 1"),
    /unknown name "x"/
  ],
  [
    "a when formula with an unknown name",
    (t) => ((t.steps as Record<string, unknown>[])[0]!.when = "nope"),
    /unknown name "nope"/
  ],
  [
    "a non-whitelisted operation",
    (t) => ((t.steps as Record<string, unknown>[])[0]!.do = [{ op: "delete", layer: "target" }]),
    /not available in templates/
  ],
  [
    "another template inside a template",
    (t) =>
      ((t.steps as Record<string, unknown>[])[0]!.do = [
        { op: "applyTemplate", template: "fade-in", layers: [] }
      ]),
    /not available in templates/
  ],
  [
    "setKeyframes replace",
    (t) =>
      ((t.steps as Record<string, unknown>[])[0]!.do = [
        { op: "setKeyframes", layer: "target", property: "opacity", replace: true, keys: [] }
      ]),
    /never replace existing keys/
  ],
  [
    "a broken operation formula",
    (t) =>
      ((t.steps as Record<string, unknown>[])[0]!.do = [
        { op: "setProperty", layer: "target", property: "opacity", value: "=1+" }
      ]),
    /formula/
  ],
  [
    "an inherited function name in a formula (review 7b)",
    (t) =>
      ((t.steps as Record<string, unknown>[])[0]!.do = [
        { op: "setProperty", layer: "target", property: "opacity", value: "=constructor(1)" }
      ]),
    /Unknown function "constructor"/
  ],
  [
    "an unknown name in an operation formula",
    (t) =>
      ((t.steps as Record<string, unknown>[])[0]!.do = [
        { op: "setProperty", layer: "target", property: "opacity", value: "=nope" }
      ]),
    /unknown name "nope"/
  ],
  [
    "a per-target name in a once-step",
    (t) =>
      ((t.steps as Record<string, unknown>[])[1]!.do = [
        { op: "setProperty", layer: { id: 1 }, property: "opacity", value: "=o" }
      ]),
    /unknown name "o"/
  ],
  [
    "a per-target let in a once-step",
    (t) =>
      ((t.steps as Record<string, unknown>[])[1]!.do = [
        { op: "setProperty", layer: { id: 1 }, property: "opacity", value: "=offset" }
      ]),
    /unknown name "offset"/
  ],
  [
    "i in a once-step",
    (t) =>
      ((t.steps as Record<string, unknown>[])[1]!.do = [
        { op: "setProperty", layer: { id: 1 }, property: "opacity", value: "=i" }
      ]),
    /unknown name "i"/
  ],
  [
    "target outside a targets repeat",
    (t) =>
      ((t.steps as Record<string, unknown>[])[1]!.do = [
        { op: "setProperty", layer: "target", property: "opacity", value: 1 }
      ]),
    /only inside a repeat/
  ],
  [
    "a text param inside expression text",
    (t) =>
      ((t.steps as Record<string, unknown>[])[0]!.do = [
        { op: "setExpression", layer: "target", property: "opacity", expression: "{{label}}" }
      ]),
    /text param/
  ],
  [
    "an unknown substitution name",
    (t) =>
      ((t.steps as Record<string, unknown>[])[0]!.do = [
        { op: "createNull", ref: "n", position: [0, 0], name: "{{nope}}" }
      ]),
    /unknown name "nope"/
  ],
  [
    "a color param inside a formula",
    (t) =>
      ((t.steps as Record<string, unknown>[])[0]!.do = [
        { op: "setProperty", layer: "target", property: "opacity", value: "=tint" }
      ]),
    /unknown name "tint"/
  ]
];

for (const [name, mutate, expected] of cases)
  test("templateProblem refuses " + name, () => {
    const template = valid();
    mutate(template);
    const problem = templateProblem(template);
    assert.ok(problem, name);
    assert.match(problem, expected, name);
  });

test("templateProblem refuses non-plain JSON and oversized files", () => {
  assert.match(templateProblem({ ...valid(), fn: () => 1 })!, /plain JSON/);
  const big = valid();
  big.description = "x".repeat(300);
  (big.steps as Record<string, unknown>[])[0]!.do = Array.from({ length: 101 }, () => ({
    op: "setProperty",
    layer: { id: 1 },
    property: "opacity",
    value: 1
  }));
  assert.match(templateProblem(big)!, /over 100 operations/);
});

test("anchor none makes t a global name and keeps target names out of once-steps", () => {
  const template = valid();
  template.anchor = "none";
  (template.steps as Record<string, unknown>[])[1]!.do = [
    { op: "setProperty", layer: { id: 1 }, property: "opacity", value: "=t" }
  ];
  assert.equal(templateProblem(template), undefined);
  (template.steps as Record<string, unknown>[])[1]!.do = [
    { op: "setProperty", layer: { id: 1 }, property: "opacity", value: "=in" }
  ];
  assert.match(templateProblem(template)!, /unknown name "in"/);
});
