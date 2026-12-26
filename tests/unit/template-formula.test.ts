import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FORMULA_LIMITS,
  FormulaError,
  evaluate,
  formulaNames,
  parseFormula
} from "@motion-mcp/contracts";

const run = (source: string, lookup: Record<string, number> = {}): number =>
  evaluate(parseFormula(source), (name) => lookup[name], source);

test("formula precedence, parentheses and unary minus", () => {
  assert.equal(run("1+2*3"), 7);
  assert.equal(run("(1+2)*3"), 9);
  assert.equal(run("10-4-3"), 3);
  assert.equal(run("2*-3"), -6);
  assert.equal(run("-2*3"), -6);
  assert.equal(run("--5"), 5);
  assert.equal(run("-(2+3)"), -5);
  assert.equal(run("10/4"), 2.5);
  assert.equal(run("1 + 2 * 3 - 4 / 2"), 5);
  assert.equal(run(".5 + 1.5"), 2);
  assert.equal(run("1e2 + 5"), 105);
});

test("every formula function evaluates", () => {
  assert.equal(run("min(3, 1, 2)"), 1);
  assert.equal(run("max(3, 1, 2)"), 3);
  assert.equal(run("min(7)"), 7);
  assert.equal(run("round(2.5)"), 3);
  assert.equal(run("round(-2.5)"), -2);
  assert.equal(run("floor(2.9)"), 2);
  assert.equal(run("ceil(2.1)"), 3);
  assert.equal(run("abs(-4)"), 4);
  assert.equal(run("sqrt(9)"), 3);
  assert.equal(run("mod(7, 3)"), 1);
  assert.equal(run("mod(-1, 3)"), 2);
  assert.ok(Math.abs(run("sin(0)") - 0) < 1e-12);
  assert.ok(Math.abs(run("cos(0)") - 1) < 1e-12);
  assert.equal(run("mod(i, cols)", { i: 5, cols: 3 }), 2);
});

test("names come from the lookup and formulaNames lists them", () => {
  assert.equal(run("x + y*2", { x: 1, y: 3 }), 7);
  assert.deepEqual(formulaNames(parseFormula("min(x, y) + x")), ["x", "y"]);
  assert.deepEqual(formulaNames(parseFormula("1+2")), []);
  assert.throws(() => run("x + 1"), FormulaError);
  assert.throws(() => run("x + 1"), /Unknown name "x" in formula "x \+ 1"/);
});

test("bad syntax refuses with the formula in the message", () => {
  for (const source of [
    "",
    "1+",
    "(1",
    "1 2",
    "foo(",
    "1,2",
    "min()",
    "mod(1)",
    "round(1,2)",
    "unknown(1)",
    "@3",
    "1..2"
  ])
    assert.throws(
      () => parseFormula(source),
      (error: unknown) =>
        error instanceof FormulaError &&
        (source === "" || error.message.includes('"' + source + '"')),
      source
    );
});

test("inherited object names are not functions (review 7b)", () => {
  for (const source of ["constructor(1)", "toString(1)", "hasOwnProperty(1)", "valueOf()"])
    assert.throws(() => parseFormula(source), /Unknown function/, source);
});

test("the character and depth bounds refuse", () => {
  const long = "1+".repeat(FORMULA_LIMITS.characters) + "1";
  assert.throws(() => parseFormula(long), /over the 300 limit/);
  const deep = (n: number): string => "(".repeat(n) + "1" + ")".repeat(n);
  assert.equal(run(deep(FORMULA_LIMITS.depth)), 1);
  assert.throws(() => parseFormula(deep(FORMULA_LIMITS.depth + 1)), /deeper than 32/);
  assert.throws(() => parseFormula("-".repeat(FORMULA_LIMITS.depth + 2) + "1"), /deeper than 32/);
});

test("division by zero and non-finite results refuse with the formula", () => {
  assert.throws(() => run("1/0"), /Division by zero in formula "1\/0"/);
  assert.throws(() => run("mod(1, 0)"), /Division by zero/);
  assert.throws(() => run("1e308*10"), /non-finite result/);
  assert.throws(() => run("sqrt(-1)"), /non-finite result/);
  assert.throws(() => run("x/0", { x: 1 }), /Division by zero in formula "x\/0"/);
});
