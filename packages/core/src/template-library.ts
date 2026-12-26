// The user's own templates (Stage 3): one JSON file per template in
// <user data>/templates. Data only: every file passes templateProblem before
// it is listed as usable. A template is a draft until the user approves it in
// the panel; nothing here lets the model approve, import or delete.
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { join } from "node:path";
import {
  TEMPLATE_ID_PATTERN,
  templateProblem,
  type TemplateCategory,
  type TemplateFile,
  type TemplateOrigin
} from "@motion-mcp/contracts";
import { userPaths } from "./user-paths";

export const LIBRARY_LIMITS = { templates: 100, fileBytes: 64 * 1024 } as const;

export interface TemplatePaths {
  dir?: string;
}
export interface LibraryTemplate {
  file: string;
  id: string;
  name: string;
  summary: string;
  category: TemplateCategory | null;
  status: "draft" | "approved" | null;
  origin: TemplateOrigin | null;
  /** The template writes expressions, which the user may have switched off. */
  usesExpressions: boolean;
  /** Why the file cannot be used; such a file is never offered. */
  problem: string | null;
}
/** Refusals whose message is written for the user. */
export class TemplateLibraryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateLibraryError";
  }
}

// Windows refuses or misreads these names, with any extension.
const RESERVED_FILE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

function folder(paths: TemplatePaths): string {
  return paths.dir ?? userPaths().templatesDir;
}
function parse(source: string): unknown {
  return JSON.parse(source.replace(/^\uFEFF/, ""));
}
function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Loaded {
  entry: LibraryTemplate;
  template: TemplateFile | null;
}
function load(paths: TemplatePaths): Loaded[] {
  const dir = folder(paths);
  let files: string[];
  try {
    files = readdirSync(dir, { withFileTypes: true })
      .filter((item) => item.isFile() && /^[^.].*\.json$/i.test(item.name))
      .map((item) => item.name)
      .sort((a, b) => a.localeCompare(b, "en"));
  } catch {
    return [];
  }
  let usable = 0;
  return files.map((file) => {
    const bad = (problem: string): Loaded => ({
      entry: {
        file,
        id: file.replace(/\.json$/i, ""),
        name: file,
        summary: "",
        category: null,
        status: null,
        origin: null,
        usesExpressions: false,
        problem
      },
      template: null
    });
    let value: unknown;
    try {
      if (statSync(join(dir, file)).size > LIBRARY_LIMITS.fileBytes)
        return bad(`File over ${LIBRARY_LIMITS.fileBytes / 1024} KB`);
      value = parse(readFileSync(join(dir, file), "utf8"));
    } catch {
      return bad("Cannot be read");
    }
    const problem = templateProblem(value);
    if (problem !== undefined) return bad(problem);
    const template = value as TemplateFile;
    if (file !== template.id + ".json") return bad(`The file must be called ${template.id}.json`);
    if (usable >= LIBRARY_LIMITS.templates)
      return bad(`Over the limit of ${LIBRARY_LIMITS.templates} templates`);
    usable++;
    return {
      entry: {
        file,
        id: template.id,
        name: template.name,
        summary: template.summary,
        category: template.category,
        status: template.status,
        origin: template.origin ?? null,
        usesExpressions: template.steps.some((step) =>
          step.do.some((op) => op.op === "setExpression")
        ),
        problem: null
      },
      template
    };
  });
}

/** Every template file, unusable ones included, for the panel's page. */
export function listLibraryTemplates(paths: TemplatePaths = {}): LibraryTemplate[] {
  return load(paths).map(({ entry }) => entry);
}
/** The templates plans may use: approved ones, plus drafts for a developer switch. */
export function usableTemplates(
  paths: TemplatePaths = {},
  options: { includeDrafts?: boolean } = {}
): TemplateFile[] {
  return load(paths)
    .map(({ template }) => template)
    .filter((template): template is TemplateFile => template !== null)
    .filter((template) => template.status === "approved" || options.includeDrafts === true);
}
/** One valid template, draft or approved, read fresh from disk. */
export function readLibraryTemplate(id: string, paths: TemplatePaths = {}): TemplateFile | null {
  return load(paths).find(({ template }) => template?.id === id)?.template ?? null;
}

/** A file name safe id from the user's words; null when nothing usable is left. */
export function templateIdFrom(name: string): string | null {
  const id = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return TEMPLATE_ID_PATTERN.test(id) && !RESERVED_FILE.test(id) ? id : null;
}

function write(template: TemplateFile, dir: string): void {
  const file = join(dir, template.id + ".json");
  const temporary = file + ".tmp";
  writeFileSync(temporary, JSON.stringify(template, null, 2) + "\n", "utf8");
  renameSync(temporary, file);
}
/** Adds a new draft. Never overwrites: a taken id or name refuses. */
export function saveDraftTemplate(template: TemplateFile, paths: TemplatePaths = {}): void {
  const { approvedAt: _approvedAt, ...rest } = template;
  const draft: TemplateFile = { ...rest, status: "draft" };
  const problem = templateProblem(draft);
  if (problem !== undefined) throw new TemplateLibraryError(problem);
  if (RESERVED_FILE.test(draft.id))
    throw new TemplateLibraryError(`"${draft.id}" cannot be a file name on Windows.`);
  if (Buffer.byteLength(JSON.stringify(draft, null, 2), "utf8") >= LIBRARY_LIMITS.fileBytes)
    throw new TemplateLibraryError(`The template is over ${LIBRARY_LIMITS.fileBytes / 1024} KB.`);
  const existing = listLibraryTemplates(paths);
  const key = draft.name.toLowerCase();
  const taken = existing.find(
    (entry) =>
      entry.file.toLowerCase() === draft.id + ".json" ||
      (entry.problem === null && entry.name.toLowerCase() === key)
  );
  if (taken) throw new TemplateLibraryError(`You already have a template called ${taken.name}.`);
  if (existing.length >= LIBRARY_LIMITS.templates)
    throw new TemplateLibraryError(
      `You have ${LIBRARY_LIMITS.templates} templates, the most allowed.`
    );
  const dir = folder(paths);
  mkdirSync(dir, { recursive: true });
  write(draft, dir);
}
/** The user's approval, from the panel only. */
export function approveTemplate(
  id: string,
  paths: TemplatePaths = {},
  now: Date = new Date()
): void {
  const template = readLibraryTemplate(id, paths);
  if (template === null) throw new TemplateLibraryError("This template is no longer there.");
  if (template.status === "approved") return;
  write({ ...template, status: "approved", approvedAt: now.toISOString() }, folder(paths));
}
/** Deletes one listed file, from the panel only. */
export function deleteTemplate(file: string, paths: TemplatePaths = {}): void {
  if (!listLibraryTemplates(paths).some((entry) => entry.file === file))
    throw new TemplateLibraryError("This template is no longer there.");
  unlinkSync(join(folder(paths), file));
}
/** Adds a template file the user picked. Always a draft, whatever the file says. */
export function importTemplate(path: string, paths: TemplatePaths = {}): TemplateFile {
  let value: unknown;
  try {
    if (statSync(path).size > LIBRARY_LIMITS.fileBytes)
      throw new TemplateLibraryError(`The file is over ${LIBRARY_LIMITS.fileBytes / 1024} KB.`);
    value = parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error instanceof TemplateLibraryError) throw error;
    if (error instanceof SyntaxError)
      throw new TemplateLibraryError("This file is not a template.");
    throw new TemplateLibraryError("The file cannot be read: " + message(error));
  }
  if (templateProblem(value) !== undefined)
    throw new TemplateLibraryError("This file is not a template.");
  const { approvedAt: _approvedAt, ...rest } = value as TemplateFile;
  const draft: TemplateFile = { ...rest, status: "draft", origin: { kind: "imported" } };
  saveDraftTemplate(draft, paths);
  return draft;
}
/** Writes a shareable copy: a draft without the comp it was measured in. */
export function exportTemplate(id: string, path: string, paths: TemplatePaths = {}): void {
  const template = readLibraryTemplate(id, paths);
  if (template === null) throw new TemplateLibraryError("This template is no longer there.");
  const { approvedAt: _approvedAt, origin: _origin, ...rest } = template;
  writeFileSync(path, JSON.stringify({ ...rest, status: "draft" }, null, 2) + "\n", "utf8");
}
