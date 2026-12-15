import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import ts from "typescript";

function collectHoistedDeclarations(node, names) {
  if (ts.isFunctionDeclaration(node)) {
    if (node.name) names.add(node.name.text);
    return;
  }
  if (ts.isFunctionLike(node)) return;
  if (ts.isVariableDeclarationList(node)) {
    for (const decl of node.declarations) {
      if (ts.isIdentifier(decl.name)) names.add(decl.name.text);
    }
  }
  ts.forEachChild(node, (child) => collectHoistedDeclarations(child, names));
}

function collectStatementsDeclarations(statements, names) {
  for (const stmt of statements) collectHoistedDeclarations(stmt, names);
}

function collectTopLevelNames(sourceText, unwrapIife = false) {
  const sf = ts.createSourceFile(
    "source.js",
    sourceText,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.JS
  );
  const names = new Set();
  if (!unwrapIife) {
    collectStatementsDeclarations(sf.statements, names);
    return names;
  }
  for (const stmt of sf.statements) {
    if (ts.isExpressionStatement(stmt) && ts.isCallExpression(stmt.expression)) {
      let callee = stmt.expression.expression;
      while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
      if (ts.isFunctionExpression(callee) && callee.body) {
        for (const param of callee.parameters) {
          if (ts.isIdentifier(param.name)) names.add(param.name.text);
        }
        collectStatementsDeclarations(callee.body.statements, names);
        return names;
      }
    }
  }
  collectStatementsDeclarations(sf.statements, names);
  return names;
}

/**
 * Verifies that no top-level var or function in any owner-action bundle collides
 * with host.jsx's closure scope, batch.jsx, or another owner-action bundle.
 */
export function checkOwnerActionCollisions(hostText, batchText, bundleEntries) {
  const hostNames = collectTopLevelNames(hostText, true);
  for (const name of collectTopLevelNames(batchText, false)) hostNames.add(name);
  const seenBundles = new Map();
  for (const entry of bundleEntries) {
    const bundleNames = collectTopLevelNames(entry.source, false);
    for (const name of bundleNames) {
      if (hostNames.has(name)) {
        throw new Error(
          `Owner action bundle "${entry.id}" top-level name "${name}" collides with host/batch.`
        );
      }
      const other = seenBundles.get(name);
      if (other && other !== entry.id) {
        throw new Error(
          `Owner action bundle "${entry.id}" top-level name "${name}" collides with bundle "${other}".`
        );
      }
      seenBundles.set(name, entry.id);
    }
  }
}

/**
 * Loads pinned owner-action JSX bundles. When the sibling source repo exists,
 * reads the exact pinned commit via `git -C <repo> show <commit>:<path>` so
 * the working tree state does not matter, and verifies it matches the committed
 * ES3-linted snapshot under `apps/ae-panel/jsx/owner-actions/`.
 */
export async function loadOwnerActionBundles(root, bundles, options = {}) {
  const snapshotDir = resolve(root, "apps/ae-panel/jsx/owner-actions");
  const sync = options.sync === true;
  if (sync) await mkdir(snapshotDir, { recursive: true });
  const parts = [];
  const entries = [];
  for (const bundle of bundles) {
    if (!/^[0-9a-f]{40}$/.test(bundle.commit))
      throw new Error(`Owner action "${bundle.id}" must pin a full 40-char commit hash.`);
    const repoPath = resolve(root, "..", bundle.repo);
    const hasRepo = existsSync(resolve(repoPath, ".git"));
    const bundleParts = [];
    for (const file of bundle.files) {
      const snapshotPath = resolve(snapshotDir, basename(file));
      let source;
      if (hasRepo) {
        source = execFileSync("git", ["-C", repoPath, "show", `${bundle.commit}:${file}`], {
          encoding: "utf8",
          maxBuffer: 10 * 1024 * 1024
        });
        if (sync) {
          await writeFile(snapshotPath, source, "utf8");
        } else {
          const snapshot = await readFile(snapshotPath, "utf8");
          if (snapshot !== source)
            throw new Error(
              `Owner action snapshot ${basename(file)} does not match ${bundle.repo}@${bundle.commit}:${file}.`
            );
        }
      } else {
        source = await readFile(snapshotPath, "utf8");
      }
      if (/[^\x00-\x7f]/.test(source))
        throw new Error(`Owner action ${bundle.id} (${file}) must be pure ASCII.`);
      const chunk = `// Owner action bundle: ${bundle.id}@${bundle.commit} (${file})\n${source}`;
      parts.push(chunk);
      bundleParts.push(chunk);
    }
    entries.push({ id: bundle.id, source: bundleParts.join("\n") });
  }
  if (options.entries) return { text: parts.join("\n"), entries };
  return parts.join("\n");
}

/**
 * Copies binary-safe .ffx preset files for pinned owner-action bundles into `destDir`.
 * When the sibling repo exists, verifies each snapshot under `apps/ae-panel/ffx/`
 * matches `git -C <repo> show <commit>:<path>` byte-for-byte.
 */
export async function copyOwnerActionFfx(root, bundles, destDir, options = {}) {
  const snapshotDir = resolve(root, "apps/ae-panel/ffx");
  const sync = options.sync === true;
  if (sync) await mkdir(snapshotDir, { recursive: true });
  await mkdir(destDir, { recursive: true });
  for (const bundle of bundles) {
    if (!bundle.ffxFiles || bundle.ffxFiles.length === 0) continue;
    if (!/^[0-9a-f]{40}$/.test(bundle.commit))
      throw new Error(`Owner action "${bundle.id}" must pin a full 40-char commit hash.`);
    const repoPath = resolve(root, "..", bundle.repo);
    const hasRepo = existsSync(resolve(repoPath, ".git"));
    for (const file of bundle.ffxFiles) {
      const name = basename(file);
      const snapshotPath = resolve(snapshotDir, name);
      let bytes;
      if (hasRepo) {
        bytes = execFileSync("git", ["-C", repoPath, "show", `${bundle.commit}:${file}`], {
          maxBuffer: 10 * 1024 * 1024
        });
        if (sync) {
          await writeFile(snapshotPath, bytes);
        } else {
          const snapshot = await readFile(snapshotPath);
          if (!snapshot.equals(bytes))
            throw new Error(
              `Owner action ffx snapshot ${name} does not match ${bundle.repo}@${bundle.commit}:${file}.`
            );
        }
      } else {
        bytes = await readFile(snapshotPath);
      }
      await writeFile(resolve(destDir, name), bytes);
    }
  }
}
