import ts from "typescript";
import { readFile, readdir } from "node:fs/promises";
import { resolve, relative } from "node:path";

const root = resolve(import.meta.dirname, "..");
const forbiddenGlobals = new Set([
  "eval",
  "Function",
  "JSON",
  "Promise",
  "Map",
  "Set",
  "Reflect",
  "Proxy"
]);
// ES3 future-reserved words remain illegal in AE even though modern Node and
// TypeScript parse them as identifiers (including unquoted property names).
const reservedIdentifiers = new Set([
  "abstract",
  "boolean",
  "byte",
  "char",
  "class",
  "const",
  "double",
  "enum",
  "export",
  "extends",
  "final",
  "float",
  "goto",
  "implements",
  "import",
  "int",
  "interface",
  "long",
  "native",
  "package",
  "private",
  "protected",
  "public",
  "short",
  "static",
  "super",
  "synchronized",
  "throws",
  "transient",
  "volatile"
]);
const forbiddenMethods = new Set([
  "forEach",
  "map",
  "filter",
  "reduce",
  "reduceRight",
  "some",
  "every",
  "find",
  "findIndex",
  "includes",
  "flat",
  "flatMap",
  "startsWith",
  "endsWith",
  "padStart",
  "padEnd",
  "repeat",
  "replaceAll",
  "keys",
  "values",
  "entries",
  "assign",
  "defineProperty",
  "trim",
  "trimStart",
  "trimEnd",
  "bind",
  "isArray",
  "from",
  "now",
  "create",
  "freeze",
  "getPrototypeOf",
  "getOwnPropertyNames",
  "fromEntries",
  "hasOwn",
  "isFinite",
  "isInteger",
  "isSafeInteger",
  "at",
  "findLast",
  "findLastIndex"
]);
// ES5+ statics: flagged only on their built-in (ExtendScript's Folder.create
// and similar host methods share the names). "at" is flagged as any call.
const builtinStatics = new Map([
  ["now", "Date"],
  ["create", "Object"],
  ["freeze", "Object"],
  ["isArray", "Array"],
  ["from", "Array"],
  ["getPrototypeOf", "Object"],
  ["getOwnPropertyNames", "Object"],
  ["fromEntries", "Object"],
  ["hasOwn", "Object"],
  ["isFinite", "Number"],
  ["isInteger", "Number"],
  ["isSafeInteger", "Number"]
]);
const errors = [];
async function check(directory) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, item.name);
    if (item.isDirectory()) {
      await check(path);
      continue;
    }
    const label = relative(root, path);
    const inOwnerActions = label.replace(/\\/g, "/").startsWith("apps/ae-panel/jsx/owner-actions/");
    if (!item.name.endsWith(".jsx") && !(inOwnerActions && item.name.endsWith(".js"))) continue;
    const text = await readFile(path, "utf8");
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
    function error(node, message) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      errors.push(label + ":" + (line + 1) + ": " + message);
    }
    function visit(node) {
      if (
        ts.isVariableDeclarationList(node) &&
        node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)
      )
        error(node, "Host declarations must use var.");
      if (
        ts.isArrowFunction(node) ||
        ts.isClassDeclaration(node) ||
        ts.isTemplateExpression(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isSpreadElement(node) ||
        ts.isSpreadAssignment(node) ||
        ts.isAwaitExpression(node) ||
        ts.isForOfStatement(node) ||
        ts.isBindingPattern(node) ||
        ts.isShorthandPropertyAssignment(node) ||
        ts.isMethodDeclaration(node)
      )
        error(node, "Modern syntax is forbidden in ES3.");
      if (
        ((ts.isParameter(node) && (node.initializer || node.dotDotDotToken)) ||
          ((ts.isPropertyAccessExpression(node) ||
            ts.isElementAccessExpression(node) ||
            ts.isCallExpression(node)) &&
            node.questionDotToken) ||
          (ts.isBinaryExpression(node) &&
            [
              ts.SyntaxKind.QuestionQuestionToken,
              ts.SyntaxKind.QuestionQuestionEqualsToken,
              ts.SyntaxKind.BarBarEqualsToken,
              ts.SyntaxKind.AmpersandAmpersandEqualsToken,
              ts.SyntaxKind.AsteriskAsteriskToken,
              ts.SyntaxKind.AsteriskAsteriskEqualsToken
            ].includes(node.operatorToken.kind)) ||
          ts.isGetAccessorDeclaration(node) ||
          ts.isSetAccessorDeclaration(node) ||
          ts.isComputedPropertyName(node) ||
          (ts.isFunctionLike(node) &&
            (node.asteriskToken ||
              node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword))) ||
          (ts.isForOfStatement(node) && node.awaitModifier) ||
          (ts.isRegularExpressionLiteral(node) && /\/[a-z]*[uys][a-z]*$/.test(node.text)) ||
          (ts.isNumericLiteral(node) && node.getText(source).includes("_")) ||
          ts.isBigIntLiteral(node)) &&
        !ts.isMethodDeclaration(node)
      )
        error(node, "Modern syntax is forbidden in ES3.");
      if (ts.isConditionalExpression(node)) {
        const isOwnerAction = label
          .replace(/\\/g, "/")
          .startsWith("apps/ae-panel/jsx/owner-actions/");
        const unwrap = (expression) =>
          ts.isParenthesizedExpression(expression) ? unwrap(expression.expression) : expression;
        const trueExpr = isOwnerAction ? node.whenTrue : unwrap(node.whenTrue);
        const falseExpr = isOwnerAction ? node.whenFalse : unwrap(node.whenFalse);
        if (ts.isConditionalExpression(trueExpr) || ts.isConditionalExpression(falseExpr))
          error(node, "Use branches for nested ternaries; AE's parser differs from Node.");
      }
      if (ts.isIdentifier(node) && forbiddenGlobals.has(node.text))
        error(node, "Forbidden host global " + node.text);
      if (ts.isIdentifier(node) && reservedIdentifiers.has(node.text))
        error(node, "ES3 reserved identifier " + node.text);
      if (ts.isPropertyAccessExpression(node) && forbiddenMethods.has(node.name.text)) {
        // JSON data may legitimately contain keys/values/entries; those are not
        // method calls. Still refuse Object helper references, including aliases.
        const name = node.name.text;
        const isCall = ts.isCallExpression(node.parent) && node.parent.expression === node;
        const onBuiltin =
          ts.isIdentifier(node.expression) &&
          ["Object", "Array", "Date", "Number"].includes(node.expression.text);
        let dataAccess = false;
        if (["keys", "values", "entries"].includes(name)) dataAccess = !isCall && !onBuiltin;
        else if (builtinStatics.has(name))
          dataAccess = !(
            ts.isIdentifier(node.expression) && node.expression.text === builtinStatics.get(name)
          );
        else if (name === "at") dataAccess = !isCall && !onBuiltin;
        if (!dataAccess) error(node, "Unavailable ES3 helper " + node.name.text);
      }
      if (ts.isStringLiteral(node) && /[^\x00-\x7f]/.test(node.getText(source)))
        error(node, "Escape non-ASCII host literals as \\uXXXX.");
      ts.forEachChild(node, visit);
    }
    visit(source);
    const diagnostics =
      ts.transpileModule(text, {
        compilerOptions: { allowJs: true },
        fileName: "host.js",
        reportDiagnostics: true
      }).diagnostics ?? [];
    for (const diagnostic of diagnostics)
      if (diagnostic.category === ts.DiagnosticCategory.Error)
        errors.push(label + ": " + ts.flattenDiagnosticMessageText(diagnostic.messageText, " "));
  }
}
await check(resolve(root, "apps/ae-panel/jsx"));
await check(resolve(root, "tests/host"));
if (errors.length) throw new Error(errors.join("\n"));
process.stdout.write("ES3 syntax, globals, helpers and ASCII literals checked.\n");
