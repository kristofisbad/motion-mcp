import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import {
  PANEL_FILES,
  checkReleaseTag,
  extractZxpArgs,
  tarCommand,
  innoSetupArgs,
  outputNames,
  parseTarget,
  pkgbuildArgs,
  redactSecret,
  selfSignedCertArgs,
  signZxpArgs,
  stagePanel,
  stampManifest,
  verifyZxpArgs
} from "../../../scripts/package-release.mjs";

const SAMPLE_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionManifest Version="7.0" ExtensionBundleId="local.ae-motion-agent" ExtensionBundleVersion="0.1.0" ExtensionBundleName="Motion MCP">
  <ExtensionList><Extension Id="local.ae-motion-agent.panel" Version="0.1.0" /></ExtensionList>
  <DispatchInfoList><Extension Id="local.ae-motion-agent.panel"><DispatchInfo /></Extension></DispatchInfoList>
</ExtensionManifest>
`;

async function createFakeDist(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "motion-mcp-pkg-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceDir = join(root, "dist/ae-panel");
  const stageDir = join(root, "release/stage");
  for (const file of PANEL_FILES) {
    await mkdir(join(sourceDir, file, ".."), { recursive: true });
    await writeFile(
      join(sourceDir, file),
      file === "CSXS/manifest.xml" ? SAMPLE_MANIFEST : `content:${file}`,
      "utf8"
    );
  }
  return { root, sourceDir, stageDir };
}

test("stagePanel copies a complete dist and stamps both manifest versions without modifying source", async (t) => {
  const { sourceDir, stageDir } = await createFakeDist(t);
  const result = await stagePanel({ sourceDir, stageDir, version: "0.8.0" });
  assert.equal(result, stageDir);

  for (const file of PANEL_FILES) {
    const content = await readFile(join(stageDir, file), "utf8");
    if (file === "CSXS/manifest.xml") {
      assert.match(content, /ExtensionBundleVersion="0\.8\.0"/);
      assert.match(content, /<Extension Id="local\.ae-motion-agent\.panel" Version="0\.8\.0" \/>/);
    } else {
      assert.equal(content, `content:${file}`);
    }
  }

  const originalManifest = await readFile(join(sourceDir, "CSXS/manifest.xml"), "utf8");
  assert.match(originalManifest, /ExtensionBundleVersion="0\.1\.0"/);
});

test("stagePanel refuses a missing required file", async (t) => {
  const { sourceDir, stageDir } = await createFakeDist(t);
  await rm(join(sourceDir, "jsx/host.jsx"));
  await assert.rejects(
    stagePanel({ sourceDir, stageDir, version: "0.8.0" }),
    /Missing: jsx\/host\.jsx/
  );
});

test("stagePanel refuses symlinks anywhere in the source tree", async (t) => {
  const { sourceDir, stageDir } = await createFakeDist(t);
  await symlink(join(sourceDir, "index.html"), join(sourceDir, "link.html"));
  await assert.rejects(stagePanel({ sourceDir, stageDir, version: "0.8.0" }), /Refusing symlink/);
});

test("stagePanel refuses forbidden macOS metadata and local config files", async (t) => {
  const forbidden: Array<{ path: string; isDir?: boolean }> = [
    { path: ".DS_Store" },
    { path: "jsx/._x" },
    { path: "__MACOSX", isDir: true },
    { path: "pairing.json" },
    { path: "agent.json" }
  ];
  for (const item of forbidden) {
    const { sourceDir, stageDir } = await createFakeDist(t);
    const target = join(sourceDir, item.path);
    if (item.isDir) {
      await mkdir(target, { recursive: true });
    } else {
      await mkdir(join(target, ".."), { recursive: true });
      await writeFile(target, "forbidden", "utf8");
    }
    await assert.rejects(
      stagePanel({ sourceDir, stageDir, version: "0.8.0" }),
      /Refusing forbidden entry/,
      `Expected refusal for ${item.path}`
    );
  }
});

test("stampManifest updates both versions and refuses manifests missing either pattern", () => {
  const stamped = stampManifest(SAMPLE_MANIFEST, "1.2.3");
  assert.match(stamped, /ExtensionBundleVersion="1\.2\.3"/);
  assert.match(stamped, /<Extension Id="local\.ae-motion-agent\.panel" Version="1\.2\.3" \/>/);
  assert.match(
    stamped,
    /<DispatchInfoList><Extension Id="local\.ae-motion-agent\.panel"><DispatchInfo \/><\/Extension><\/DispatchInfoList>/
  );

  const missingBundle = SAMPLE_MANIFEST.replace(/ExtensionBundleVersion="0\.1\.0"/, "");
  assert.throws(() => stampManifest(missingBundle, "1.2.3"), /ExtensionBundleVersion/);

  const missingExt = SAMPLE_MANIFEST.replace(
    /<Extension Id="local\.ae-motion-agent\.panel" Version="0\.1\.0" \/>/,
    '<Extension Id="local.ae-motion-agent.panel" />'
  );
  assert.throws(() => stampManifest(missingExt, "1.2.3"), /local\.ae-motion-agent\.panel/);
});

test("command builders return the exact expected argument arrays", () => {
  assert.deepEqual(selfSignedCertArgs({ certPath: "/tmp/cert.p12", password: "pw" }), [
    "-selfSignedCert",
    "US",
    "NA",
    "Motion MCP",
    "Motion MCP",
    "pw",
    "/tmp/cert.p12",
    "-validityDays",
    "3650"
  ]);

  const signArgs = signZxpArgs({
    stageDir: "/tmp/stage",
    zxpPath: "/tmp/out.zxp",
    certPath: "/tmp/cert.p12",
    password: "pw"
  });
  assert.deepEqual(signArgs, ["-sign", "/tmp/stage", "/tmp/out.zxp", "/tmp/cert.p12", "pw"]);
  assert.equal(signArgs.includes("-tsa"), false);

  assert.deepEqual(verifyZxpArgs({ zxpPath: "/tmp/out.zxp" }), ["-verify", "/tmp/out.zxp"]);

  assert.deepEqual(extractZxpArgs({ zxpPath: "/tmp/out.zxp", outDir: "/tmp/signed" }), [
    "-xf",
    "/tmp/out.zxp",
    "-C",
    "/tmp/signed"
  ]);
  // bsdtar by absolute path: a bare "tar" in Git Bash is GNU tar (no zip).
  assert.equal(
    tarCommand("win32", { SystemRoot: "C:\\Windows" }).replace(/\//g, "\\"),
    "C:\\Windows\\System32\\tar.exe"
  );
  assert.equal(tarCommand("darwin", {}), "/usr/bin/tar");

  assert.deepEqual(
    innoSetupArgs({
      issPath: "packaging/windows/motion-mcp.iss",
      version: "0.8.0",
      sourceDir: "C:\\release\\signed\\local.ae-motion-agent",
      outputDir: "C:\\release",
      outputBaseFilename: "Motion-MCP-0.8.0-Windows-Setup"
    }),
    [
      "/DAppVersion=0.8.0",
      "/DSourceDir=C:\\release\\signed\\local.ae-motion-agent",
      "/DOutputDir=C:\\release",
      "/DOutputBaseFilename=Motion-MCP-0.8.0-Windows-Setup",
      "packaging/windows/motion-mcp.iss"
    ]
  );

  assert.deepEqual(
    pkgbuildArgs({
      rootDir: "/tmp/release/signed",
      scriptsDir: "/repo/packaging/macos/scripts",
      version: "0.8.0",
      outputPath: "/tmp/release/Motion-MCP-0.8.0-macOS.pkg"
    }),
    [
      "--root",
      "/tmp/release/signed",
      "--install-location",
      "/Library/Application Support/Adobe/CEP/extensions",
      "--scripts",
      "/repo/packaging/macos/scripts",
      "--identifier",
      "io.github.kristofisbad.motion-mcp",
      "--version",
      "0.8.0",
      "--ownership",
      "recommended",
      "/tmp/release/Motion-MCP-0.8.0-macOS.pkg"
    ]
  );
});

test("outputNames and parseTarget handle win and mac targets", () => {
  assert.deepEqual(outputNames("0.8.0", "win"), {
    zxp: "Motion-MCP-0.8.0-Windows.zxp",
    installer: "Motion-MCP-0.8.0-Windows-Setup.exe",
    installerBase: "Motion-MCP-0.8.0-Windows-Setup"
  });
  assert.deepEqual(outputNames("0.8.0", "mac"), {
    zxp: "Motion-MCP-0.8.0-macOS.zxp",
    installer: "Motion-MCP-0.8.0-macOS.pkg"
  });
  assert.equal(parseTarget(["--target", "win"]), "win");
  assert.equal(parseTarget(["--target=mac"]), "mac");
  assert.throws(() => parseTarget([]), /Usage:/);
  assert.throws(() => parseTarget(["--target", "linux"]), /Usage:/);
});

test("checkReleaseTag validates matching tags, rejects mismatches, and ignores non-tags", () => {
  assert.doesNotThrow(() =>
    checkReleaseTag("0.8.0", { GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v0.8.0" })
  );
  assert.throws(
    () => checkReleaseTag("0.8.0", { GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v0.9.0" }),
    /does not match/
  );
  assert.doesNotThrow(() =>
    checkReleaseTag("0.8.0", { GITHUB_REF_TYPE: "branch", GITHUB_REF_NAME: "main" })
  );
  assert.doesNotThrow(() => checkReleaseTag("0.8.0", {}));
});

test("redactSecret removes every occurrence of the password from error text", () => {
  const password = "s3cr3t-password-abc123";
  const stderr = `ZXPSignCmd failed for -sign stage out.zxp cert.p12 ${password} (pw=${password})`;
  const redacted = redactSecret(stderr, password);
  assert.equal(redacted.includes(password), false);
  assert.equal(redacted, "ZXPSignCmd failed for -sign stage out.zxp cert.p12 *** (pw=***)");
});

test("motion-mcp.iss satisfies installer invariants and is ASCII only", async () => {
  const iss = await readFile(resolve(process.cwd(), "packaging/windows/motion-mcp.iss"), "utf8");
  assert.equal(/[^\x00-\x7f]/.test(iss), false, "motion-mcp.iss must be pure ASCII");
  assert.match(iss, /^PrivilegesRequired=lowest$/m);
  assert.match(
    iss,
    /^DefaultDirName=\{userappdata\}\\Adobe\\CEP\\extensions\\local\.ae-motion-agent$/m
  );
  const uninstallDirMatch = /^UninstallFilesDir=(.+)$/m.exec(iss);
  assert.ok(uninstallDirMatch, "UninstallFilesDir must be set");
  assert.equal(
    uninstallDirMatch[1]?.includes("{app}"),
    false,
    "UninstallFilesDir must be outside {app}"
  );
  assert.match(iss, /\[InstallDelete\][\s\S]*Type:\s*filesandordirs;\s*Name:\s*"\{app\}"/);
  assert.match(iss, /\[UninstallDelete\][\s\S]*Type:\s*filesandordirs;\s*Name:\s*"\{app\}"/);
});

test("release.yml pins ZXPSignCmd commit and SHA-256 digests and scopes contents: write to publish", async () => {
  const workflow = await readFile(resolve(process.cwd(), ".github/workflows/release.yml"), "utf8");
  // publish has no checkout, so gh must be told the repository.
  assert.match(workflow, /GH_REPO: \$\{\{ github\.repository \}\}/);
  assert.match(
    workflow,
    /5fd8f99eb0c53f8facff8179c031bfdb837fdb4d/,
    "ZXPSignCmd download must pin the commit SHA"
  );
  assert.match(
    workflow,
    /ffc2223167225ce61d024eb463fc5ad1a1be16133f99ef334a646f7311916c98/,
    "Windows ZXPSignCmd SHA-256 must be pinned"
  );
  assert.match(
    workflow,
    /bc773fae0b97416fc7a462e7dadcc00270428a9913480c9b78b5606ff1cfb095/,
    "macOS ZXPSignCmd SHA-256 must be pinned"
  );

  const publishIndex = workflow.indexOf("\n  publish:");
  assert.ok(publishIndex > 0, "release.yml must define a publish job");
  const beforePublish = workflow.slice(0, publishIndex);
  const fromPublish = workflow.slice(publishIndex);
  assert.equal(
    /contents:\s*write/.test(beforePublish),
    false,
    "contents: write must not appear outside publish"
  );
  assert.match(beforePublish, /contents:\s*read/);
  assert.match(fromPublish, /contents:\s*write/);
});
