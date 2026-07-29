import { describe, expect, it } from "vitest";
import { runExclusive } from "./renderMutex";

/**
 * The one-slot render mutex (C-20).
 *
 * Concurrency is driven by deferreds rather than by timers: every case below
 * decides exactly when each critical section finishes, so "did these two
 * overlap?" is a fact about the recorded event log and not about how fast the
 * machine happened to be. Nothing here sleeps, and nothing here can flake.
 *
 * Mutation check: `prompt/output/round1-unit-mutation-proof.sh`.
 */

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every already-scheduled microtask run before the assertion. */
const settle = async (): Promise<void> => {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
};

describe("runExclusive", () => {
  it("runs a single critical section and returns its value", async () => {
    await expect(runExclusive(() => 42)).resolves.toBe(42);
    await expect(runExclusive(async () => "done")).resolves.toBe("done");
  });

  it("does not start the second section until the first has finished", async () => {
    const log: string[] = [];
    const first = deferred<void>();

    const a = runExclusive(async () => {
      log.push("a:start");
      await first.promise;
      log.push("a:end");
    });
    const b = runExclusive(() => {
      log.push("b:start");
    });

    await settle();
    // The second caller is queued, not running: this is the whole contract.
    expect(log).toEqual(["a:start"]);

    first.resolve();
    await Promise.all([a, b]);
    expect(log).toEqual(["a:start", "a:end", "b:start"]);
  });

  it("never overlaps critical sections, however they interleave", async () => {
    const log: string[] = [];
    const gates = [deferred<void>(), deferred<void>(), deferred<void>()];

    const runs = gates.map((gate, index) =>
      runExclusive(async () => {
        log.push(`enter:${index}`);
        await gate.promise;
        log.push(`exit:${index}`);
      }),
    );

    // Release out of submission order; the mutex, not the release order,
    // decides who runs.
    gates[2].resolve();
    await settle();
    gates[0].resolve();
    await settle();
    gates[1].resolve();
    await Promise.all(runs);

    for (let index = 0; index < log.length; index += 2) {
      expect(log[index]).toMatch(/^enter:/);
      expect(log[index + 1]).toBe(log[index].replace("enter:", "exit:"));
    }
    expect(log).toHaveLength(gates.length * 2);
  });

  it("serves waiters first-come-first-served", async () => {
    const order: number[] = [];
    const gate = deferred<void>();
    const head = runExclusive(() => gate.promise);
    const waiters = [0, 1, 2, 3, 4].map((index) =>
      runExclusive(() => {
        order.push(index);
      }),
    );
    gate.resolve();
    await Promise.all([head, ...waiters]);
    expect(order).toEqual([0, 1, 2, 3, 4]);
  });

  it("releases the slot when the section throws, propagating the error", async () => {
    const failure = new Error("render blew up");
    const rejected = runExclusive(() => {
      throw failure;
    });
    // The same error object, unwrapped and unreplaced.
    await expect(rejected).rejects.toBe(failure);
    // A wedged mutex would leave this pending forever.
    await expect(runExclusive(() => "still works")).resolves.toBe(
      "still works",
    );
  });

  it("does not leak one section's failure to the next in line", async () => {
    const gate = deferred<void>();
    const failing = runExclusive(async () => {
      await gate.promise;
      throw new Error("first");
    });
    const following = runExclusive(() => "second");

    gate.resolve();
    await expect(failing).rejects.toThrow("first");
    await expect(following).resolves.toBe("second");
  });

  it("keeps ordering after a rejected section", async () => {
    const log: string[] = [];
    const gate = deferred<void>();
    const failing = runExclusive(async () => {
      log.push("fail:start");
      await gate.promise;
      log.push("fail:end");
      throw new Error("boom");
    });
    const next = runExclusive(() => {
      log.push("next");
    });

    await settle();
    expect(log).toEqual(["fail:start"]);
    gate.resolve();
    await expect(failing).rejects.toThrow("boom");
    await next;
    expect(log).toEqual(["fail:start", "fail:end", "next"]);
  });

  it("propagates a rejected promise as well as a synchronous throw", async () => {
    const failure = new Error("async blew up");
    await expect(runExclusive(() => Promise.reject(failure))).rejects.toBe(
      failure,
    );
    await expect(runExclusive(() => 1)).resolves.toBe(1);
  });
});
