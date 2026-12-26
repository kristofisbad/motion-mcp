import assert from "node:assert/strict";
import { test } from "node:test";
import { createMcpHttpRetry, type TimerHandle } from "../../../apps/ae-panel/src/ui/mcp-http-retry";

function fakeTimers() {
  const entries: { id: number; fn: () => void; ms: number; cleared: boolean }[] = [];
  let nextId = 1;
  return {
    entries,
    setTimer: (fn: () => void, ms: number): TimerHandle => {
      const id = nextId++;
      entries.push({ id, fn, ms, cleared: false });
      return id as unknown as TimerHandle;
    },
    clearTimer: (handle: TimerHandle) => {
      const entry = entries.find((item) => item.id === (handle as unknown as number));
      if (entry) entry.cleared = true;
    },
    fireLast: () => {
      const entry = entries[entries.length - 1];
      assert.ok(entry && !entry.cleared, "a live timer exists");
      entry.cleared = true;
      entry.fn();
    },
    liveCount: () => entries.filter((entry) => !entry.cleared).length
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a busy MCP HTTP port is retried with a doubling delay up to the cap", async () => {
  const timers = fakeTimers();
  const delays: number[] = [];
  let attempts = 0;
  const retry = createMcpHttpRetry({
    firstDelayMs: 10_000,
    maxDelayMs: 60_000,
    setTimer: (fn, ms) => {
      delays.push(ms);
      return timers.setTimer(fn, ms);
    },
    clearTimer: timers.clearTimer,
    attempt: async () => {
      attempts++;
      return false;
    }
  });
  retry.start();
  assert.equal(retry.running, true);
  assert.deepEqual(delays, [10_000]);
  for (let index = 0; index < 5; index++) {
    timers.fireLast();
    await settle();
  }
  assert.deepEqual(delays, [10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
  assert.equal(attempts, 5);
  assert.equal(retry.running, true);
});

test("success stops the retry loop", async () => {
  const timers = fakeTimers();
  let attempts = 0;
  const retry = createMcpHttpRetry({
    firstDelayMs: 10_000,
    maxDelayMs: 60_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    attempt: async () => {
      attempts++;
      return attempts === 2;
    }
  });
  retry.start();
  timers.fireLast();
  await settle();
  assert.equal(retry.running, true);
  timers.fireLast();
  await settle();
  assert.equal(retry.running, false);
  assert.equal(timers.liveCount(), 0);
  assert.equal(attempts, 2);
});

test("stop clears the timer and a late attempt result changes nothing", async () => {
  const timers = fakeTimers();
  let finish: (ok: boolean) => void = () => undefined;
  const retry = createMcpHttpRetry({
    firstDelayMs: 10_000,
    maxDelayMs: 60_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    attempt: () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  });
  retry.start();
  timers.fireLast();
  retry.stop();
  assert.equal(retry.running, false);
  assert.equal(timers.entries[0]!.cleared, true);
  finish(false);
  await settle();
  assert.equal(timers.liveCount(), 0, "no new timer after stop");
  assert.equal(retry.running, false);
});

test("starting twice runs one loop", () => {
  const timers = fakeTimers();
  const retry = createMcpHttpRetry({
    firstDelayMs: 10_000,
    maxDelayMs: 60_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    attempt: async () => false
  });
  retry.start();
  retry.start();
  assert.equal(timers.entries.length, 1);
});

test("a rejected attempt keeps the loop alive", async () => {
  const timers = fakeTimers();
  let attempts = 0;
  const retry = createMcpHttpRetry({
    firstDelayMs: 10_000,
    maxDelayMs: 60_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    attempt: async () => {
      attempts++;
      throw new Error("port busy");
    }
  });
  retry.start();
  timers.fireLast();
  await settle();
  assert.equal(attempts, 1);
  assert.equal(retry.running, true);
  assert.equal(timers.liveCount(), 1);
});
