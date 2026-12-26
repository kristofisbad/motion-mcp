// Background retry for the panel's loopback MCP HTTP endpoint. A busy port
// (another After Effects or app holds it) must not leave the endpoint down
// until the panel is reopened: while the panel is connected, the start is
// retried with a doubling delay. The bridge connection is never touched, and
// the attempt itself keeps the rule that nothing is sent to a port another
// program holds (ensureMcpHttp refuses EADDRINUSE without the token).
import type { TimerHandle } from "./connect-probe";

export type { TimerHandle };

export interface McpHttpRetry {
  readonly running: boolean;
  start(): void;
  stop(): void;
}

export function createMcpHttpRetry(deps: {
  firstDelayMs: number;
  maxDelayMs: number;
  setTimer: (fn: () => void, ms: number) => TimerHandle;
  clearTimer: (handle: TimerHandle) => void;
  /** Resolves true when the endpoint is up; false (or a rejection) retries. */
  attempt: () => Promise<boolean>;
}): McpHttpRetry {
  let timer: TimerHandle | undefined;
  let delay = deps.firstDelayMs;
  let running = false;
  let generation = 0;
  const schedule = () => {
    const mine = generation;
    timer = deps.setTimer(() => {
      timer = undefined;
      void deps.attempt().then(
        (ok) => {
          if (!running || generation !== mine) return;
          if (ok) {
            running = false;
            return;
          }
          delay = Math.min(delay * 2, deps.maxDelayMs);
          schedule();
        },
        () => {
          if (!running || generation !== mine) return;
          delay = Math.min(delay * 2, deps.maxDelayMs);
          schedule();
        }
      );
    }, delay);
  };
  return {
    get running() {
      return running;
    },
    start() {
      if (running) return;
      running = true;
      generation += 1;
      delay = deps.firstDelayMs;
      schedule();
    },
    stop() {
      running = false;
      generation += 1;
      if (timer !== undefined) {
        deps.clearTimer(timer);
        timer = undefined;
      }
    }
  };
}
