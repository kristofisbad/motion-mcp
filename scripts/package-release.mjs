import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLE_ID, PANEL_FILES } from "./lib/install-artifacts.mjs";

export { BUNDLE_ID, PANEL_FILES };

export const DEFAULT_ISCC = "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe";
export const MACOS_INSTALL_LOCATION = "/Library/Application Support/Adobe/CEP/extensions";
export const MACOS_PKG_IDENTIFIER = "io.github.kristofisbad.motion-mcp";

const FORBIDDEN_NAMES = new Set([".DS_Store", "__MACOSX", "pairing.json", "agent.json"]);

export function parseTarget(argv) {
  let target;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--target") {
      target = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--target=")) {
      target = arg.slice("--target=".length);
    }
  }
  if (target !== "win" && target !== "mac") {
    throw new Error("Usage: npm run package -- --target win|mac");
  }
  return target;
}

export function outputNames(version, target) {
  if (typeof version !== "string" || version.trim() === "") {
    throw new Error("Release version must be a non-empty string.");
  }
  if (target === "win") {
    const installerBase = `Motion-MCP-${version}-Windows-Setup`;
    return {
      zxp: `Motion-MCP-${version}-Windows.zxp`,
      installer: `${installerBase}.exe`,
      installerBase
    };
  }
  if (target === "mac") {
    return {
      zxp: `Motion-MCP-${version}-macOS.zxp`,
      installer: `Motion-MCP-${version}-macOS.pkg`
    };
  }
  throw new Error(`Unsupported package target: ${String(target)}`);
}

export function checkReleaseTag(version, env = process.env) {
  if (env.GITHUB_REF_TYPE !== "tag") return;
  const expected = `v${version}`;
  if (env.GITHUB_REF_NAME !== expected) {
    throw new Error(
      `Release tag "${env.GITHUB_REF_NAME ?? ""}" does not match package.json version "${version}" (expected "${expected}").`
    );
  }
}

export function stampManifest(xml, version) {
  if (typeof version !== "string" || !/^[0-9A-Za-z._-]+$/.test(version)) {
    throw new Error(`Invalid release version: ${String(version)}`);
  }
  const bundleRe = /(\bExtensionBundleVersion\s*=\s*)(["'])[^"']+\2/g;
  const extensionRe =
    /(<Extension\b[^>]*\bId\s*=\s*(["'])local\.ae-motion-agent\.panel\2[^>]*\bVersion\s*=\s*)(["'])[^"']+\3/g;
  const bundleMatches = [...xml.matchAll(bundleRe)];
  if (bundleMatches.length !== 1) {
    throw new Error("CSXS/manifest.xml must contain exactly one ExtensionBundleVersion attribute.");
  }
  const extensionMatches = [...xml.matchAll(extensionRe)];
  if (extensionMatches.length !== 1) {
    throw new Error(
      'CSXS/manifest.xml must contain exactly one <Extension Id="local.ae-motion-agent.panel" Version="..." /> entry.'
    );
  }
  return xml
    .replace(bundleRe, (_, prefix, quote) => `${prefix}${quote}${version}${quote}`)
    .replace(
      extensionRe,
      (_, prefix, _idQuote, verQuote) => `${prefix}${verQuote}${version}${verQuote}`
    );
}

export async function scanStagedDir(dir, rootDir = dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    const relPath = relative(rootDir, fullPath);
    const stat = await lstat(fullPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symlink in staged panel: ${relPath}`);
    }
    if (FORBIDDEN_NAMES.has(entry.name) || entry.name.startsWith("._")) {
      throw new Error(`Refusing forbidden entry in staged panel: ${relPath}`);
    }
    if (stat.isDirectory()) {
      await scanStagedDir(fullPath, rootDir);
    }
  }
}

export async function stagePanel({ sourceDir, stageDir, version }) {
  for (const file of PANEL_FILES) {
    const fullPath = join(sourceDir, file);
    let stat;
    try {
      stat = await lstat(fullPath);
    } catch {
      throw new Error(
        `Build the complete panel (npm run build) before packaging. Missing: ${file}`
      );
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symlink in staged panel: ${file}`);
    }
    if (!stat.isFile()) {
      throw new Error(
        `Build the complete panel (npm run build) before packaging. Not a file: ${file}`
      );
    }
  }
  await scanStagedDir(sourceDir);
  await rm(stageDir, { recursive: true, force: true });
  await mkdir(dirname(stageDir), { recursive: true });
  await cp(sourceDir, stageDir, { recursive: true });
  const manifestPath = join(stageDir, "CSXS/manifest.xml");
  const manifest = await readFile(manifestPath, "utf8");
  const stamped = stampManifest(manifest, version);
  await writeFile(manifestPath, stamped, "utf8");
  await scanStagedDir(stageDir);
  return stageDir;
}

export function redactSecret(text, secret) {
  const value = String(text ?? "");
  if (!secret) return value;
  return value.split(secret).join("***");
}

export function selfSignedCertArgs({ certPath, password }) {
  return [
    "-selfSignedCert",
    "US",
    "NA",
    "Motion MCP",
    "Motion MCP",
    password,
    certPath,
    "-validityDays",
    "3650"
  ];
}

export function signZxpArgs({ stageDir, zxpPath, certPath, password }) {
  return ["-sign", stageDir, zxpPath, certPath, password];
}

export function verifyZxpArgs({ zxpPath }) {
  return ["-verify", zxpPath];
}

// bsdtar reads zip archives. Name it by absolute path: in Git Bash on
// Windows a bare "tar" is GNU tar, which cannot extract a .zxp.
export function tarCommand(platform = process.platform, env = process.env) {
  return platform === "win32"
    ? join(env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
    : "/usr/bin/tar";
}

export function extractZxpArgs({ zxpPath, outDir }) {
  return ["-xf", zxpPath, "-C", outDir];
}

export function innoSetupArgs({ issPath, version, sourceDir, outputDir, outputBaseFilename }) {
  return [
    `/DAppVersion=${version}`,
    `/DSourceDir=${sourceDir}`,
    `/DOutputDir=${outputDir}`,
    `/DOutputBaseFilename=${outputBaseFilename}`,
    issPath
  ];
}

export function pkgbuildArgs({ rootDir, scriptsDir, version, outputPath }) {
  return [
    "--root",
    rootDir,
    "--install-location",
    MACOS_INSTALL_LOCATION,
    "--scripts",
    scriptsDir,
    "--identifier",
    MACOS_PKG_IDENTIFIER,
    "--version",
    version,
    "--ownership",
    "recommended",
    outputPath
  ];
}

function runTool(command, args, { env = process.env, secret = "" } = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", env });
  if (result.error) {
    throw new Error(`Failed to run ${command}: ${redactSecret(result.error.message, secret)}`);
  }
  if (result.status !== 0) {
    const details = redactSecret((result.stderr || result.stdout || "").trim(), secret);
    const suffix = details ? `\n${details}` : "";
    throw new Error(`${command} exited with status ${String(result.status)}.${suffix}`);
  }
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const target = parseTarget(argv);
  const root = import.meta.dirname ? resolve(import.meta.dirname, "..") : process.cwd();
  const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
  const version = pkg.version;
  checkReleaseTag(version, env);

  const zxpSignCmd = env.ZXPSIGNCMD?.trim();
  if (!zxpSignCmd) {
    throw new Error(
      "ZXPSIGNCMD environment variable is required (set it to the path of Adobe ZXPSignCmd 4.1.3)."
    );
  }

  const releaseDir = resolve(root, "release");
  const stageDir = resolve(releaseDir, "stage");
  const signedRootDir = resolve(releaseDir, "signed");
  const signedPanelDir = resolve(signedRootDir, BUNDLE_ID);
  const names = outputNames(version, target);
  const zxpPath = resolve(releaseDir, names.zxp);
  const installerPath = resolve(releaseDir, names.installer);

  await rm(stageDir, { recursive: true, force: true });
  await rm(signedRootDir, { recursive: true, force: true });
  await rm(zxpPath, { force: true });
  await rm(installerPath, { force: true });
  await mkdir(releaseDir, { recursive: true });

  await stagePanel({
    sourceDir: resolve(root, "dist/ae-panel"),
    stageDir,
    version
  });

  const certDir = await mkdtemp(join(tmpdir(), "motion-mcp-cert-"));
  const password = randomBytes(16).toString("hex");
  const certPath = join(certDir, "motion-mcp.p12");
  try {
    runTool(zxpSignCmd, selfSignedCertArgs({ certPath, password }), { env, secret: password });
    runTool(zxpSignCmd, signZxpArgs({ stageDir, zxpPath, certPath, password }), {
      env,
      secret: password
    });
    runTool(zxpSignCmd, verifyZxpArgs({ zxpPath }), { env, secret: password });
  } finally {
    await rm(certDir, { recursive: true, force: true });
  }

  await mkdir(signedPanelDir, { recursive: true });
  runTool(tarCommand(process.platform, env), extractZxpArgs({ zxpPath, outDir: signedPanelDir }), {
    env
  });

  if (target === "win") {
    const iscc = env.ISCC?.trim() || DEFAULT_ISCC;
    runTool(
      iscc,
      innoSetupArgs({
        issPath: resolve(root, "packaging/windows/motion-mcp.iss"),
        version,
        sourceDir: signedPanelDir,
        outputDir: releaseDir,
        outputBaseFilename: names.installerBase
      }),
      { env }
    );
  } else {
    runTool(
      "pkgbuild",
      pkgbuildArgs({
        rootDir: signedRootDir,
        scriptsDir: resolve(root, "packaging/macos/scripts"),
        version,
        outputPath: installerPath
      }),
      { env: { ...env, COPYFILE_DISABLE: "1" } }
    );
  }

  process.stdout.write(`Packaged ${names.zxp} and ${names.installer} in ${releaseDir}\n`);
  return { zxpPath, installerPath };
}

const isMain =
  Boolean(import.meta.url && process.argv[1]) &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
