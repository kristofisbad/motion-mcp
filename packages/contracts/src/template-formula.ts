// The template formula language (PLAN 4.1): numbers, + - * / ( ), unary minus,
// names and min max round floor ceil abs sqrt mod sin cos (radians), parsed to
// an AST and evaluated by walking it — never eval or Function. A formula is at
// most FORMULA_LIMITS.characters long and nests at most FORMULA_LIMITS.depth
// deep; a division by zero or a non-finite result is an error.

export const FORMULA_LIMITS = {
  characters: 300,
  depth: 32
} as const;

export type FormulaAst =
  | { kind: "number"; value: number }
  | { kind: "name"; name: string }
  | { kind: "negate"; operand: FormulaAst }
  | { kind: "binary"; op: "+" | "-" | "*" | "/"; left: FormulaAst; right: FormulaAst }
  | { kind: "call"; name: string; args: FormulaAst[] };

export class FormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FormulaError";
  }
}

type Token =
  { kind: "number"; value: number } | { kind: "name"; name: string } | { kind: "op"; op: string };

const FUNCTIONS: Record<string, { min: number; max: number }> = {
  min: { min: 1, max: Number.MAX_SAFE_INTEGER },
  max: { min: 1, max: Number.MAX_SAFE_INTEGER },
  round: { min: 1, max: 1 },
  floor: { min: 1, max: 1 },
  ceil: { min: 1, max: 1 },
  abs: { min: 1, max: 1 },
  sqrt: { min: 1, max: 1 },
  mod: { min: 2, max: 2 },
  sin: { min: 1, max: 1 },
  cos: { min: 1, max: 1 }
};

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const space = /^[ \t\n\r]+/.exec(rest);
    if (space) {
      index += space[0].length;
      continue;
    }
    const number = /^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (number) {
      tokens.push({ kind: "number", value: Number(number[0]) });
      index += number[0].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (name) {
      tokens.push({ kind: "name", name: name[0] });
      index += name[0].length;
      continue;
    }
    const op = /^[+\-*\/(),]/.exec(rest);
    if (op) {
      tokens.push({ kind: "op", op: op[0] });
      index += 1;
      continue;
    }
    throw new FormulaError('Unexpected character "' + rest[0] + '" in formula "' + source + '".');
  }
  return tokens;
}

class Parser {
  private index = 0;
  constructor(
    private readonly tokens: Token[],
    private readonly source: string
  ) {}
  private peek(): Token | undefined {
    return this.tokens[this.index];
  }
  private next(): Token {
    const token = this.tokens[this.index];
    if (token === undefined)
      throw new FormulaError('Unexpected end of formula "' + this.source + '".');
    this.index += 1;
    return token;
  }
  private fail(message: string): never {
    throw new FormulaError(message + ' in formula "' + this.source + '".');
  }
  private depthProblem(depth: number): void {
    if (depth > FORMULA_LIMITS.depth)
      this.fail("Formula nests deeper than " + FORMULA_LIMITS.depth);
  }
  parse(): FormulaAst {
    const ast = this.expression(0);
    if (this.index < this.tokens.length) this.fail("Unexpected trailing input");
    return ast;
  }
  private expression(depth: number): FormulaAst {
    let left = this.term(depth);
    while (true) {
      const token = this.peek();
      if (token?.kind !== "op" || (token.op !== "+" && token.op !== "-")) return left;
      this.next();
      left = { kind: "binary", op: token.op, left, right: this.term(depth) };
    }
  }
  private term(depth: number): FormulaAst {
    let left = this.factor(depth);
    while (true) {
      const token = this.peek();
      if (token?.kind !== "op" || (token.op !== "*" && token.op !== "/")) return left;
      this.next();
      left = { kind: "binary", op: token.op, left, right: this.factor(depth) };
    }
  }
  private factor(depth: number): FormulaAst {
    const token = this.peek();
    if (token?.kind === "op" && (token.op === "-" || token.op === "+")) {
      this.next();
      this.depthProblem(depth + 1);
      const operand = this.factor(depth + 1);
      return token.op === "-" ? { kind: "negate", operand } : operand;
    }
    return this.primary(depth);
  }
  private primary(depth: number): FormulaAst {
    const token = this.next();
    if (token.kind === "number") return { kind: "number", value: token.value };
    if (token.kind === "name") {
      const open = this.peek();
      if (open?.kind === "op" && open.op === "(") {
        this.next();
        // Own-property check: inherited names such as constructor are not functions.
        const spec = Object.prototype.hasOwnProperty.call(FUNCTIONS, token.name)
          ? FUNCTIONS[token.name]
          : undefined;
        if (spec === undefined) this.fail('Unknown function "' + token.name + '"');
        this.depthProblem(depth + 1);
        const args: FormulaAst[] = [];
        const first = this.peek();
        if (first?.kind === "op" && first.op === ")") {
          this.next();
        } else {
          while (true) {
            args.push(this.expression(depth + 1));
            const separator = this.next();
            if (separator.kind === "op" && separator.op === ")") break;
            if (separator.kind !== "op" || separator.op !== ",")
              this.fail('Expected "," or ")" in call to "' + token.name + '"');
          }
        }
        if (args.length < spec.min || args.length > spec.max)
          this.fail(
            'Function "' +
              token.name +
              '" takes ' +
              (spec.min === spec.max ? String(spec.min) : spec.min + " or more") +
              " arguments, got " +
              args.length
          );
        return { kind: "call", name: token.name, args };
      }
      return { kind: "name", name: token.name };
    }
    if (token.kind === "op" && token.op === "(") {
      this.depthProblem(depth + 1);
      const inner = this.expression(depth + 1);
      const close = this.next();
      if (close.kind !== "op" || close.op !== ")") this.fail('Expected ")"');
      return inner;
    }
    this.fail("Unexpected token");
  }
}

export function parseFormula(source: string): FormulaAst {
  if (source.length === 0) throw new FormulaError("Empty formula.");
  if (source.length > FORMULA_LIMITS.characters)
    throw new FormulaError(
      "Formula is " +
        source.length +
        " characters, over the " +
        FORMULA_LIMITS.characters +
        ' limit: "' +
        source +
        '".'
    );
  return new Parser(tokenize(source), source).parse();
}

export function formulaNames(ast: FormulaAst): string[] {
  const names = new Set<string>();
  const walk = (node: FormulaAst): void => {
    if (node.kind === "name") names.add(node.name);
    else if (node.kind === "negate") walk(node.operand);
    else if (node.kind === "binary") {
      walk(node.left);
      walk(node.right);
    } else if (node.kind === "call") for (const arg of node.args) walk(arg);
  };
  walk(ast);
  return [...names].sort();
}

function applyCall(name: string, args: number[], source: string): number {
  switch (name) {
    case "min":
      return Math.min(...args);
    case "max":
      return Math.max(...args);
    case "round":
      return Math.round(args[0]!);
    case "floor":
      return Math.floor(args[0]!);
    case "ceil":
      return Math.ceil(args[0]!);
    case "abs":
      return Math.abs(args[0]!);
    case "sqrt":
      return Math.sqrt(args[0]!);
    case "mod": {
      const [a, b] = args as [number, number];
      if (b === 0) throw new FormulaError('Division by zero in formula "' + source + '".');
      return ((a % b) + b) % b;
    }
    case "sin":
      return Math.sin(args[0]!);
    case "cos":
      return Math.cos(args[0]!);
    default:
      throw new FormulaError('Unknown function "' + name + '" in formula "' + source + '".');
  }
}

// lookup returns the number a name holds, or undefined when the name is unknown
// in this place; unknown names, division by zero and non-finite results refuse
// with the formula text in the message.
export function evaluate(
  ast: FormulaAst,
  lookup: (name: string) => number | undefined,
  source: string
): number {
  const run = (node: FormulaAst): number => {
    if (node.kind === "number") return node.value;
    if (node.kind === "name") {
      const value = lookup(node.name);
      if (value === undefined)
        throw new FormulaError('Unknown name "' + node.name + '" in formula "' + source + '".');
      return value;
    }
    if (node.kind === "negate") return -run(node.operand);
    if (node.kind === "binary") {
      const left = run(node.left);
      const right = run(node.right);
      if (node.op === "+") return left + right;
      if (node.op === "-") return left - right;
      if (node.op === "*") return left * right;
      if (right === 0) throw new FormulaError('Division by zero in formula "' + source + '".');
      return left / right;
    }
    return applyCall(
      node.name,
      node.args.map((arg) => run(arg)),
      source
    );
  };
  const value = run(ast);
  if (!Number.isFinite(value))
    throw new FormulaError('Formula "' + source + '" gave a non-finite result.');
  return value;
}
