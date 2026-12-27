// AI-written expressions (decision D15): expression text is data that AE's
// expression engine evaluates, never host script. These guards are
// belt-and-braces on top of the "javascript-1.0" engine requirement; the ES3
// host (batch.jsx expressionTextProblem) mirrors the scanner below and reads
// the same BATCH_CONTRACT.expressions data.
export const EXPRESSION_CONTRACT = {
  maxLength: 4000,
  // Inspection reports the first inspectText characters plus the total length;
  // a failed readback quotes errorText characters of AE's own message.
  inspectText: 500,
  errorText: 300,
  engine: "javascript-1.0",
  // Token matches outside string literals and comments. "$" is the ExtendScript
  // global; #include/@include/@target directives are refused as the characters
  // "#" and "@" outside strings and comments.
  blocked: [
    "system",
    "callSystem",
    "eval",
    "Function",
    "File",
    "Folder",
    "Socket",
    "XMLHttpRequest",
    "require",
    "import",
    "$",
    "app",
    "executeCommand",
    "writeln",
    "prototype",
    "__proto__",
    "constructor"
  ],
  // Also refused when written as quoted string literals.
  blockedStrings: ["prototype", "__proto__", "constructor"],
  // A "/" after one of these words starts a regular expression, not a division.
  regexKeywords: [
    "return",
    "typeof",
    "case",
    "do",
    "else",
    "in",
    "of",
    "void",
    "delete",
    "new",
    "throw",
    "instanceof",
    "yield",
    "await",
    "break",
    "continue"
  ],
  // "(" after one of these words opens a condition: a "/" after its ")" is a regex.
  conditionKeywords: ["if", "while", "for", "with"]
} as const;

const NUMBER = /^(?:0[xX][0-9A-Fa-f]+|[0-9]+(?:\.[0-9]*)?(?:[eE][+-]?[0-9]+)?)/;
function lineTerminator(code: number): boolean {
  return code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
}
function identStart(c: string): boolean {
  return /[A-Za-z_$]/.test(c);
}
function identPart(c: string): boolean {
  return /[A-Za-z0-9_$]/.test(c);
}
interface ExprDelim {
  kind: "(" | "[" | "{";
  condition: boolean;
  call: boolean;
  indexing: boolean;
}
function inBracketIndexValue(delims: ExprDelim[]): boolean {
  for (let k = delims.length - 1; k >= 0; k -= 1) {
    const d = delims[k]!;
    if (d.kind === "[" && d.indexing) return true;
    if ((d.kind === "(" && d.call) || d.kind === "{") return false;
  }
  return false;
}
function inAnyBracketIndex(delims: ExprDelim[]): boolean {
  for (let k = delims.length - 1; k >= 0; k -= 1) {
    if (delims[k]!.kind === "[" && delims[k]!.indexing) return true;
  }
  return false;
}
/**
 * Message when the expression text is refused, undefined when it passes. The
 * scanner is deliberately strict: anything it cannot classify with certainty
 * (regular expression literals, template literals, backslash escapes outside
 * strings, \u and \x escapes anywhere) is refused rather than guessed.
 */
export function expressionTextProblem(source: string): string | undefined {
  const limits = EXPRESSION_CONTRACT;
  if (source.length === 0 || source.length > limits.maxLength)
    return "Expressions are 1-" + limits.maxLength + " characters.";
  if (source.includes("\0")) return "Expressions cannot contain NUL characters.";
  const blocked = new Set<string>(limits.blocked);
  const blockedStrings = new Set<string>(limits.blockedStrings);
  const regexWords = new Set<string>(limits.regexKeywords);
  const conditionWords = new Set<string>(limits.conditionKeywords);
  // prev: what ends the previous significant token. "value" allows a division.
  let prev: "none" | "value" | "operator" | "keyword" | "brace" = "none";
  let prevWord = "";
  const delims: ExprDelim[] = [];
  let closedCondition = false;
  let prevString = false;
  let prevPlus = false;
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i]!;
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i += 1;
      continue;
    }
    if (c === "/") {
      const next = source[i + 1];
      if (next === "/") {
        // A line comment ends at any JS line terminator (LF, CR, U+2028, U+2029).
        i += 2;
        while (i < n && !lineTerminator(source.charCodeAt(i))) i += 1;
        continue;
      }
      if (next === "*") {
        const end = source.indexOf("*/", i + 2);
        if (end < 0) return "Unterminated comment.";
        i = end + 2;
        continue;
      }
      const division =
        (prev === "value" && !closedCondition) || (prev === "keyword" && !regexWords.has(prevWord));
      if (!division)
        return "Regular expression literals are not supported; use plain string and math code.";
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'") {
      let text = "";
      i += 1;
      for (;;) {
        if (i >= n || source[i] === "\n" || source[i] === "\r") return "Unterminated string.";
        const s = source[i]!;
        if (s === c) break;
        if (s === "\\") {
          const escaped = source[i + 1];
          if (escaped === undefined) return "Unterminated string.";
          if (escaped === "u" || escaped === "x" || escaped === "U" || escaped === "X")
            return "Backslash-u and backslash-x escapes are not supported.";
          if (escaped >= "0" && escaped <= "7") return "Octal string escapes are not supported.";
          if (lineTerminator(source.charCodeAt(i + 1))) {
            i += escaped === "\r" && source[i + 2] === "\n" ? 3 : 2;
            continue;
          }
          if (escaped === "n") text += "\n";
          else if (escaped === "r") text += "\r";
          else if (escaped === "t") text += "\t";
          else if (escaped === "b") text += "\b";
          else if (escaped === "f") text += "\f";
          else if (escaped === "v") text += "\v";
          else text += escaped;
          i += 2;
          continue;
        }
        text += s;
        i += 1;
      }
      if (blockedStrings.has(text)) return "'" + text + "' is not allowed in expressions.";
      if (inBracketIndexValue(delims) || (inAnyBracketIndex(delims) && prevPlus))
        return "String indexing is not allowed in expressions.";
      i += 1;
      prev = "value";
      prevWord = "";
      closedCondition = false;
      prevString = true;
      prevPlus = false;
      continue;
    }
    if (source.charCodeAt(i) > 126)
      return "Use plain ASCII outside strings and comments (no other spaces or line separators).";
    if (c === "`") return "Template literals are not supported.";
    if (c === "\\") return "Backslash escapes outside strings are not supported.";
    if (c === "#" || c === "@")
      return "Directives (#include, @include, @target) are not supported.";
    // V8 reads <!-- as a line comment anywhere and --> at a line start, so the
    // scanner and the engine would disagree about what is code.
    if (c === "<" && source.startsWith("<!--", i))
      return "HTML-like comment openers (<!--) are not supported in expressions.";
    if (c === "-" && source.startsWith("-->", i))
      return (
        "HTML-like comment closers (-->) are not supported in expressions; " +
        "write a space, for example n-- > 0."
      );
    if (identStart(c)) {
      let j = i + 1;
      while (j < n && identPart(source[j]!)) j += 1;
      const word = source.slice(i, j);
      if (blocked.has(word)) return "'" + word + "' is not allowed in expressions.";
      prevWord = word;
      prev = regexWords.has(word) || conditionWords.has(word) ? "keyword" : "value";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      // Scan the literal only, so a name chained on it (1..constructor) is checked.
      const j = i + NUMBER.exec(source.slice(i))![0].length;
      if (j < n && identPart(source[j]!))
        return "Numbers must be followed by an operator or space.";
      prev = "value";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
      i = j;
      continue;
    }
    if (c === "(") {
      delims.push({
        kind: "(",
        condition: prev === "keyword" && conditionWords.has(prevWord),
        call: prev === "value" && !closedCondition,
        indexing: false
      });
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
    } else if (c === ")") {
      let condition = false;
      let grouping = false;
      if (delims.length > 0 && delims[delims.length - 1]!.kind === "(") {
        const top = delims.pop()!;
        condition = top.condition;
        grouping = !top.call && !top.condition;
      }
      const keepThis = grouping && prev === "value" && prevWord === "this";
      prev = "value";
      prevWord = keepThis ? "this" : "";
      closedCondition = condition;
      prevString = false;
      prevPlus = false;
    } else if (c === "[") {
      if (prev === "value" && !closedCondition && prevWord === "this")
        return "'this[' is not allowed in expressions.";
      delims.push({
        kind: "[",
        condition: false,
        call: false,
        indexing: (prev === "value" && !closedCondition) || prev === "brace"
      });
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
    } else if (c === "]") {
      if (delims.length > 0 && delims[delims.length - 1]!.kind === "[") delims.pop();
      prev = "value";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
    } else if (c === "{") {
      delims.push({ kind: "{", condition: false, call: false, indexing: false });
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
    } else if (c === "}") {
      if (delims.length > 0 && delims[delims.length - 1]!.kind === "{") delims.pop();
      prev = "brace";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = false;
    } else if (c === "+") {
      if (inAnyBracketIndex(delims) && prevString)
        return "String indexing is not allowed in expressions.";
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = true;
    } else {
      const keepPlus: boolean = prevPlus && c === "=" && i > 0 && source[i - 1] === "+";
      prev = "operator";
      prevWord = "";
      closedCondition = false;
      prevString = false;
      prevPlus = keepPlus;
    }
    i += 1;
  }
  return undefined;
}
