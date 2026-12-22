// User skills (Stage 21): the user's own know-how as Markdown files with a name
// and a description in <user data>/skills. Text only, never executed; the
// model sees names and descriptions and reads one only when a request matches.
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { STYLE_SKILL_FILE, styleSkill } from "./motion-style";
import { settingsFile, readSettingsFile, updateSettings } from "./settings";
import { userPaths } from "./user-paths";

export const SKILL_LIMITS = {
  skills: 20,
  nameChars: 60,
  descriptionChars: 300,
  fileBytes: 32 * 1024
} as const;
export const EXAMPLE_SKILL_FILE = "Example.md";
export const EXAMPLE_SKILL = `---
name: Example
description: Lower thirds, the name and title bars for interviews
---

Copy this file, rename it, and write your own rules here in plain words.
The AI reads them when a request matches the description above.

- Bar: 520 x 96, rounded 12, color #2458C6, 80 px from the left and bottom.
- Name on the first line, title below it at 60% of the size.
- The bar slides in from the left over 14 frames with a soft ease out,
  the text follows 4 frames later. The way out is the same, reversed.
`;

export interface UserSkill {
  file: string;
  name: string;
  description: string;
  on: boolean;
  /** Why the file cannot be used; such a file is never on. */
  problem: string | null;
}
interface ParsedSkill extends UserSkill {
  text: string;
}
export interface SkillPaths {
  dir?: string;
  settings?: string;
}

function unquote(value: string): string {
  const quoted = /^(["'])(.*)\1$/.exec(value);
  return quoted ? quoted[2]! : value;
}
/** Front matter subset: one-line `key: value`, or a value on indented lines below it. */
export function parseSkill(source: string): { name: string; description: string; text: string } {
  const clean = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const block = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(clean);
  if (!block) return { name: "", description: "", text: clean.trim() };
  const fields = new Map<string, string>();
  let key = "";
  for (const line of block[1]!.split("\n")) {
    const field = /^([A-Za-z_-]+):[ \t]*(.*)$/.exec(line);
    if (field) {
      key = field[1]!.toLowerCase();
      fields.set(key, /^[>|][+-]?$/.test(field[2]!.trim()) ? "" : field[2]!.trim());
    } else if (key && /^[ \t]+\S/.test(line))
      fields.set(key, (fields.get(key)! + " " + line.trim()).trim());
  }
  const value = (name: string) => unquote(fields.get(name) ?? "").trim();
  return {
    name: value("name"),
    description: value("description"),
    text: clean.slice(block[0].length).trim()
  };
}

// A damaged settings file keeps today's result (no skill is off): skillsOff is
// a preference over the owner's own text files, not a safety gate, the panel
// shows every skill's state, and any toggle on a damaged file throws instead of
// silently rewriting it.
function readOff(settings: string): Set<string> {
  const read = readSettingsFile(settings);
  if (read.kind !== "ok") return new Set();
  const off = read.settings.skillsOff;
  return new Set(Array.isArray(off) ? off.filter((item) => typeof item === "string") : []);
}
function load(paths: SkillPaths): ParsedSkill[] {
  const dir = paths.dir ?? userPaths().skillsDir;
  let files: string[];
  try {
    files = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^[^.].*\.md$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, "en"));
  } catch {
    return [];
  }
  const off = readOff(paths.settings ?? settingsFile());
  const names = new Set<string>();
  let usable = 0;
  return files.map((file) => {
    const bad = (problem: string): ParsedSkill => ({
      file,
      name: file,
      description: "",
      on: false,
      problem,
      text: ""
    });
    let parsed: ReturnType<typeof parseSkill>;
    try {
      if (statSync(join(dir, file)).size > SKILL_LIMITS.fileBytes)
        return bad(`File over ${SKILL_LIMITS.fileBytes / 1024} KB`);
      parsed = parseSkill(readFileSync(join(dir, file), "utf8"));
    } catch {
      return bad("Cannot be read");
    }
    if (!parsed.name) return bad("Name missing");
    if (parsed.name.length > SKILL_LIMITS.nameChars)
      return bad(`Name over ${SKILL_LIMITS.nameChars} characters`);
    if (!parsed.description) return bad("Description missing");
    if (parsed.description.length > SKILL_LIMITS.descriptionChars)
      return bad(`Description over ${SKILL_LIMITS.descriptionChars} characters`);
    if (!parsed.text) return bad("No text below the description");
    const key = parsed.name.toLowerCase();
    if (names.has(key)) return bad("Another skill has this name");
    if (usable >= SKILL_LIMITS.skills)
      return bad(`Over the limit of ${SKILL_LIMITS.skills} skills`);
    names.add(key);
    usable++;
    return { file, ...parsed, on: !off.has(file), problem: null };
  });
}

/** Every skill file, unusable ones included, for the panel's Skills page. */
export function listSkills(paths: SkillPaths = {}): UserSkill[] {
  return load(paths).map(({ text: _text, ...skill }) => skill);
}
/** Names and descriptions the model may see. */
export function enabledSkills(paths: SkillPaths = {}): { name: string; description: string }[] {
  return load(paths)
    .filter((skill) => skill.on)
    .map(({ name, description }) => ({ name, description }));
}
/** The text of an enabled skill, read fresh from disk; null when there is none by that name. */
export function readSkill(name: string, paths: SkillPaths = {}): string | null {
  const key = name.trim().toLowerCase();
  return load(paths).find((skill) => skill.on && skill.name.toLowerCase() === key)?.text ?? null;
}
export function setSkillOn(file: string, on: boolean, paths: SkillPaths = {}): void {
  const settings = paths.settings ?? settingsFile();
  const off = readOff(settings);
  if (on) off.delete(basename(file));
  else off.add(basename(file));
  updateSettings({ skillsOff: [...off].sort() }, settings);
}
/** Creates the folder on first use with one example skill, turned off; returns its path. */
export function ensureSkillsFolder(paths: SkillPaths = {}): string {
  const dir = paths.dir ?? userPaths().skillsDir;
  mkdirSync(dirname(dir), { recursive: true });
  try {
    mkdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return dir;
    throw error;
  }
  setSkillOn(EXAMPLE_SKILL_FILE, false, paths);
  writeFileSync(join(dir, EXAMPLE_SKILL_FILE), EXAMPLE_SKILL, "utf8");
  return dir;
}
/**
 * Writes the measured motion lines into the user's style skill and returns its
 * path; null when a file of that name exists without the measured block (it is
 * the user's own and stays as it is).
 */
export function saveStyleSkill(lines: readonly string[], paths: SkillPaths = {}): string | null {
  const file = join(ensureSkillsFolder(paths), STYLE_SKILL_FILE);
  let existing: string | null = null;
  try {
    existing = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const text = styleSkill(lines, existing);
  if (text === null) return null;
  writeFileSync(file, text, "utf8");
  return file;
}
