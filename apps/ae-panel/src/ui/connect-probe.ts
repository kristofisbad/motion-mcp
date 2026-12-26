// The panel's status probe gate. The probe is the read-only question "is
// After Effects there?"; unlike real host calls (host-call.ts keeps no
// timeout, freeing the in-host fence early is unsafe) it carries a time
// limit, because a lost callback must not pin the panel on "Connecting…"
// until it is reopened.
//
// One live probe at a time. A timed-out probe opens the gate, so the next
// reconnect asks again; asking twice is harmless for a read-only status. The
// first answer of any outstanding probe counts and drops the others. cancel()
// (page unload) ignores every late answer.
import type { HostResult } from "@motion-mcp/contracts";

export type TimerHandle = ReturnType<typeof setTimeout>;

export interface ProbeGate {
  readonly inFlight: boolean;
  /** False while a probe is unanswered and within its time limit. */
  start(probe: Promise<HostResult | undefined>): boolean;
  cancel(): void;
}

export function createProbeGate(deps: {
  timeoutMs: number;
  setTimer: (fn: () => void, ms: number) => TimerHandle;
  clearTimer: (handle: TimerHandle) => void;
  onTimeout: () => void;
  onAnswer: (result: HostResult | undefined) => void;
}): ProbeGate {
  interface Probe {
    timer: TimerHandle;
  }
  let live: Probe | undefined;
  // Every unanswered probe since the last answer, timed-out ones included.
  let outstanding = new Set<Probe>();
  const drop = () => {
    for (const probe of outstanding) deps.clearTimer(probe.timer);
    outstanding = new Set();
    live = undefined;
  };
  const settle = (probe: Probe, result: HostResult | undefined) => {
    if (!outstanding.has(probe)) return;
    drop();
    deps.onAnswer(result);
  };
  return {
    get inFlight() {
      return live !== undefined;
    },
    start(answer) {
      if (live !== undefined) return false;
      const probe: Probe = {
        timer: deps.setTimer(() => {
          if (live !== probe) return;
          live = undefined;
          deps.onTimeout();
        }, deps.timeoutMs)
      };
      live = probe;
      outstanding.add(probe);
      void answer.then(
        (result) => settle(probe, result),
        () => settle(probe, undefined)
      );
      return true;
    },
    cancel: drop
  };
}
