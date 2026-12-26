import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostResult } from "@motion-mcp/contracts";
import { errorResult, agentError } from "@motion-mcp/contracts";
import { createProbeGate, type TimerHandle } from "../../../apps/ae-panel/src/ui/connect-probe";

// Manual timers: each entry is fired by hand so the probe's time limit and
// late answers are tested without waiting.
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
    }
  };
}

const okResult = (id: string): HostResult => ({
  schemaVersion: 1,
  status: "ok",
  requestId: id,
  data: {},
  createdLayerIds: [],
  changedLayerIds: [],
  warnings: [],
  durationMs: 0
});

test("one probe in flight at most; an answer clears the gate and its timer", async () => {
  const timers = fakeTimers();
  const answers: (HostResult | undefined)[] = [];
  let timeouts = 0;
  const gate = createProbeGate({
    timeoutMs: 20_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onTimeout: () => timeouts++,
    onAnswer: (result) => answers.push(result)
  });
  let resolveProbe: (result: HostResult) => void = () => undefined;
  const probe = new Promise<HostResult>((resolve) => {
    resolveProbe = resolve;
  });
  assert.equal(gate.start(probe), true);
  assert.equal(gate.inFlight, true);
  assert.equal(gate.start(Promise.resolve(okResult("second"))), false);
  assert.equal(timers.entries[0]!.ms, 20_000);
  resolveProbe(okResult("first"));
  await probe;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    answers.map((result) => result?.requestId),
    ["first"]
  );
  assert.equal(gate.inFlight, false);
  assert.equal(timeouts, 0);
  assert.equal(timers.entries[0]!.cleared, true);
});

// A manual gate: probes are answered by hand, in any order.
function manualGate() {
  const timers = fakeTimers();
  const answers: (string | undefined)[] = [];
  const state = { timeouts: 0 };
  const gate = createProbeGate({
    timeoutMs: 20_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onTimeout: () => state.timeouts++,
    onAnswer: (result) => answers.push(result?.requestId)
  });
  const probe = (id: string) => {
    let answer: () => void = () => undefined;
    const promise = new Promise<HostResult>((resolve) => {
      answer = () => resolve(okResult(id));
    });
    const started = gate.start(promise);
    return {
      started,
      answer: async () => {
        answer();
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
  };
  return { gate, timers, answers, state, probe };
}

test("a timed-out probe lets the next reconnect ask again", async () => {
  const { gate, timers, answers, state, probe } = manualGate();
  // The first callback is lost for good: only a new probe can recover.
  probe("lost");
  timers.fireLast();
  assert.equal(state.timeouts, 1);
  assert.equal(gate.inFlight, false);
  const second = probe("second");
  assert.equal(second.started, true);
  await second.answer();
  assert.deepEqual(answers, ["second"]);
  assert.equal(gate.inFlight, false);
});

test("a late answer counts once and drops the other outstanding probes", async () => {
  const { gate, timers, answers, state, probe } = manualGate();
  const first = probe("late");
  timers.fireLast();
  const second = probe("second");
  await first.answer();
  assert.deepEqual(answers, ["late"]);
  assert.equal(gate.inFlight, false);
  assert.equal(timers.entries[1]!.cleared, true, "the second probe's timer is gone");
  await second.answer();
  assert.deepEqual(answers, ["late"], "one connection, not two");
  assert.equal(state.timeouts, 1);
});

test("cancel ignores a late answer and clears the timer", async () => {
  const timers = fakeTimers();
  const answers: (HostResult | undefined)[] = [];
  const gate = createProbeGate({
    timeoutMs: 20_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onTimeout: () => undefined,
    onAnswer: (result) => answers.push(result)
  });
  let resolveProbe: (result: HostResult) => void = () => undefined;
  const probe = new Promise<HostResult>((resolve) => {
    resolveProbe = resolve;
  });
  gate.start(probe);
  gate.cancel();
  assert.equal(gate.inFlight, false);
  assert.equal(timers.entries[0]!.cleared, true);
  resolveProbe(okResult("late"));
  await probe;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(answers, []);
});

test("a probe that fails to run answers undefined", async () => {
  const timers = fakeTimers();
  const answers: (HostResult | undefined)[] = [];
  const gate = createProbeGate({
    timeoutMs: 20_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onTimeout: () => undefined,
    onAnswer: (result) => answers.push(result)
  });
  gate.start(Promise.reject(new Error("no CEP Node")));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(answers, [undefined]);
  assert.equal(gate.inFlight, false);
});

test("an error result is an answer like any other", async () => {
  const timers = fakeTimers();
  const answers: (HostResult | undefined)[] = [];
  const gate = createProbeGate({
    timeoutMs: 20_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onTimeout: () => undefined,
    onAnswer: (result) => answers.push(result)
  });
  const failure = errorResult("probe", agentError("UNSUPPORTED", "AE host module is not loaded."));
  gate.start(Promise.resolve(failure));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answers[0]?.status, "error");
  assert.equal(answers[0]?.error?.code, "UNSUPPORTED");
});
