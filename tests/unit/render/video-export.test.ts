import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EXPORT_TEMPLATES,
  aerenderArguments,
  exportFileName,
  numberedPath,
  parseRenderLog,
  validateDestination
} from "../../../packages/core/src/video-export";
import { MotionAgentError } from "../../../packages/core/src/errors";

// Short realistic fixtures after the real AE 26.5.4 probe logs (CRLF, accents,
// the exact PROGRESS shapes aerender writes).
const SUCCESS_LOG = [
  "aerender version 26.5.4x3",
  "PROGRESS: Launching After Effects...",
  "PROGRESS: Adding specified comp to Render Queue",
  'PROGRESS:  12/26/2026 2:28:06 PM: Starting composition "50&^! û".',
  "",
  "PROGRESS:  Render Settings: Best",
  "PROGRESS:  Quality: Best",
  "PROGRESS:  Resolution: Full",
  "PROGRESS:  Time Span: Custom",
  "PROGRESS:  Start: 0:00:00:00",
  "PROGRESS:  End: 0:00:00:04",
  "PROGRESS:  Duration: 0:00:00:05",
  "PROGRESS:  Frame Rate: 25.00 (comp)",
  "PROGRESS:  Output Module: H.264 - Match Render Settings - 15 Mbps",
  "PROGRESS:  0:00:00:00 (1): 0 Seconds",
  "PROGRESS:  0:00:00:01 (2): 0 Seconds",
  "PROGRESS:  0:00:00:02 (3): 0 Seconds",
  'PROGRESS:  12/26/2026 2:28:07 PM: Finished composition "50&^! û".',
  "",
  "PROGRESS:  Total Time Elapsed: 1 Seconds",
  ""
].join("\r\n");

const NO_COMP_LOG = [
  "aerender version 26.5.4x3",
  "PROGRESS: Launching After Effects...",
  "aerender ERROR: No comp was found with the given name.",
  ""
].join("\r\n");

test("parseRenderLog reads a successful render with accents", () => {
  const info = parseRenderLog(SUCCESS_LOG);
  assert.equal(info.started, true);
  assert.equal(info.finished, true);
  assert.equal(info.framesDone, 3);
  assert.equal(info.quality, "Best");
  assert.equal(info.resolution, "Full");
  assert.equal(info.durationFrames, 5);
  assert.deepEqual(info.errors, []);
  assert.deepEqual(info.warnings, []);
});

test("parseRenderLog takes the highest progress frame and tolerates LF logs", () => {
  const info = parseRenderLog(
    "aerender version 26.5.4x3\nPROGRESS:  0:00:00:27 (28): 1 Seconds\nPROGRESS:  0:00:00:10 (11): 0 Seconds\n"
  );
  assert.equal(info.framesDone, 28);
  assert.equal(info.finished, false);
});

test("parseRenderLog reads aerender error lines case-insensitively", () => {
  const info = parseRenderLog(NO_COMP_LOG);
  assert.equal(info.started, false);
  assert.equal(info.finished, false);
  assert.deepEqual(info.errors, ["No comp was found with the given name."]);
  const mixed = parseRenderLog("aerender Error: Cannot write the output file.\r\n");
  assert.deepEqual(mixed.errors, ["Cannot write the output file."]);
});

test("parseRenderLog keeps AE warnings, deduplicated, without the log-folder ones", () => {
  const warning =
    "WARNING:After Effects warning: timeSpanStart of -4 seconds will cause render to have frames outside of range defined by comp displayStartTime (4) and end of comp duration (6). Render will succeed, but may have blank frames.";
  const fontWarning =
    "WARNING:After Effects warning: Font 'Some Font' is missing. Text layers using it will render with a substitute font.";
  const folderWarning =
    'WARNING:After Effects warning: Render log folder "C:\\work\\proj.aep Logs" could not be created.';
  const noLogWarning =
    'WARNING:After Effects warning: The rendering log will not be written to the render log folder "C:\\work\\proj.aep Logs".';
  const info = parseRenderLog(
    [warning, fontWarning, warning, folderWarning, noLogWarning, ""].join("\r\n")
  );
  assert.deepEqual(info.warnings, [
    "Font 'Some Font' is missing. Text layers using it will render with a substitute font."
  ]);
});

test("parseRenderLog leaves out the false blank-frames warning of a shifted timeline", () => {
  const info = parseRenderLog(
    "WARNING:After Effects warning: timeSpanStart of 0 seconds will cause render to have frames outside of range defined by comp displayStartTime (4) and end of comp duration (6). Render will succeed, but may have blank frames.\r\n"
  );
  assert.deepEqual(info.warnings, []);
});

test("parseRenderLog tolerates a cut last line and broken bytes", () => {
  const cut = SUCCESS_LOG.slice(0, SUCCESS_LOG.length - 2).replace(
    'Finished composition "50&^! û".',
    "Finished compos"
  );
  const info = parseRenderLog(cut);
  assert.equal(info.finished, false, "a cut finish line must not count");
  assert.equal(info.framesDone, 3);
  const cutProgress = parseRenderLog(
    "aerender version 26.5.4x3\r\nPROGRESS:  0:00:00:00 (1): 0 Seconds\r\nPROGRESS:  0:00:00:01 (2"
  );
  assert.equal(cutProgress.framesDone, 1);
  const broken = parseRenderLog(
    "aerender version 26.5.4x3\r\nPROGRESS:  0:00:00:00 (1): 0 Sec\ufffdonds\r\n"
  );
  assert.equal(broken.framesDone, 1);
  assert.equal(broken.finished, false);
});

test("parseRenderLog computes durationFrames from the timecode at 29.97 fps", () => {
  const info = parseRenderLog(
    "PROGRESS:  Duration: 0:00:01:00\r\nPROGRESS:  Frame Rate: 29.97 (comp)\r\n"
  );
  assert.equal(info.durationFrames, 30);
  const noRate = parseRenderLog("PROGRESS:  Duration: 0:00:01:00\r\n");
  assert.equal(noRate.durationFrames, undefined);
});

test("exportFileName replaces forbidden characters and trims trailing dots and spaces", () => {
  assert.equal(exportFileName('a<b>c:d"e/f\\g|h?i*j'), "a-b-c-d-e-f-g-h-i-j");
  assert.equal(exportFileName("My Comp...  "), "My Comp");
  // A trailing control character becomes "-" first; only dots/spaces trim.
  assert.equal(exportFileName("line\nbreak\t"), "line-break-");
  assert.equal(exportFileName("accents û é & stay"), "accents û é & stay");
});

test("exportFileName refuses Windows device names by appending an underscore", () => {
  assert.equal(exportFileName("CON"), "CON_");
  assert.equal(exportFileName("con"), "con_");
  assert.equal(exportFileName("NUL"), "NUL_");
  assert.equal(exportFileName("COM1"), "COM1_");
  assert.equal(exportFileName("LPT9"), "LPT9_");
  assert.equal(exportFileName("con.txt"), "con_.txt");
  assert.equal(exportFileName("Console"), "Console");
  assert.equal(exportFileName("COM10"), "COM10");
});

test("exportFileName caps at 120 characters and answers Comp when empty", () => {
  assert.equal(exportFileName("x".repeat(200)).length, 120);
  assert.equal(exportFileName(""), "Comp");
  assert.equal(exportFileName("..."), "Comp");
  // All-forbidden names keep their dashes; they are valid Windows names.
  assert.equal(exportFileName('<>:"/\\|?*'), "---------");
});

test("numberedPath numbers taken names without ever overwriting", () => {
  assert.equal(numberedPath("C:\\exports", "My Comp", 1), "C:\\exports\\My Comp.mp4");
  assert.equal(numberedPath("C:\\exports", "My Comp", 2), "C:\\exports\\My Comp 2.mp4");
  assert.equal(numberedPath("C:\\exports", "My Comp", 3), "C:\\exports\\My Comp 3.mp4");
  assert.equal(numberedPath("/tmp/exports", "My Comp", 2), "/tmp/exports/My Comp 2.mp4");
});

test("validateDestination accepts a .mp4 file and a folder", () => {
  assert.deepEqual(validateDestination("C:\\exports\\video.mp4"), {
    kind: "file",
    folder: "C:\\exports",
    base: "video"
  });
  assert.deepEqual(validateDestination("C:\\exports\\video.MP4"), {
    kind: "file",
    folder: "C:\\exports",
    base: "video"
  });
  assert.deepEqual(validateDestination("D:\\renders"), { kind: "folder", folder: "D:\\renders" });
  assert.deepEqual(validateDestination("C:\\exports\\"), {
    kind: "folder",
    folder: "C:\\exports\\"
  });
});

test("validateDestination refuses non-mp4 extensions, UNC, drive-relative and dot segments", () => {
  for (const path of [
    "C:\\exports\\video.mov",
    "C:\\exports\\video.mp4.txt",
    "C:\\exports\\a:b.mp4",
    "C:\\exports\\CON.mp4",
    "C:\\exports\\.mp4",
    "\\\\server\\share\\video.mp4",
    "\\\\?\\C:\\exports\\video.mp4",
    "C:exports\\video.mp4",
    "exports\\video.mp4",
    "C:\\exports\\..\\video.mp4",
    "C:\\exports\\.\\video.mp4",
    "C:\\ex\x01ports\\video.mp4",
    ""
  ]) {
    assert.throws(
      () => validateDestination(path),
      (error: unknown) =>
        error instanceof MotionAgentError && error.detail.code === "INVALID_VALUE",
      path
    );
  }
  assert.throws(() => validateDestination("C:\\exports\\video.mov"), /Only \.mp4 files are made/);
});

test("aerenderArguments always passes -s and -e from the display start frame", () => {
  const args = aerenderArguments({
    projectPath: "C:\\work\\proj.aep",
    compName: "Main",
    quality: "standard",
    displayStartFrame: 4,
    fromFrame: 0,
    toFrame: 9,
    output: "C:\\tmp\\job\\video.mp4"
  });
  assert.deepEqual(args, [
    "-project",
    "C:\\work\\proj.aep",
    "-comp",
    "Main",
    "-OMtemplate",
    "H.264 - Match Render Settings - 15 Mbps",
    "-s",
    "4",
    "-e",
    "13",
    "-output",
    "C:\\tmp\\job\\video.mp4"
  ]);
  assert.ok(!args.includes("-RStemplate"));
});

test("aerenderArguments uses the exact built-in template names", () => {
  assert.equal(EXPORT_TEMPLATES.small, "H.264 - Match Render Settings -  5 Mbps");
  assert.equal(EXPORT_TEMPLATES.standard, "H.264 - Match Render Settings - 15 Mbps");
  assert.equal(EXPORT_TEMPLATES.high, "H.264 - Match Render Settings - 40 Mbps");
  const small = aerenderArguments({
    projectPath: "C:\\work\\proj.aep",
    compName: "Main",
    quality: "small",
    displayStartFrame: 0,
    fromFrame: 2,
    toFrame: 5,
    output: "C:\\tmp\\video.mp4"
  });
  assert.equal(small[small.indexOf("-OMtemplate") + 1], "H.264 - Match Render Settings -  5 Mbps");
  assert.equal(small[small.indexOf("-s") + 1], "2");
  assert.equal(small[small.indexOf("-e") + 1], "5");
});

test("aerenderArguments passes an apostrophe project path as an AE URI", () => {
  const args = aerenderArguments({
    projectPath: "C:\\Users\\O'Brien\\100%\\prôj.aep",
    compName: "Main",
    quality: "high",
    displayStartFrame: 0,
    fromFrame: 0,
    toFrame: 0,
    output: "C:\\tmp\\video.mp4"
  });
  // Only % and ' are encoded; the accent stays raw; the drive becomes /c.
  assert.equal(args[1], "/c/Users/O%27Brien/100%25/prôj.aep");
  const plain = aerenderArguments({
    projectPath: "C:\\work\\prôj.aep",
    compName: "Main",
    quality: "high",
    displayStartFrame: 0,
    fromFrame: 0,
    toFrame: 0,
    output: "C:\\tmp\\video.mp4"
  });
  assert.equal(plain[1], "C:\\work\\prôj.aep");
});

// ---------------------------------------------------------------------------
// The exporter with fakes: no After Effects, no aerender, no Windows here.
// ---------------------------------------------------------------------------

import { win32 } from "node:path";
import {
  createVideoExporter,
  type ExportFs,
  type ExportProcessInfo,
  type ExportStartRequest,
  type VideoExportDeps
} from "../../../packages/core/src/video-export";

function enoent(): Error {
  return Object.assign(new Error("ENOENT"), { code: "ENOENT" });
}

class FakeExportFs implements ExportFs {
  readonly files = new Map<string, { text: string; size: number; mtimeMs: number }>();
  readonly dirs = new Set<string>();
  copyError: Error | null = null;
  readonly removedTrees: string[] = [];
  readonly removedFiles: string[] = [];
  readonly removedDirs: string[] = [];
  private nextFd = 100;
  constructor(private readonly clock: () => number) {}

  mkdirs(folder: string): void {
    let current = folder;
    for (;;) {
      this.dirs.add(current);
      const parent = win32.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  putFile(path: string, text: string, size = text.length, mtimeMs = this.clock()): void {
    this.files.set(path, { text, size, mtimeMs });
    this.mkdirs(win32.dirname(path));
  }
  async readText(path: string): Promise<string> {
    const file = this.files.get(path);
    if (file === undefined) throw enoent();
    return file.text;
  }
  // Like the real file system: writing needs the folder to exist.
  private needFolder(path: string): void {
    if (!this.dirs.has(win32.dirname(path))) throw enoent();
  }
  async writeText(path: string, text: string): Promise<void> {
    this.needFolder(path);
    this.putFile(path, text);
  }
  async writeExclusive(path: string, text: string): Promise<boolean> {
    this.needFolder(path);
    if (this.files.has(path)) return false;
    this.putFile(path, text);
    return true;
  }
  async rename(from: string, to: string): Promise<void> {
    const file = this.files.get(from);
    if (file === undefined) throw enoent();
    this.files.delete(from);
    this.files.set(to, file);
  }
  async mkdir(path: string): Promise<void> {
    this.mkdirs(path);
  }
  async removeTree(path: string): Promise<void> {
    this.removedTrees.push(path);
    for (const key of [...this.files.keys()])
      if (key.startsWith(path + "\\")) this.files.delete(key);
    for (const key of [...this.dirs])
      if (key === path || key.startsWith(path + "\\")) this.dirs.delete(key);
  }
  async removeFile(path: string): Promise<void> {
    this.removedFiles.push(path);
    if (!this.files.delete(path)) throw enoent();
  }
  async removeDir(path: string): Promise<void> {
    this.removedDirs.push(path);
    const children = [...this.files.keys(), ...this.dirs].some(
      (key) => key !== path && win32.dirname(key) === path
    );
    if (children || !this.dirs.has(path))
      throw Object.assign(new Error("ENOTEMPTY"), { code: "ENOTEMPTY" });
    this.dirs.delete(path);
  }
  async list(path: string): Promise<string[]> {
    if (!this.dirs.has(path)) throw enoent();
    const names: string[] = [];
    for (const key of this.files.keys())
      if (win32.dirname(key) === path) names.push(win32.basename(key));
    for (const key of this.dirs)
      if (key !== path && win32.dirname(key) === path) names.push(win32.basename(key));
    return names;
  }
  async stat(path: string): Promise<{ size: number; mtimeMs: number; directory: boolean }> {
    const file = this.files.get(path);
    if (file !== undefined) return { size: file.size, mtimeMs: file.mtimeMs, directory: false };
    if (this.dirs.has(path)) return { size: 0, mtimeMs: 0, directory: true };
    throw enoent();
  }
  async openWrite(path: string): Promise<number> {
    this.needFolder(path);
    this.putFile(path, "");
    return this.nextFd++;
  }
  async close(): Promise<void> {}
  async copyExclusive(from: string, to: string): Promise<void> {
    if (this.copyError !== null) throw this.copyError;
    if (this.files.has(to)) throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
    const file = this.files.get(from);
    if (file === undefined) throw enoent();
    this.putFile(to, file.text, file.size, file.mtimeMs);
  }
}

interface FakeWorld {
  fs: FakeExportFs;
  deps: VideoExportDeps;
  procs: ExportProcessInfo[];
  killed: number[];
  spawns: { file: string; args: string[]; options: { detached: boolean; windowsHide: boolean } }[];
  timers: (() => void)[];
  now: number;
  advance(ms: number): void;
  flush(): Promise<void>;
}

function makeWorld(overrides: Partial<VideoExportDeps> = {}): FakeWorld {
  let now = 1_000_000;
  const fs = new FakeExportFs(() => now);
  const procs: ExportProcessInfo[] = [];
  const killed: number[] = [];
  const spawns: FakeWorld["spawns"] = [];
  const timers: (() => void)[] = [];
  let nextPid = 5000;
  let nextId = 0;
  const world: FakeWorld = {
    fs,
    procs,
    killed,
    spawns,
    timers,
    get now() {
      return now;
    },
    advance(ms: number) {
      now += ms;
    },
    async flush() {
      // All fakes resolve immediately, so one macrotask drains every chain.
      for (let i = 0; i < 3; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    },
    deps: {
      platform: "win32",
      pid: 4242,
      stateDir: "C:\\state",
      tempDir: "C:\\tmp",
      fs,
      spawn: (file, args, options) => {
        spawns.push({ file, args, options });
        return { pid: nextPid++, unref: () => undefined };
      },
      processes: async () => procs,
      killTree: async (pid) => {
        killed.push(pid);
        const index = procs.findIndex((proc) => proc.pid === pid);
        if (index >= 0) procs.splice(index, 1);
      },
      pidExists: (pid) => procs.some((proc) => proc.pid === pid),
      sleep: async (ms) => {
        now += ms;
      },
      now: () => now,
      every: (_ms, fn) => {
        timers.push(fn);
        return () => undefined;
      },
      newId: () => "job-" + ++nextId,
      ...overrides
    }
  };
  return world;
}

const REQUEST: ExportStartRequest = {
  compName: "Main Comp",
  projectPath: "C:\\work\\proj.aep",
  installPath: "C:\\AE\\Support Files",
  quality: "standard",
  fromFrame: 0,
  toFrame: 9,
  displayStartFrame: 0
};

/** A world ready to start: aerender.exe present, no foreign render. */
function readyWorld(overrides: Partial<VideoExportDeps> = {}): FakeWorld {
  const world = makeWorld(overrides);
  world.fs.putFile("C:\\AE\\Support Files\\aerender.exe", "exe");
  return world;
}

function runningLog(frames: number, finished = false): string {
  const lines = ["aerender version 26.5.4x3", "PROGRESS: Launching After Effects..."];
  for (let frame = 1; frame <= frames; frame += 1)
    lines.push("PROGRESS:  0:00:00:0" + (frame - 1) + " (" + frame + "): 0 Seconds");
  if (finished) lines.push('PROGRESS:  12/26/2026 2:28:07 PM: Finished composition "Main Comp".');
  return lines.join("\r\n") + "\r\n";
}

function tempFolder(id = "job-1"): string {
  return "C:\\tmp\\motion-mcp-exports\\" + id;
}

function readJob(world: FakeWorld): Record<string, unknown> {
  return JSON.parse(world.fs.files.get("C:\\state\\job.json")!.text) as Record<string, unknown>;
}

/** Simulates the render: log lines, the video file and the aerender process,
 *  which exits once it finished unless it lingers. */
function render(world: FakeWorld, log: string, video = true, lingers = false): void {
  const pid = 5000;
  world.fs.putFile(tempFolder() + "\\render.log", log);
  if (video) world.fs.putFile(tempFolder() + "\\video.mp4", "video", 12_345);
  if (!world.procs.some((proc) => proc.pid === pid))
    world.procs.push({ pid, name: "aerender.exe", commandLine: "aerender.exe -project ..." });
  if (log.includes("Finished composition") && !lingers)
    world.procs.splice(
      world.procs.findIndex((proc) => proc.pid === pid),
      1
    );
}

test("exporter: start refuses off Windows", async () => {
  const world = readyWorld({ platform: "linux" });
  const exporter = createVideoExporter(world.deps);
  await assert.rejects(
    () => exporter.start(REQUEST),
    (error: unknown) => error instanceof MotionAgentError && error.detail.code === "UNSUPPORTED"
  );
});

test("exporter: start spawns aerender detached into a temp folder and writes state", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  const started = await exporter.start({
    ...REQUEST,
    displayStartFrame: 4,
    fromFrame: 2,
    toFrame: 5
  });
  assert.equal(started.state, "running");
  assert.equal(started.totalFrames, 4);
  assert.equal(started.folder, "C:\\work\\Exports");
  assert.equal(world.spawns.length, 1);
  const spawn = world.spawns[0]!;
  assert.equal(spawn.file, "C:\\AE\\Support Files\\aerender.exe");
  assert.equal(spawn.options.detached, true);
  assert.equal(spawn.options.windowsHide, true);
  const args = spawn.args;
  assert.equal(args[args.indexOf("-s") + 1], "6", "displayStartFrame + fromFrame");
  assert.equal(args[args.indexOf("-e") + 1], "9", "displayStartFrame + toFrame");
  assert.equal(
    args[args.indexOf("-output") + 1],
    "C:\\tmp\\motion-mcp-exports\\job-1\\video.mp4",
    "never straight to the user's folder"
  );
  // The default Exports folder beside the .aep was created.
  assert.ok(world.fs.dirs.has("C:\\work\\Exports"));
  const job = readJob(world);
  assert.equal(job.state, "running");
  assert.equal(job.pid, 5000);
  assert.equal(job.tempFolder, tempFolder());
  assert.equal(job.wantedBase, "Main Comp");
  assert.equal(job.totalFrames, 4);
  // The render is alive (a dead pid would settle as failed).
  world.procs.push({ pid: 5000, name: "aerender.exe", commandLine: "aerender.exe" });
  const status = await exporter.status();
  assert.equal(status.state, "running");
  assert.equal(status.comp, "Main Comp");
  assert.equal(status.totalFrames, 4);
});

test("exporter: installPath may be the install folder; a missing aerender refuses clearly", async () => {
  const world = makeWorld();
  world.fs.putFile("C:\\AE\\Support Files\\aerender.exe", "exe");
  const exporter = createVideoExporter(world.deps);
  await exporter.start({ ...REQUEST, installPath: "C:\\AE" });
  assert.equal(world.spawns[0]!.file, "C:\\AE\\Support Files\\aerender.exe");
  const missing = readyWorld();
  missing.fs.files.delete("C:\\AE\\Support Files\\aerender.exe");
  await assert.rejects(
    () => createVideoExporter(missing.deps).start(REQUEST),
    (error: unknown) =>
      error instanceof MotionAgentError &&
      error.detail.code === "UNSUPPORTED" &&
      /aerender\.exe was not found/.test(error.detail.message)
  );
});

test("exporter: a running job refuses a second start, naming comp and progress", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(3), false);
  await assert.rejects(
    () => exporter.start(REQUEST),
    (error: unknown) =>
      error instanceof MotionAgentError &&
      error.detail.code === "AE_BUSY" &&
      error.detail.message.includes("Main Comp") &&
      error.detail.message.includes("3/10")
  );
});

test("exporter: a foreign aerender or AfterFX.com refuses the start", async () => {
  for (const name of ["aerender.exe", "AfterFX.com"]) {
    const world = readyWorld();
    world.procs.push({ pid: 999, name, commandLine: "other render" });
    await assert.rejects(
      () => createVideoExporter(world.deps).start(REQUEST),
      (error: unknown) =>
        error instanceof MotionAgentError &&
        error.detail.code === "AE_BUSY" &&
        error.detail.message.includes(name)
    );
  }
});

test("exporter: success delivers the video and cleans the temp folder", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  world.advance(1000);
  render(world, runningLog(10, true));
  const status = await exporter.status();
  assert.equal(status.state, "done");
  assert.equal(status.output, "C:\\work\\Exports\\Main Comp.mp4");
  assert.equal(status.sizeBytes, 12_345);
  assert.equal(status.percent, 100);
  assert.ok(world.fs.files.has("C:\\work\\Exports\\Main Comp.mp4"));
  assert.deepEqual(world.fs.removedTrees, [tempFolder()]);
  assert.equal(readJob(world).state, "done");
});

test("exporter: a taken name delivers as 'name 2', never overwriting", async () => {
  const world = readyWorld();
  world.fs.putFile("C:\\work\\Exports\\Main Comp.mp4", "old", 1);
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(10, true));
  const status = await exporter.status();
  assert.equal(status.state, "done");
  assert.equal(status.output, "C:\\work\\Exports\\Main Comp 2.mp4");
  assert.equal(world.fs.files.get("C:\\work\\Exports\\Main Comp.mp4")!.text, "old");
});

test("exporter: failure trusts the log, never an exit code", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(
    world,
    "aerender version 26.5.4x3\r\naerender ERROR: No comp was found with the given name.\r\n",
    false
  );
  // The process exited (in reality with exit code 0); the fake has no code at all.
  world.procs.length = 0;
  const status = await exporter.status();
  assert.equal(status.state, "failed");
  assert.equal(status.message, "No comp was found with the given name.");
});

test("exporter: a hang with no output beyond the version line is stopped after 120 s", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, "aerender version 26.5.4x3\r\n", false);
  world.advance(119_000);
  assert.equal((await exporter.status()).state, "running");
  world.advance(2_000);
  const status = await exporter.status();
  assert.equal(status.state, "failed");
  assert.match(status.message!, /did not start/);
  assert.deepEqual(world.killed, [5000]);
});

test("exporter: cancel kills the tree, marks cancelled and cleans up", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(4), false);
  const status = await exporter.cancel();
  assert.equal(status.state, "cancelled");
  assert.deepEqual(world.killed, [5000]);
  assert.deepEqual(world.fs.removedTrees, [tempFolder()]);
});

test("exporter: cancel after the finish delivers instead of cancelling", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(10, true));
  const status = await exporter.cancel();
  assert.equal(status.state, "done");
  assert.equal(status.output, "C:\\work\\Exports\\Main Comp.mp4");
  assert.deepEqual(world.killed, []);
});

test("exporter: a pid reused by another program is never killed", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, "aerender version 26.5.4x3\r\naerender ERROR: crashed.\r\n", false);
  // The aerender pid is gone; another program now holds the same pid.
  world.procs.length = 0;
  world.procs.push({ pid: 5000, name: "chrome.exe", commandLine: "chrome" });
  const status = await exporter.status();
  assert.equal(status.state, "failed");
  assert.deepEqual(world.killed, []);
});

test("exporter: only one process settles at a time; a stale lock is ignored", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(10, true));
  // Another process holds a fresh settle lock.
  world.fs.putFile("C:\\state\\settle.lock", JSON.stringify({ pid: 9999, at: world.now }));
  const other = createVideoExporter({ ...world.deps, pid: 7777 });
  await other.settle();
  assert.equal(readJob(world).state, "running", "the fresh lock blocks settling");
  assert.ok(!world.fs.files.has("C:\\work\\Exports\\Main Comp.mp4"));
  // Older than 30 s: ignored, the job settles.
  world.advance(31_000);
  await other.settle();
  assert.equal(readJob(world).state, "done");
  assert.ok(world.fs.files.has("C:\\work\\Exports\\Main Comp.mp4"));
});

test("exporter: a damaged state file counts as no job", async () => {
  const world = readyWorld();
  world.fs.putFile("C:\\state\\job.json", "{not json");
  const exporter = createVideoExporter(world.deps);
  assert.equal((await exporter.status()).state, "none");
  world.fs.putFile("C:\\state\\job.json", JSON.stringify({ id: 7, state: "running" }));
  assert.equal((await exporter.status()).state, "none");
  const started = await exporter.start(REQUEST);
  assert.equal(started.state, "running");
});

test("exporter: cleanup deletes only this job's files beside the project", async () => {
  const world = readyWorld();
  const logs = "C:\\work\\proj.aep Logs";
  // Existed before the job, with files that must survive.
  world.fs.putFile(logs + "\\AE old.txt", "job-1 but older", 10, 999);
  world.fs.putFile(logs + "\\keep.txt", "unrelated", 10);
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  world.advance(1000);
  // aerender's own log for this job (the output path carries the job id).
  world.fs.putFile(logs + "\\AE 1.txt", "output C:\\tmp\\motion-mcp-exports\\job-1\\video.mp4", 10);
  world.fs.putFile(logs + "\\AE 2.txt", "another job's log", 10);
  world.fs.putFile(logs + "\\notes.txt", "job-1 but not an AE log name", 10);
  render(world, runningLog(10, true));
  const status = await exporter.status();
  assert.equal(status.state, "done");
  const removedLogs = world.fs.removedFiles.filter((file) => file.startsWith(logs));
  assert.deepEqual(removedLogs, [logs + "\\AE 1.txt"]);
  assert.ok(world.fs.files.has(logs + "\\AE old.txt"), "modified before the job started");
  assert.ok(world.fs.files.has(logs + "\\AE 2.txt"), "another job's log");
  assert.ok(world.fs.files.has(logs + "\\notes.txt"), "not an AE *.txt name");
  assert.ok(world.fs.files.has(logs + "\\keep.txt"));
  assert.ok(!world.fs.removedDirs.includes(logs), "the folder existed before the job");
});

test("exporter: a Logs folder created by the render is removed when it empties", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  world.advance(1000);
  const logs = "C:\\work\\proj.aep Logs";
  world.fs.putFile(logs + "\\AE 1.txt", "output C:\\tmp\\motion-mcp-exports\\job-1\\video.mp4", 10);
  render(world, runningLog(10, true));
  assert.equal((await exporter.status()).state, "done");
  const removedLogs = world.fs.removedFiles.filter((file) => file.startsWith(logs));
  assert.deepEqual(removedLogs, [logs + "\\AE 1.txt"]);
  assert.deepEqual(world.fs.removedDirs, [logs]);
});

test("exporter: a copy failure keeps the temp folder and names the finished file", async () => {
  const world = readyWorld();
  world.fs.copyError = Object.assign(new Error("disk full"), { code: "ENOSPC" });
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(10, true));
  const status = await exporter.status();
  assert.equal(status.state, "failed");
  assert.match(status.message!, /disk full/);
  assert.match(status.message!, /C:\\tmp\\motion-mcp-exports\\job-1/);
  assert.deepEqual(world.fs.removedTrees, [], "the finished file stays in the temp folder");
  assert.ok(world.fs.files.has(tempFolder() + "\\video.mp4"));
});

test("exporter: delivery waits for aerender to exit and stops one that lingers", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(10, true), true, true);
  // Still open: the video may be locked or incomplete, so nothing is copied yet.
  assert.equal((await exporter.status()).state, "running");
  assert.equal(world.fs.files.has("C:\\work\\Exports\\Main Comp.mp4"), false);
  world.advance(21_000);
  const status = await exporter.status();
  assert.equal(status.state, "done");
  assert.deepEqual(world.killed, [5000]);
  assert.equal(readJob(world).pid, 0);
});

test("exporter: a cancel of a finished, still open render delivers it", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(10, true), true, true);
  assert.equal((await exporter.cancel()).state, "done");
  assert.deepEqual(world.killed, [5000]);
});

test("exporter: a cancel waits for the process that holds the lock", async () => {
  let world: FakeWorld | undefined;
  let naps = 0;
  world = readyWorld({
    sleep: async () => {
      naps += 1;
      if (naps === 3) world!.fs.files.delete("C:\\state\\settle.lock");
    }
  });
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(4), false);
  world.fs.putFile("C:\\state\\settle.lock", JSON.stringify({ pid: 9999, at: world.now }));
  assert.equal((await exporter.cancel()).state, "cancelled");
  assert.equal(naps, 3);
  assert.deepEqual(world.killed, [5000]);
});

test("exporter: a cancel that cannot look for the renderer says so, and keeps the job", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(4), false);
  await exporter.status();
  world.deps.processes = async () => {
    throw new Error("scan failed");
  };
  await assert.rejects(() => exporter.cancel(), /could not be stopped/);
  assert.equal(readJob(world).state, "running");
});

test("exporter: polling scans the processes at most every 15 s, and never when idle", async () => {
  const world = readyWorld();
  let scans = 0;
  world.deps.processes = async () => {
    scans += 1;
    return world.procs;
  };
  const exporter = createVideoExporter(world.deps);
  await exporter.status();
  assert.equal(scans, 0);
  await exporter.start(REQUEST);
  render(world, runningLog(2), false);
  scans = 0;
  for (let i = 0; i < 10; i += 1) {
    await exporter.status();
    world.advance(1_000);
  }
  assert.equal(scans, 1);
  world.advance(6_000);
  await exporter.status();
  assert.equal(scans, 2);
});

test("exporter: a long copy keeps its lock, so no second process delivers again", async () => {
  const world = readyWorld();
  const first = createVideoExporter(world.deps);
  const second = createVideoExporter(world.deps);
  await first.start(REQUEST);
  render(world, runningLog(10, true));
  const copy = world.fs.copyExclusive.bind(world.fs);
  let copies = 0;
  world.fs.copyExclusive = async (from, to) => {
    copies += 1;
    for (let i = 0; i < 6; i += 1) {
      world.advance(10_000);
      for (const tick of world.timers.slice(1)) tick();
      await second.settle();
    }
    await copy(from, to);
  };
  assert.equal((await first.status()).state, "done");
  assert.equal(copies, 1);
});

test("exporter: a failing tick is retried, never an unhandled rejection", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  render(world, runningLog(10, true));
  const rename = world.fs.rename.bind(world.fs);
  world.fs.rename = async () => {
    throw Object.assign(new Error("EPERM"), { code: "EPERM" });
  };
  world.timers[0]!();
  await world.flush();
  assert.equal(readJob(world).state, "running");
  world.fs.rename = rename;
  world.timers[0]!();
  await world.flush();
  assert.equal(readJob(world).state, "done");
});

test("exporter: an existing folder may have a dot in its name", async () => {
  const world = readyWorld();
  world.fs.mkdirs("C:\\work\\Project v1.2");
  const exporter = createVideoExporter(world.deps);
  const started = await exporter.start({ ...REQUEST, destination: "C:\\work\\Project v1.2" });
  assert.equal(started.folder, "C:\\work\\Project v1.2");
});

test("exporter: remainingSeconds appears only after 5 frames", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  world.advance(5000);
  render(world, runningLog(3), false);
  const early = await exporter.status();
  assert.equal(early.state, "running");
  assert.equal(early.remainingSeconds, undefined);
  world.advance(5000);
  render(world, runningLog(6), false);
  const later = await exporter.status();
  // 6 frames in the 5 s since the first frame was seen: 4 left at 1.2 f/s.
  assert.equal(later.remainingSeconds, 3);
  assert.equal(later.framesDone, 6);
  assert.equal(later.percent, 60);
});

test("exporter: the start lock guards two servers starting at the same moment", async () => {
  const world = readyWorld();
  world.fs.putFile("C:\\state\\start.lock", JSON.stringify({ pid: 9999, at: world.now }));
  const exporter = createVideoExporter(world.deps);
  await assert.rejects(
    () => exporter.start(REQUEST),
    (error: unknown) => error instanceof MotionAgentError && error.detail.code === "AE_BUSY"
  );
  world.advance(31_000);
  assert.equal((await exporter.start(REQUEST)).state, "running");
});

test("exporter: a caller-named folder must exist; a .mp4 path names the file", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await assert.rejects(
    () => exporter.start({ ...REQUEST, destination: "C:\\nope" }),
    (error: unknown) =>
      error instanceof MotionAgentError &&
      error.detail.code === "INVALID_VALUE" &&
      /does not exist/.test(error.detail.message)
  );
  world.fs.mkdirs("C:\\out");
  await exporter.start({ ...REQUEST, destination: "C:\\out\\clip.mp4" });
  render(world, runningLog(10, true));
  const status = await exporter.status();
  assert.equal(status.output, "C:\\out\\clip.mp4");
});

test("exporter: the temp folder is deleted only as a direct child of the exports root", async () => {
  const world = readyWorld();
  const exporter = createVideoExporter(world.deps);
  await exporter.start(REQUEST);
  // A damaged state points the temp folder outside the exports root.
  const job = readJob(world);
  job.tempFolder = "C:\\tmp\\motion-mcp-exports\\..\\victim";
  world.fs.putFile("C:\\state\\job.json", JSON.stringify(job));
  world.fs.putFile("C:\\tmp\\victim\\keep.mp4", "user file", 10);
  render(world, runningLog(10, true));
  world.fs.putFile(tempFolder() + "\\video.mp4", "video", 10);
  await exporter.status();
  assert.ok(world.fs.files.has("C:\\tmp\\victim\\keep.mp4"), "never delete outside the root");
  assert.ok(!world.fs.removedTrees.includes("C:\\tmp\\victim"));
});
