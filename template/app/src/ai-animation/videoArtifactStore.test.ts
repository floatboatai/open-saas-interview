import { describe, expect, it } from "vitest";
import {
  artifactStore,
  computeArtifactExpiry,
  createArtifactStore,
  type ArtifactStore,
} from "./videoArtifactStore";
import { ARTIFACT_TTL_MS, MAX_STORED_ARTIFACTS } from "./videoExportConstants";
import { EXPORT_FORMATS } from "./videoExportFormat";

/**
 * The in-process artifact store (C-61, C-62).
 *
 * The store never reads the clock itself, so every case here drives time as an
 * argument: expiry is checked at the exact millisecond boundary rather than by
 * sleeping, and the whole suite runs in microseconds.
 *
 * The cases are a state x event matrix over the four states the store can be
 * in — empty, holding a live entry, holding an entry whose TTL has passed, and
 * full — crossed with its three operations. The expired-state row is the
 * interesting one: a `get` there must miss *and* the entry must be gone, since
 * an implementation that only hid expired entries would leak memory forever.
 *
 * Mutation check: `prompt/output/round1-unit-mutation-proof.sh`. The
 * "re-putting a long-lived id" case exists because that proof caught this
 * suite staying green when `put` stopped dropping the old entry first.
 */

const T0 = new Date("2026-03-04T05:06:07.000Z");
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);
const bytesOf = (seed: number): Uint8Array => new Uint8Array([seed, seed + 1]);

const put = (
  store: ArtifactStore,
  taskId: string,
  now: Date,
  expiresAt: Date,
): void => {
  store.put({
    taskId,
    bytes: bytesOf(taskId.length),
    format: EXPORT_FORMATS.webm,
    expiresAt,
    now,
  });
};

/** The four states, each built from an empty store. */
const STATES: readonly {
  name: string;
  build: () => ArtifactStore;
  /** Entries the state is expected to hold, observed at `T0`. */
  liveAt0: number;
  /** Whether a `get("a")` at `T0` should find something. */
  servesA: boolean;
}[] = [
  {
    name: "empty",
    build: () => createArtifactStore(),
    liveAt0: 0,
    servesA: false,
  },
  {
    name: "holding one live entry",
    build: () => {
      const store = createArtifactStore();
      put(store, "a", T0, at(ARTIFACT_TTL_MS));
      return store;
    },
    liveAt0: 1,
    servesA: true,
  },
  {
    name: "holding one entry whose TTL has passed",
    build: () => {
      const store = createArtifactStore();
      put(store, "a", T0, at(-1));
      return store;
    },
    liveAt0: 0,
    servesA: false,
  },
  {
    name: "full",
    build: () => {
      const store = createArtifactStore();
      for (let index = 0; index < MAX_STORED_ARTIFACTS; index += 1) {
        // Staggered expiry, so "evict the one expiring soonest" is observable.
        put(store, `t${index}`, T0, at(ARTIFACT_TTL_MS + index));
      }
      return store;
    },
    liveAt0: MAX_STORED_ARTIFACTS,
    servesA: false,
  },
];

describe("artifact store state x event matrix", () => {
  for (const state of STATES) {
    describe(state.name, () => {
      it("reports the expected size", () => {
        expect(state.build().size(T0)).toBe(state.liveAt0);
      });

      it("get('a') sees a live entry and misses a dead one", () => {
        const found = state.build().get({ taskId: "a", now: T0 });
        expect(found !== null).toBe(state.servesA);
      });

      it("get of an unknown id is a miss, not a throw", () => {
        expect(state.build().get({ taskId: "nope", now: T0 })).toBeNull();
      });

      it("put stays within the capacity bound and is readable back", () => {
        const store = state.build();
        put(store, "fresh", T0, at(ARTIFACT_TTL_MS));
        expect(store.size(T0)).toBeLessThanOrEqual(MAX_STORED_ARTIFACTS);
        expect(store.get({ taskId: "fresh", now: T0 })).not.toBeNull();
      });
    });
  }
});

describe("TTL", () => {
  it("serves an entry up to the millisecond before it expires", () => {
    const store = createArtifactStore();
    put(store, "a", T0, at(ARTIFACT_TTL_MS));
    expect(store.get({ taskId: "a", now: at(ARTIFACT_TTL_MS - 1) })).not.toBe(
      null,
    );
  });

  it("misses exactly at the expiry instant", () => {
    const store = createArtifactStore();
    put(store, "a", T0, at(ARTIFACT_TTL_MS));
    expect(store.get({ taskId: "a", now: at(ARTIFACT_TTL_MS) })).toBeNull();
  });

  it("drops the expired entry rather than only hiding it", () => {
    const store = createArtifactStore();
    put(store, "a", T0, at(10));
    expect(store.size(at(10))).toBe(0);
    // Even asked at an earlier time, it is gone: the sweep deleted it.
    expect(store.get({ taskId: "a", now: T0 })).toBeNull();
  });

  it("sweeps expired neighbours when any operation touches the store", () => {
    const store = createArtifactStore();
    put(store, "old", T0, at(10));
    put(store, "new", T0, at(ARTIFACT_TTL_MS));
    expect(store.size(at(11))).toBe(1);
    expect(store.get({ taskId: "new", now: at(11) })).not.toBeNull();
  });
});

describe("capacity", () => {
  it("never exceeds the bound, however many artifacts arrive", () => {
    const store = createArtifactStore();
    for (let index = 0; index < MAX_STORED_ARTIFACTS * 3; index += 1) {
      put(store, `t${index}`, T0, at(ARTIFACT_TTL_MS + index));
    }
    expect(store.size(T0)).toBe(MAX_STORED_ARTIFACTS);
  });

  it("evicts the entry expiring soonest, keeping the newest arrival", () => {
    const store = createArtifactStore();
    for (let index = 0; index < MAX_STORED_ARTIFACTS; index += 1) {
      put(store, `t${index}`, T0, at(ARTIFACT_TTL_MS + index));
    }
    put(store, "latest", T0, at(ARTIFACT_TTL_MS * 2));
    expect(store.get({ taskId: "latest", now: T0 })).not.toBeNull();
    expect(store.get({ taskId: "t0", now: T0 })).toBeNull();
    expect(store.get({ taskId: "t1", now: T0 })).not.toBeNull();
  });

  it("re-putting a long-lived id evicts nobody", () => {
    // The case above cannot see a missing "drop the old entry first": it
    // re-puts `t0`, which is also the entry eviction would have chosen, so the
    // two implementations agree by accident. Re-putting the *last*-expiring id
    // separates them — without the drop, the capacity loop is entered while
    // the id is still occupying its slot and takes an innocent neighbour with
    // it.
    const store = createArtifactStore();
    for (let index = 0; index < MAX_STORED_ARTIFACTS; index += 1) {
      put(store, `t${index}`, T0, at(ARTIFACT_TTL_MS + index));
    }
    const last = `t${MAX_STORED_ARTIFACTS - 1}`;
    put(store, last, T0, at(ARTIFACT_TTL_MS * 3));

    expect(store.size(T0)).toBe(MAX_STORED_ARTIFACTS);
    expect(store.get({ taskId: last, now: T0 })).not.toBeNull();
    // The entry expiring soonest is the one a needless eviction would claim.
    expect(store.get({ taskId: "t0", now: T0 })).not.toBeNull();
  });

  it("re-putting the same id replaces rather than fills a second slot", () => {
    const store = createArtifactStore();
    for (let index = 0; index < MAX_STORED_ARTIFACTS; index += 1) {
      put(store, `t${index}`, T0, at(ARTIFACT_TTL_MS + index));
    }
    store.put({
      taskId: "t0",
      bytes: new Uint8Array([9, 9, 9]),
      format: EXPORT_FORMATS.mp4,
      expiresAt: at(ARTIFACT_TTL_MS * 2),
      now: T0,
    });
    expect(store.size(T0)).toBe(MAX_STORED_ARTIFACTS);
    const found = store.get({ taskId: "t0", now: T0 });
    expect(found?.format).toBe(EXPORT_FORMATS.mp4);
    expect(found?.bytes).toEqual(new Uint8Array([9, 9, 9]));
    // The replaced entry did not cost a slot, so its neighbour survived.
    expect(store.get({ taskId: "t1", now: T0 })).not.toBeNull();
  });
});

describe("stored value", () => {
  it("returns the bytes and format it was given", () => {
    const store = createArtifactStore();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const expiresAt = at(ARTIFACT_TTL_MS);
    store.put({
      taskId: "a",
      bytes,
      format: EXPORT_FORMATS.mp4,
      expiresAt,
      now: T0,
    });
    expect(store.get({ taskId: "a", now: T0 })).toEqual({
      bytes,
      format: EXPORT_FORMATS.mp4,
      expiresAt,
    });
  });

  it("keeps two stores independent", () => {
    const first = createArtifactStore();
    const second = createArtifactStore();
    put(first, "a", T0, at(ARTIFACT_TTL_MS));
    expect(second.get({ taskId: "a", now: T0 })).toBeNull();
  });
});

describe("computeArtifactExpiry", () => {
  it("is the TTL after the given instant", () => {
    expect(computeArtifactExpiry(T0).getTime()).toBe(
      T0.getTime() + ARTIFACT_TTL_MS,
    );
  });

  it("does not mutate the instant it was given", () => {
    const now = new Date(T0);
    computeArtifactExpiry(now);
    expect(now.getTime()).toBe(T0.getTime());
  });
});

describe("the process-wide store", () => {
  it("is a store, and starts out holding nothing for an unknown task", () => {
    expect(artifactStore.get({ taskId: "never-stored", now: T0 })).toBeNull();
  });
});
