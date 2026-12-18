import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  BOOT_ORCHESTRATOR_STATUS,
  BOOT_STAGE_STATUS,
  createBootOrchestrator,
} from "../src/app/boot-orchestrator.mjs";
import { createHudPresenter } from "../src/app/hud-presenter.mjs";

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("L5 app/boot-orchestrator contract", () => {
  it("executes DAG stages in topological order with maximum concurrency and records timings", async () => {
    let clock = 100;
    const boot = createBootOrchestrator({ now: () => clock });

    const bGate = createDeferred();
    const cGate = createDeferred();
    const timeline = [];
    let bRunningWhenCStarted = false;

    // Register out of topological order to prove zero hardcoded order assumption.
    boot.registerStage("D", {
      dependsOn: ["B", "C"],
      run: ({ results }) => {
        clock += 5;
        timeline.push("D:run");
        return `${results.B}+${results.C}`;
      },
    });
    boot.registerStage("B", {
      dependsOn: ["A"],
      run: async ({ results }) => {
        timeline.push("B:start");
        await bGate.promise;
        clock += 15;
        timeline.push("B:end");
        return `${results.A}-B`;
      },
    });
    boot.registerStage("C", {
      dependsOn: ["A"],
      run: async ({ results }) => {
        timeline.push("C:start");
        bRunningWhenCStarted = boot.getSnapshot().stages.B.status === BOOT_STAGE_STATUS.RUNNING;
        await cGate.promise;
        clock += 10;
        timeline.push("C:end");
        return `${results.A}-C`;
      },
    });
    boot.registerStage("A", {
      run: () => {
        clock += 20;
        timeline.push("A:run");
        return "root";
      },
    });

    const runPromise = boot.runAll({ env: "headless" });

    // Wait microtasks until B and C have both started concurrently.
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(bRunningWhenCStarted, true, "B and C must run concurrently once A completes");
    assert.equal(boot.getSnapshot().stages.D.status, BOOT_STAGE_STATUS.PENDING);

    cGate.resolve();
    bGate.resolve();

    const summary = await runPromise;
    assert.equal(summary.ok, true);
    assert.equal(summary.degraded, false);
    assert.equal(summary.status, BOOT_ORCHESTRATOR_STATUS.READY);
    assert.equal(summary.results.D, "root-B+root-C");
    assert.equal(summary.stages.A.status, BOOT_STAGE_STATUS.DONE);
    assert.equal(summary.stages.A.durationMs, 20);
    assert.equal(summary.stages.D.durationMs, 5);
    assert.equal(summary.totalDurationMs, 50);
    assert.equal(timeline[0], "A:run");
    assert.equal(timeline[timeline.length - 1], "D:run");
    boot.dispose();
  });

  it("enforces strict single-run idempotency across concurrent and repeated runAll calls", async () => {
    const boot = createBootOrchestrator();
    const counts = { init: 0, ready: 0 };
    const gate = createDeferred();

    boot.registerStage("init", {
      run: async () => {
        counts.init += 1;
        await gate.promise;
        return 42;
      },
    });
    boot.registerStage("ready", {
      dependsOn: ["init"],
      run: ({ results }) => {
        counts.ready += 1;
        return results.init * 2;
      },
    });

    const p1 = boot.runAll();
    const p2 = boot.runAll();
    assert.equal(p1, p2, "in-flight runAll() must return the same promise");

    gate.resolve();
    const r1 = await p1;
    const r2 = await p2;
    const r3 = await boot.runAll();

    assert.equal(counts.init, 1);
    assert.equal(counts.ready, 1);
    assert.equal(r1, r2);
    assert.equal(r2, r3);
    assert.equal(r3.results.ready, 84);
    assert.equal(r3.stages.init.runs, 1);
    assert.equal(r3.stages.ready.runs, 1);
    boot.dispose();
  });

  it("detects direct self-cycles, multi-node dependency cycles, and missing dependencies", () => {
    // 1. Self cycle
    const selfLoop = createBootOrchestrator();
    selfLoop.registerStage("solo", { dependsOn: ["solo"], run: () => {} });
    assert.throws(
      () => selfLoop.runAll(),
      (err) => err?.code === "BOOT_DEPENDENCY_CYCLE"
    );

    // 2. 3-node cycle A -> B -> C -> A
    const ring = createBootOrchestrator();
    ring.registerStage("A", { dependsOn: ["C"], run: () => {} });
    ring.registerStage("B", { dependsOn: ["A"], run: () => {} });
    ring.registerStage("C", { dependsOn: ["B"], run: () => {} });
    assert.throws(
      () => ring.runAll(),
      (err) => err?.code === "BOOT_DEPENDENCY_CYCLE" && Array.isArray(err.details)
    );

    // 3. Missing dependency
    const missing = createBootOrchestrator();
    missing.registerStage("render", { dependsOn: ["nonexistent"], run: () => {} });
    assert.throws(
      () => missing.runAll(),
      (err) => err?.code === "BOOT_MISSING_DEPENDENCY"
    );
  });

  it("blocks downstream stages when a critical stage fails while allowing independent branches", async () => {
    const boot = createBootOrchestrator();
    let downstreamRan = false;
    let leafRan = false;
    let independentRan = false;

    boot.registerStage("core-fail", {
      critical: true,
      run: () => {
        throw new Error("boom");
      },
    });
    boot.registerStage("downstream", {
      dependsOn: ["core-fail"],
      run: () => {
        downstreamRan = true;
      },
    });
    boot.registerStage("leaf", {
      dependsOn: ["downstream"],
      run: () => {
        leafRan = true;
      },
    });
    boot.registerStage("independent", {
      critical: true,
      run: () => {
        independentRan = true;
        return "ok";
      },
    });

    const summary = await boot.runAll();
    assert.equal(summary.ok, false);
    assert.equal(summary.status, BOOT_ORCHESTRATOR_STATUS.FAILED);
    assert.deepEqual(summary.failedCritical, ["core-fail"]);
    assert.equal(summary.stages["core-fail"].status, BOOT_STAGE_STATUS.FAILED);
    assert.equal(summary.stages.downstream.status, BOOT_STAGE_STATUS.SKIPPED);
    assert.deepEqual(summary.stages.downstream.blockedBy, ["core-fail"]);
    assert.equal(summary.stages.leaf.status, BOOT_STAGE_STATUS.SKIPPED);
    assert.deepEqual(summary.stages.leaf.blockedBy, ["downstream"]);
    assert.equal(downstreamRan, false);
    assert.equal(leafRan, false);
    assert.equal(independentRan, true);
    assert.equal(summary.stages.independent.status, BOOT_STAGE_STATUS.DONE);
    boot.dispose();
  });

  it("degrades gracefully when a non-critical stage fails without blocking downstream or main boot", async () => {
    const boot = createBootOrchestrator();
    let consumerRan = false;

    boot.registerStage("optional-telemetry", {
      critical: false,
      run: async () => {
        throw new Error("telemetry offline");
      },
    });
    boot.registerStage("hud-mount", {
      dependsOn: ["optional-telemetry"],
      critical: true,
      run: ({ results }) => {
        consumerRan = true;
        return results["optional-telemetry"] ?? "fallback";
      },
    });

    const summary = await boot.runAll();
    assert.equal(summary.ok, true);
    assert.equal(summary.degraded, true);
    assert.equal(summary.status, BOOT_ORCHESTRATOR_STATUS.DEGRADED);
    assert.deepEqual(summary.degradedStages, ["optional-telemetry"]);
    assert.equal(summary.stages["optional-telemetry"].status, BOOT_STAGE_STATUS.FAILED);
    assert.equal(summary.stages["optional-telemetry"].degraded, true);
    assert.equal(consumerRan, true);
    assert.equal(summary.stages["hud-mount"].status, BOOT_STAGE_STATUS.DONE);
    assert.equal(summary.results["hud-mount"], "fallback");
    boot.dispose();
  });

  it("handles stage timeouts cleanly and rejects new registrations after dispose", async () => {
    const boot = createBootOrchestrator();
    boot.registerStage("slow-optional", {
      critical: false,
      timeoutMs: 25,
      run: () => new Promise(() => {}),
    });

    const summary = await boot.runAll();
    assert.equal(summary.ok, true);
    assert.equal(summary.degraded, true);
    assert.equal(summary.stages["slow-optional"].status, BOOT_STAGE_STATUS.FAILED);
    assert.equal(summary.stages["slow-optional"].error.code, "BOOT_STAGE_TIMEOUT");

    boot.dispose();
    boot.dispose(); // idempotent
    assert.equal(boot.getSnapshot().disposed, true);
    assert.throws(
      () => boot.registerStage("late", { run: () => {} }),
      (err) => err?.code === "BOOT_DISPOSED"
    );
  });
});

describe("L5 app/hud-presenter contract", () => {
  it("throttles by minIntervalMs and avoids redundant DOM writes via strict signature dirty checking", () => {
    const writes = { wallet: [], clock: [] };
    const presenter = createHudPresenter({
      minIntervalMs: 500,
      formatters: {
        currency: (v) => `¥${v}`,
      },
      adapters: {
        wallet: {
          setText: (txt) => writes.wallet.push(txt),
        },
        clock: {
          textContent: "",
        },
      },
    });

    presenter.registerSlot("wallet", {
      signature: (snap) => snap.balance,
      render: (snap, { adapter, formatters }) => {
        adapter.setText(formatters.currency(snap.balance));
      },
    });
    presenter.registerSlot("clock", {
      signature: (snap) => snap.timeLabel,
      render: (snap, { adapter }) => {
        adapter.textContent = snap.timeLabel;
        writes.clock.push(snap.timeLabel);
      },
    });

    // 1. First present always renders both slots.
    const r1 = presenter.present({ mode: "normal", balance: 100, timeLabel: "08:00" }, 1000);
    assert.equal(r1.presented, true);
    assert.deepEqual(r1.updatedSlots, ["wallet", "clock"]);
    assert.deepEqual(writes.wallet, ["¥100"]);
    assert.deepEqual(writes.clock, ["08:00"]);

    // 2. Within minIntervalMs (1200 - 1000 = 200 < 500) -> throttled, zero writes.
    const r2 = presenter.present({ mode: "normal", balance: 200, timeLabel: "08:01" }, 1200);
    assert.equal(r2.presented, false);
    assert.equal(r2.throttled, true);
    assert.deepEqual(writes.wallet, ["¥100"]);
    assert.deepEqual(writes.clock, ["08:00"]);

    // 3. After minIntervalMs with IDENTICAL content -> zero redundant DOM writes.
    const r3 = presenter.present({ mode: "normal", balance: 100, timeLabel: "08:00" }, 1600);
    assert.equal(r3.presented, true);
    assert.deepEqual(r3.updatedSlots, []);
    assert.deepEqual(r3.skippedSlots, ["wallet", "clock"]);
    assert.equal(writes.wallet.length, 1);
    assert.equal(writes.clock.length, 1);

    // 4. Only wallet changes -> only wallet writes, clock remains untouched.
    const r4 = presenter.present({ mode: "normal", balance: 128, timeLabel: "08:00" }, 2200);
    assert.equal(r4.presented, true);
    assert.deepEqual(r4.updatedSlots, ["wallet"]);
    assert.deepEqual(r4.skippedSlots, ["clock"]);
    assert.deepEqual(writes.wallet, ["¥100", "¥128"]);
    assert.equal(writes.clock.length, 1);

    presenter.dispose();
  });

  it("clears all slots immediately in hidden/photography mode idempotently and restores on exit", () => {
    const adapterA = { textContent: "" };
    let customClears = 0;
    let customRenders = 0;

    const presenter = createHudPresenter({
      minIntervalMs: 500,
      adapters: { plate: adapterA },
    });

    presenter.registerSlot("plate", {
      signature: (s) => s.place,
      render: (s, { adapter }) => {
        adapter.textContent = s.place;
      },
    });
    presenter.registerSlot("compass", {
      signature: (s) => s.heading,
      render: () => {
        customRenders += 1;
      },
      clear: () => {
        customClears += 1;
      },
    });

    // Initial render at t=1000
    presenter.present({ mode: "normal", place: "Wuyi", heading: 90 }, 1000);
    assert.equal(adapterA.textContent, "Wuyi");
    assert.equal(customRenders, 1);

    // Enter photography mode at t=1050 (inside throttle window) -> must clear immediately.
    const pPhoto1 = presenter.present({ mode: "photography", place: "Wuyi", heading: 90 }, 1050);
    assert.equal(pPhoto1.cleared, true);
    assert.deepEqual(pPhoto1.clearedSlots, ["plate", "compass"]);
    assert.equal(adapterA.textContent, "");
    assert.equal(customClears, 1);

    // Stay in photography mode -> idempotent, zero duplicate clears.
    const pPhoto2 = presenter.present({ mode: "photography", place: "Wuyi", heading: 90 }, 1100);
    assert.equal(pPhoto2.cleared, true);
    assert.deepEqual(pPhoto2.clearedSlots, []);
    assert.equal(customClears, 1);

    // Exit back to normal at t=1120 (still inside 500ms of t=1000) -> must recover immediately.
    const pResume = presenter.present({ mode: "normal", place: "Wuyi", heading: 90 }, 1120);
    assert.equal(pResume.presented, true);
    assert.deepEqual(pResume.updatedSlots, ["plate", "compass"]);
    assert.equal(adapterA.textContent, "Wuyi");
    assert.equal(customRenders, 2);

    // Hidden mode via boolean flag also clears immediately.
    const pHidden = presenter.present({ hidden: true, place: "Wuyi", heading: 90 }, 1150);
    assert.equal(pHidden.cleared, true);
    assert.equal(adapterA.textContent, "");
    assert.equal(customClears, 2);

    presenter.dispose();
  });

  it("dispatches frozen one-way intents and unbinds all listeners on dispose without leaks", () => {
    const presenter = createHudPresenter({ minIntervalMs: 0 });
    const allIntents = [];
    const travelIntents = [];

    const offAll = presenter.onIntent((intent) => {
      allIntents.push(intent);
      assert.equal(Object.isFrozen(intent), true);
    });
    presenter.onIntent("travel.select", (intent) => {
      travelIntents.push(intent);
    });

    assert.equal(presenter.getListenerCount(), 2);

    presenter.registerSlot("quick-action", {
      signature: (s) => s.action,
      render: (s, { emitIntent }) => {
        if (s.action) {
          emitIntent("travel.select", { target: s.action });
        }
      },
    });

    presenter.present({ action: "orange-isle" }, 100);
    assert.equal(allIntents.length, 1);
    assert.equal(travelIntents.length, 1);
    assert.deepEqual(travelIntents[0].payload, { target: "orange-isle" });

    // Explicit unsubscribe removes only that listener.
    offAll();
    assert.equal(presenter.getListenerCount(), 1);

    const deliveredBeforeDispose = presenter.emitIntent("travel.select", { target: "yuelu" });
    assert.equal(deliveredBeforeDispose, 1);
    assert.equal(allIntents.length, 1);
    assert.equal(travelIntents.length, 2);

    // Dispose must unbind every remaining listener and slot cleanly.
    presenter.dispose();
    presenter.dispose(); // idempotent
    assert.equal(presenter.getListenerCount(), 0);
    assert.equal(presenter.getSnapshot().slotCount, 0);
    assert.equal(presenter.getSnapshot().disposed, true);

    const deliveredAfterDispose = presenter.emitIntent("travel.select", { target: "after" });
    assert.equal(deliveredAfterDispose, 0);
    assert.equal(travelIntents.length, 2);

    // Present after dispose is a safe no-op.
    const afterPresent = presenter.present({ action: "should-not-run" }, 200);
    assert.equal(afterPresent.disposed, true);
    assert.equal(afterPresent.presented, false);
  });
});
