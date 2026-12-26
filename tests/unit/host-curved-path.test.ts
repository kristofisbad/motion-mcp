import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

// The host's own functions, cut from host.jsx: the inspection reports a path
// as curved only when a spatial tangent leaves the straight line.
const host = readFileSync("apps/ae-panel/jsx/host.jsx", "utf8");
const start = host.indexOf("  function bendsAway(");
const end = host.indexOf("  function propertySnapshot(");
assert.ok(start > 0 && end > start);

type Key = { value: number[]; incoming: number[]; outgoing: number[] };
function curved(keys: Key[]): boolean {
  const property = {
    numKeys: keys.length,
    keyValue: (index: number) => keys[index - 1]!.value,
    keyInSpatialTangent: (index: number) => keys[index - 1]!.incoming,
    keyOutSpatialTangent: (index: number) => keys[index - 1]!.outgoing
  };
  return runInNewContext(host.slice(start, end) + "\ncurvedPath(property);", {
    property
  }) as boolean;
}
const flat = { incoming: [0, 0], outgoing: [0, 0] };

test("a path without tangents, or with tangents along the line, is straight", () => {
  assert.equal(
    curved([
      { value: [0, 0], ...flat },
      { value: [300, 300], ...flat }
    ]),
    false
  );
  assert.equal(
    curved([
      { value: [0, 0], incoming: [0, 0], outgoing: [50, 50] },
      { value: [300, 300], incoming: [-50, -50], outgoing: [0, 0] }
    ]),
    false
  );
});

test("a tangent off the line bends the path, also between equal points", () => {
  assert.equal(
    curved([
      { value: [0, 0], incoming: [0, 0], outgoing: [50, 0] },
      { value: [300, 300], ...flat }
    ]),
    true
  );
  assert.equal(
    curved([
      { value: [10, 10], incoming: [0, 0], outgoing: [40, 0] },
      { value: [10, 10], ...flat }
    ]),
    true
  );
  // Tangents before the first key and after the last one move nothing.
  assert.equal(
    curved([
      { value: [0, 0], incoming: [0, 90], outgoing: [0, 0] },
      { value: [300, 0], incoming: [0, 0], outgoing: [0, 90] }
    ]),
    false
  );
});
