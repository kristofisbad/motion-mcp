// Fail fast when an After Effects modal dialog blocks host calls: a request would
// otherwise wait out the whole 30 s timeout and the owner would see nothing. Not
// every dialog blocks them (AE 26.5.4: New Composition does not); then requests
// simply go through and nothing is reported. This PlanHost wrapper watches
// read-only requests
// (HOST_CONTRACT `mutates: false`): when the reply has not come after
// firstScanMs it scans for open dialogs, repeating every repeatMs after the
// previous scan ended (never two at once), and rejects at once with the
// dialog's text when a scan finds one while the request is still pending.
//
// Mutating requests are NEVER cut short: a queued plan could still run after
// the dialog closes, so they keep the full timeout and the server's later
// explanation. A plan always makes read calls first (capturePlanContext,
// captureProjectContext, buildScene's font list), so a dialog that is already
// open stops the plan before any applyBatch request reaches the host.
import {
  HOST_CONTRACT,
  agentError,
  type AgentError,
  type HostReply,
  type HostRequest
} from "@motion-mcp/contracts";
import type { AeDialog } from "./ae-dialogs";
import { MotionAgentError } from "./errors";
import type { PlanHost } from "./plan-executor";

/** aeDetail prefix marking an error that already names an open AE dialog. */
export const DIALOG_DETAIL_PREFIX = "AE dialog open: ";

export interface DialogWatchOptions {
  /** Scan when the reply has not come after this long (default 2500 ms). */
  firstScanMs?: number;
  /** Wait this long after a scan ends before scanning again (default 5000 ms). */
  repeatMs?: number;
}

/** True when the error already carries the dialog text (watch or explainDialog). */
export function isDialogError(error: AgentError): boolean {
  return error.aeDetail?.startsWith(DIALOG_DETAIL_PREFIX) === true;
}

function dialogRejection(dialogs: AeDialog[]): MotionAgentError {
  const said = dialogs.map((dialog) => JSON.stringify(dialog.text)).join("; ");
  return new MotionAgentError(
    agentError("AE_BUSY", "After Effects is showing a dialog: " + said, {
      retryable: true,
      aeDetail: (DIALOG_DETAIL_PREFIX + said).slice(0, 1024),
      hint: "Nothing was changed by this call. The owner must close the dialog in After Effects; then retry."
    })
  );
}

export function withDialogWatch(
  host: PlanHost,
  scan: () => Promise<AeDialog[]>,
  options: DialogWatchOptions = {}
): PlanHost {
  const firstScanMs = options.firstScanMs ?? 2500;
  const repeatMs = options.repeatMs ?? 5000;
  function request(
    input: HostRequest,
    hostSessionId?: string,
    timeoutMs?: number
  ): Promise<HostReply> {
    // Mutating calls are never cut short (see the header comment).
    if (HOST_CONTRACT.methods[input.method].mutates)
      return host.request(input, hostSessionId, timeoutMs);
    return new Promise<HostReply>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const clearTimer = (): void => {
        if (timer === undefined) return;
        clearTimeout(timer);
        timer = undefined;
      };
      const settle = (complete: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimer();
        complete();
      };
      // The host call keeps running after a dialog rejection; its late reply or
      // error is dropped here, so it never surfaces as an unhandled rejection.
      host.request(input, hostSessionId, timeoutMs).then(
        (reply) => settle(() => resolve(reply)),
        (error: unknown) => settle(() => reject(error))
      );
      const scanOnce = async (): Promise<void> => {
        if (settled) return;
        let dialogs: AeDialog[] = [];
        try {
          dialogs = await scan();
        } catch {
          // A scan that throws counts as "no dialog".
        }
        // A reply that arrived during the scan wins; only a still-pending
        // request is rejected. The next scan is scheduled only from here, after
        // this one ended, so two scans never overlap.
        if (settled) return;
        if (dialogs.length === 0) {
          schedule(repeatMs);
          return;
        }
        settle(() => reject(dialogRejection(dialogs)));
      };
      const schedule = (ms: number): void => {
        timer = setTimeout(() => {
          timer = undefined;
          void scanOnce();
        }, ms);
        // A watch timer must not keep the process alive; browser bundles have
        // no unref, hence the cast.
        (timer as unknown as { unref?: () => void }).unref?.();
      };
      schedule(firstScanMs);
    });
  }
  return {
    request,
    ...(host.cancelMutation === undefined ? {} : { cancelMutation: host.cancelMutation.bind(host) })
  };
}
