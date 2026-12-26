import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";
const lint = readFileSync("scripts/lint.mjs", "utf8")
  .replace(/^import .*;\n/gm, "")
  .replace("import.meta.dirname", '"/fixture/scripts"');
async function check(text: string): Promise<void> {
  await runInContext(
    "(async function () {" + lint + "})()",
    createContext({
      ts,
      resolve: posix.resolve,
      relative: posix.relative,
      async readdir() {
        return [{ name: "Fixture.jsx", isDirectory: () => false }];
      },
      async readFile() {
        return text;
      },
      process: { stdout: { write() {} } }
    })
  );
}
for (const [text, word] of [
  ["var native = 1;", "native"],
  ["var value = {native: 1};", "native"],
  ["var value = {}; value.native = 1;", "native"],
  ["var int = 1;", "int"],
  ["var value = {static: 1};", "static"]
] as const)
  test("ES3 lint rejects modern-valid reserved identifier: " + text, async () => {
    await assert.rejects(check(text), new RegExp("ES3 reserved identifier " + word));
  });
test("ES3 reserved words remain allowed inside quoted trusted data or comments", async () => {
  await check(
    '// native is an ES3 reserved word\nvar nativeLayer = {"native": 1}; nativeLayer["native"] = 2;'
  );
});
for (const text of [
  "function f(a, b = 1) {}",
  "function f(...rest) {}",
  "var v = a?.b;",
  "var v = a?.[0];",
  "var v = a?.();",
  "var v = a ?? b;",
  "a ??= b;",
  "a ||= b;",
  "a &&= b;",
  "var v = a ** b;",
  "a **= b;",
  "var o = { get x() { return 1; } };",
  "var o = { set x(v) {} };",
  "var o = { [k]: 1 };",
  "function* g() {}",
  "async function f() {}",
  "async function f() { for await (var x of y) {} }",
  "var r = /a/u;",
  "var r = /a/y;",
  "var r = /a/s;",
  "var n = 1_000;",
  "var n = 10n;"
])
  test("ES3 lint rejects modern construct: " + text, async () => {
    await assert.rejects(check(text), /Modern syntax is forbidden in ES3/);
  });
for (const method of [
  "trim",
  "trimStart",
  "trimEnd",
  "bind",
  "findLast",
  "findIndex",
  "findLastIndex",
  "flatMap",
  "padEnd",
  "replaceAll"
])
  test("ES3 lint rejects unavailable helper: " + method, async () => {
    await assert.rejects(check("var v = s." + method + "();"), new RegExp("helper " + method));
  });
for (const call of [
  "Array.isArray(a)",
  "Array.from(a)",
  "Date.now()",
  "Object.create(null)",
  "Object.freeze(a)",
  "Object.getPrototypeOf(a)",
  "Object.getOwnPropertyNames(a)",
  "Object.fromEntries(a)",
  "Object.hasOwn(a, 'k')",
  "Number.isFinite(a)",
  "Number.isInteger(a)",
  "Number.isSafeInteger(a)",
  "a.at(0)"
])
  test("ES3 lint rejects unavailable helper call: " + call, async () => {
    await assert.rejects(check("var v = " + call + ";"), /Unavailable ES3 helper/);
  });
test("ES3 lint allows data properties named like newer helpers", async () => {
  await check(
    "var d = {now: 1, at: 2, create: 3, from: 4, hasOwn: 5, isFinite: 6}; var v = d.now + d.at + d.create + d.from + d.hasOwn + d.isFinite;"
  );
});
test("plain ES3 passes the lint", async () => {
  await check(
    "var a = [1, 2]; for (var i = 0; i < a.length; i++) { a[i] = a[i] + 1; }\nfunction f(x) { return x ? /a/g.test('b') : 0.5e3; }"
  );
});
