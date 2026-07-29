import { describe, expect, it } from "vitest";
import { EXPORT_STALE_AFTER_MS } from "./videoExportConstants";
import {
  canRequestExport,
  EXPORT_EVENT,
  EXPORT_STATUS,
  isInFlightStatus,
  nextExportStatus,
  NO_TASK_STATE,
  type ExportEvent,
  type ExportState,
} from "./videoExportStatus";

/**
 * The export state machine (C-04, C-05) and the re-submit predicate (C-06).
 *
 * `nextExportStatus` is an explicit state machine, so this suite is a *full*
 * state x event matrix: every one of the 5 x 5 cells is written out, including
 * the ones that must be rejected. Testing only the legal cells would pass just
 * as well against an implementation that accepted everything.
 *
 * Mutation check: `prompt/output/round1-unit-mutation-proof.sh` (log: same
 * name, `.log`) injects one defect at a time into the modules under test and
 * verifies the suite turns red, then restores and re-verifies green.
 */

const STATES: readonly ExportState[] = [
  NO_TASK_STATE,
  EXPORT_STATUS.queued,
  EXPORT_STATUS.processing,
  EXPORT_STATUS.succeeded,
  EXPORT_STATUS.failed,
];

const EVENTS: readonly ExportEvent[] = [
  EXPORT_EVENT.submit,
  EXPORT_EVENT.attemptStart,
  EXPORT_EVENT.succeed,
  EXPORT_EVENT.failRetryable,
  EXPORT_EVENT.failExhausted,
];

/**
 * C-05's matrix, written out cell by cell. `null` means "this event may not
 * happen in this state" — those cells are the whole reason the matrix is here.
 */
const EXPECTED: {
  readonly [S in ExportState]: {
    readonly [E in ExportEvent]: string | null;
  };
} = {
  [NO_TASK_STATE]: {
    [EXPORT_EVENT.submit]: EXPORT_STATUS.queued,
    [EXPORT_EVENT.attemptStart]: null,
    [EXPORT_EVENT.succeed]: null,
    [EXPORT_EVENT.failRetryable]: null,
    [EXPORT_EVENT.failExhausted]: null,
  },
  [EXPORT_STATUS.queued]: {
    [EXPORT_EVENT.submit]: EXPORT_STATUS.queued,
    [EXPORT_EVENT.attemptStart]: EXPORT_STATUS.processing,
    [EXPORT_EVENT.succeed]: null,
    [EXPORT_EVENT.failRetryable]: null,
    [EXPORT_EVENT.failExhausted]: null,
  },
  [EXPORT_STATUS.processing]: {
    [EXPORT_EVENT.submit]: EXPORT_STATUS.queued,
    [EXPORT_EVENT.attemptStart]: null,
    [EXPORT_EVENT.succeed]: EXPORT_STATUS.succeeded,
    [EXPORT_EVENT.failRetryable]: EXPORT_STATUS.queued,
    [EXPORT_EVENT.failExhausted]: EXPORT_STATUS.failed,
  },
  [EXPORT_STATUS.succeeded]: {
    [EXPORT_EVENT.submit]: EXPORT_STATUS.queued,
    [EXPORT_EVENT.attemptStart]: null,
    [EXPORT_EVENT.succeed]: null,
    [EXPORT_EVENT.failRetryable]: null,
    [EXPORT_EVENT.failExhausted]: null,
  },
  [EXPORT_STATUS.failed]: {
    [EXPORT_EVENT.submit]: EXPORT_STATUS.queued,
    [EXPORT_EVENT.attemptStart]: null,
    [EXPORT_EVENT.succeed]: null,
    [EXPORT_EVENT.failRetryable]: null,
    [EXPORT_EVENT.failExhausted]: null,
  },
};

describe("nextExportStatus state x event matrix", () => {
  it("covers every state and every event exactly once", () => {
    expect(STATES).toHaveLength(5);
    expect(EVENTS).toHaveLength(5);
    expect(new Set(STATES).size).toBe(STATES.length);
    expect(new Set(EVENTS).size).toBe(EVENTS.length);
    expect(Object.keys(EXPECTED).sort()).toEqual([...STATES].sort());
    for (const state of STATES) {
      expect(Object.keys(EXPECTED[state]).sort()).toEqual([...EVENTS].sort());
    }
  });

  for (const state of STATES) {
    for (const event of EVENTS) {
      it(`(${state}, ${event}) -> ${EXPECTED[state][event] ?? "rejected"}`, () => {
        expect(nextExportStatus(state, event)).toBe(EXPECTED[state][event]);
      });
    }
  }

  it("only ever yields a persisted status or null", () => {
    const legal: readonly (string | null)[] = [
      ...Object.values(EXPORT_STATUS),
      null,
    ];
    for (const state of STATES) {
      for (const event of EVENTS) {
        expect(legal).toContain(nextExportStatus(state, event));
      }
    }
  });
});

describe("isInFlightStatus", () => {
  const CASES: readonly { status: string; expected: boolean }[] = [
    { status: EXPORT_STATUS.queued, expected: true },
    { status: EXPORT_STATUS.processing, expected: true },
    { status: EXPORT_STATUS.succeeded, expected: false },
    { status: EXPORT_STATUS.failed, expected: false },
    { status: NO_TASK_STATE, expected: false },
    { status: "", expected: false },
    { status: "QUEUED", expected: false },
  ];

  for (const { status, expected } of CASES) {
    it(`${JSON.stringify(status)} -> ${String(expected)}`, () => {
      expect(isInFlightStatus(status)).toBe(expected);
    });
  }
});

describe("canRequestExport", () => {
  const NOW = new Date("2026-03-04T05:06:07.000Z");

  /** A task last written `agoMs` before `NOW`. */
  const task = (status: string, agoMs: number) => ({
    status,
    updatedAt: new Date(NOW.getTime() - agoMs),
  });

  const CASES: readonly {
    name: string;
    task: { status: string; updatedAt: Date } | null | undefined;
    expected: boolean;
  }[] = [
    { name: "no task at all", task: null, expected: true },
    { name: "undefined task", task: undefined, expected: true },
    {
      name: "succeeded task",
      task: task(EXPORT_STATUS.succeeded, 0),
      expected: true,
    },
    {
      name: "failed task",
      task: task(EXPORT_STATUS.failed, 0),
      expected: true,
    },
    {
      name: "queued, one millisecond short of stale",
      task: task(EXPORT_STATUS.queued, EXPORT_STALE_AFTER_MS - 1),
      expected: false,
    },
    {
      name: "queued, exactly at the staleness boundary",
      task: task(EXPORT_STATUS.queued, EXPORT_STALE_AFTER_MS),
      expected: true,
    },
    {
      name: "processing, one millisecond short of stale",
      task: task(EXPORT_STATUS.processing, EXPORT_STALE_AFTER_MS - 1),
      expected: false,
    },
    {
      name: "processing, exactly at the staleness boundary",
      task: task(EXPORT_STATUS.processing, EXPORT_STALE_AFTER_MS),
      expected: true,
    },
    {
      name: "processing, written in the future (clock skew)",
      task: task(EXPORT_STATUS.processing, -EXPORT_STALE_AFTER_MS),
      expected: false,
    },
    {
      name: "a status outside C-04's enumeration",
      task: task("archived", 0),
      expected: false,
    },
  ];

  for (const { name, task: snapshot, expected } of CASES) {
    it(`${name} -> ${String(expected)}`, () => {
      expect(canRequestExport({ task: snapshot, now: NOW })).toBe(expected);
    });
  }
});
