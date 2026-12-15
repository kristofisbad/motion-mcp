// Compact one-line signatures rendered from the JSON schemas, so MCP tool
// definitions stay small without hand-duplicating (or drifting from) them.
// Full validation still runs in core via planProblem, sceneProblem and batchProblem.
type Schema = Record<string, unknown>;

const PATTERNS: Record<string, string> = {
  "^#[0-9a-fA-F]{6}$": "#RRGGBB",
  "^(#[0-9a-fA-F]{6}|background|text|muted|accent|accent2)$":
    "#RRGGBB|background|text|muted|accent|accent2",
  "^r1-[A-Za-z0-9_-]{1,240}$": "revision"
};

function range(schema: Schema): string {
  const { minimum, maximum } = schema as { minimum?: number; maximum?: number };
  // Only short, meaningful ranges help the AI; huge safety bounds are noise.
  if (minimum === undefined || maximum === undefined || Math.abs(maximum) > 100000) return "";
  return " " + minimum + ".." + maximum;
}
function isObject(schema: unknown): schema is Schema {
  return typeof schema === "object" && schema !== null && (schema as Schema).type === "object";
}
function entries(schema: Schema, skip: Set<string> = new Set()): string[] {
  const properties = (schema.properties ?? {}) as Record<string, unknown>;
  const required = new Set((schema.required ?? []) as string[]);
  return Object.entries(properties)
    .filter(([key]) => !skip.has(key))
    .map(([key, value]) => key + (required.has(key) ? "" : "?") + ": " + schemaSignature(value));
}
// Object alternatives that share fields print them once: {shared} & ({a} | {b}).
function union(options: unknown[]): string {
  if (options.length >= 2 && options.every(isObject)) {
    const lists = options.map((option) => entries(option));
    const shared = lists[0]!.filter((entry) => lists.every((list) => list.includes(entry)));
    if (shared.length >= 2) {
      const keys = new Set(shared.map((entry) => entry.split(/\??: /)[0]!));
      return (
        "{" +
        shared.join(", ") +
        "} & (" +
        options.map((option) => "{" + entries(option, keys).join(", ") + "}").join(" | ") +
        ")"
      );
    }
  }
  return [...new Set(options.map(schemaSignature))].join(" | ");
}

export function schemaSignature(schema: unknown): string {
  if (typeof schema !== "object" || schema === null) return "any";
  const node = schema as Schema;
  if ("const" in node) return JSON.stringify(node.const);
  if (Array.isArray(node.enum)) return node.enum.map((value) => String(value)).join("|");
  const options = (node.oneOf ?? node.anyOf) as unknown[] | undefined;
  if (Array.isArray(options)) return union(options);
  switch (node.type) {
    case "string":
      return typeof node.pattern === "string" && node.pattern in PATTERNS
        ? PATTERNS[node.pattern]!
        : "string";
    case "integer":
      return "int" + range(node);
    case "number":
      return "number" + range(node);
    case "boolean":
      return "bool";
    case "null":
      return "null";
    case "array": {
      const items = node.items as Schema | undefined;
      const size = node.minItems === node.maxItems ? (node.minItems as number) : 0;
      if (size > 0 && size <= 4 && (items?.type === "number" || items?.type === "integer"))
        return (
          "[" +
          Array(size)
            .fill(items.type === "integer" ? "int" : "n")
            .join(",") +
          "]"
        );
      const inner = schemaSignature(items);
      return (/[ |]/.test(inner) && !inner.startsWith("{") ? "(" + inner + ")" : inner) + "[]";
    }
    case "object": {
      const list = entries(node);
      if (list.length > 0) return "{" + list.join(", ") + "}";
      if (typeof node.additionalProperties === "object")
        return "{[name]: " + schemaSignature(node.additionalProperties) + "}";
      return "object";
    }
    default:
      return "any";
  }
}

// Repeated fragments get short names, defined once in the tool description.
export function abbreviate(signature: string, names: Record<string, string>): string {
  let out = signature;
  for (const [fragment, name] of Object.entries(names)) out = out.split(fragment).join(name);
  return out;
}
