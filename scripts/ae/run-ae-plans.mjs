import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { build } from "esbuild";
import { requireRunningAe, withAeSession } from "./ae-session.mjs";

const root = resolve(import.meta.dirname, "../..");
if (process.argv.slice(2).length !== 1 || process.argv[2] !== "--owner-ready")
  throw new Error(
    "Owner consent is required. Once the owner says ready, pass --owner-ready; do not ask again or require an empty/unsaved project. Tests use only owned scratch comps and never reset, save or close the project."
  );
if (process.platform === "win32")
  throw new Error("Run from WSL with the linked ae-extendscript-wsl skill.");
const runner = resolve(root, ".agents/skills/ae-extendscript-wsl/scripts/run-ae-selftest.mjs");
const harnesses = [
  "CompiledPlans-SelfTest.jsx",
  "CompiledResources-SelfTest.jsx",
  "CompiledGeometry-SelfTest.jsx",
  "CompiledTiming-SelfTest.jsx",
  "CompiledDuplicate-SelfTest.jsx",
  "CompiledVectorStyle-SelfTest.jsx",
  "CompiledComposition-SelfTest.jsx",
  "CompiledRetime-SelfTest.jsx",
  "CompiledEffects-SelfTest.jsx",
  "CompiledSwitches-SelfTest.jsx",
  "CompiledShapeText-SelfTest.jsx",
  "CompiledSceneEffects-SelfTest.jsx",
  "CompiledLayerInfo-SelfTest.jsx",
  "CompiledLayerStyles-SelfTest.jsx",
  "CompiledMeasureAnchorParent-SelfTest.jsx",
  "CompiledCopyAnimationEffects-SelfTest.jsx",
  "CompiledRenderPreview-SelfTest.jsx",
  "CompiledExpressionsPresets-SelfTest.jsx",
  "CompiledRecolorFitFont-SelfTest.jsx",
  "CompiledCreateImageLike-SelfTest.jsx",
  "CompiledPlaceComp-SelfTest.jsx",
  "CompiledLayerSwitches-SelfTest.jsx",
  "CompiledMasks-SelfTest.jsx",
  "CompiledAlign-SelfTest.jsx",
  "CompiledProjectHousekeeping-SelfTest.jsx",
  "CompiledCompSettings-SelfTest.jsx",
  "CompiledShapeModifiers-SelfTest.jsx",
  "CompiledTransformControl-SelfTest.jsx",
  "CompiledThreeDLayers-SelfTest.jsx",
  "CompiledCamerasLights-SelfTest.jsx",
  "CompiledTextAnimators-SelfTest.jsx",
  "CompiledTimeOps-SelfTest.jsx",
  "CompiledDashKeys-SelfTest.jsx",
  "CompiledImport-SelfTest.jsx",
  "CompiledConvertShapes-SelfTest.jsx",
  "CompiledShapeGeometry-SelfTest.jsx",
  "CompiledGradients-SelfTest.jsx",
  "CompiledFieldReport2-SelfTest.jsx",
  "CompiledMotionChecks-SelfTest.jsx",
  "CompiledMotionStyle-SelfTest.jsx",
  "CompiledFixes010-SelfTest.jsx",
  "CompiledDuplicateComp-SelfTest.jsx",
  "CompiledProjectCheck-SelfTest.jsx"
];
if (!existsSync(runner) || !existsSync(resolve(root, "dist/ae-panel/jsx/host.jsx")))
  throw new Error("Build first and link the required ae-extendscript-wsl skill.");
const ae = requireRunningAe();
let review;
try {
  await withAeSession("motion-mcp-compiled-plans", async (session) => {
    await mkdir(resolve(root, ".local/stage-2"), { recursive: true });
    // The Retime harness writes its evidence here; ExtendScript creates no folders.
    await mkdir(resolve(root, ".local/stage-4"), { recursive: true });
    await build({
      entryPoints: [resolve(root, "scripts/ae/compile-ae-plans.ts")],
      bundle: true,
      platform: "node",
      target: "node22",
      format: "cjs",
      outfile: resolve(root, ".local/stage-2/compile-fixtures.cjs")
    });
    const generated = spawnSync(
      process.execPath,
      [resolve(root, ".local/stage-2/compile-fixtures.cjs")],
      { cwd: root, encoding: "utf8" }
    );
    if (generated.error) throw generated.error;
    if (generated.status !== 0)
      throw new Error(
        "Compiler fixture preparation failed before any AE dispatch: " + generated.stderr
      );
    review = {
      owner: session.owner,
      leasePath: resolve(
        session.temp.leaseRoot ?? session.temp.wsl,
        "figma-to-ae-auto-session.lock"
      ),
      aePid: ae.pid,
      harnesses,
      phase: "dispatching",
      knownHostCompletion: false,
      noHostRequestInFlight: false,
      leaseReleased: false
    };
    await writeFile(
      resolve(root, ".local/stage-2/native-session.json"),
      JSON.stringify(review, null, 2) + "\n"
    );
    const ownerFile = resolve(root, ".local/stage-2/selftest-owner.json");
    await writeFile(ownerFile, JSON.stringify(session.owner) + "\n");
    session.markLaunched();
    const result = spawnSync(
      process.execPath,
      [
        runner,
        "--lease-owner",
        ownerFile,
        "--timeout",
        "180",
        ...harnesses.map((name) => resolve(root, ".local/stage-2", name))
      ],
      { cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024 }
    );
    const output = (result.stdout ?? "") + (result.stderr ?? "");
    await writeFile(resolve(root, ".local/stage-2/native-last.log"), output);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (
      harnesses.every((name) =>
        new RegExp(
          "^(PASS|FAIL) " + name.replace(/\./g, "\\.") + ": \\d+ passed, \\d+ failed; AE ",
          "m"
        ).test(output)
      ) &&
      !output.includes("Stopping: an AE request may still be running")
    ) {
      session.confirmComplete();
      review.phase = "native-report-complete";
      review.knownHostCompletion = true;
      review.noHostRequestInFlight = true;
    }
    if (result.error) throw result.error;
    if (!session.canClean)
      throw new Error(
        "No trusted native completion report. Shared lease retained; stop desktop tests."
      );
    if (result.status !== 0)
      throw new Error(
        "Native compiled-plan suite completed with failures; inspect .local/stage-2/native-last.log."
      );
  });
} finally {
  if (review) {
    // withAeSession's finally has finished; absence now confirms its exact
    // release, never permits adopting or expiring a retained reservation.
    review.leaseReleased = review.knownHostCompletion && !existsSync(review.leasePath);
    if (review.leaseReleased) review.phase = "native-complete-and-lease-released";
    await writeFile(
      resolve(root, ".local/stage-2/native-session.json"),
      JSON.stringify(review, null, 2) + "\n"
    );
  }
}
