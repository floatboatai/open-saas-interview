import { describe, expect, it } from "vitest";
import { pairwiseRows } from "./testCovering";
import {
  decideExportAdmission,
  EXPORT_REJECTION,
  EXPORT_REJECTION_MESSAGE,
  EXPORT_REJECTION_STATUS,
  isDuplicateTaskConflict,
  type ExportRejection,
} from "./videoExportAdmission";
import {
  EXPORT_STALE_AFTER_MS,
  MAX_INFLIGHT_EXPORTS_PER_USER,
} from "./videoExportConstants";
import { EXPORT_STATUS } from "./videoExportStatus";

/**
 * Admission control (C-19).
 *
 * `decideExportAdmission` is a multi-factor guard predicate, so the cases come
 * from a pairwise covering array over its three factors rather than from a
 * hand-picked list (which loses combinations silently) or the full Cartesian
 * product (which is mostly redundant).
 *
 * The expectation is written as C-19's rule over *labelled* factor levels —
 * "a duplicate rejects first, then the in-flight cap" — not as a second copy
 * of the implementation: the levels below carry their own meaning, and the
 * oracle only orders them.
 *
 * Mutation check: `prompt/output/round1-unit-mutation-proof.sh`.
 */

const NOW = new Date("2026-03-04T05:06:07.000Z");

const snapshot = (status: string, agoMs: number) => ({
  status,
  updatedAt: new Date(NOW.getTime() - agoMs),
});

/** Each level states whether it blocks *this* animation, per C-06. */
const TASK_LEVELS = [
  { name: "no task", task: null, blocksAsDuplicate: false },
  { name: "undefined task", task: undefined, blocksAsDuplicate: false },
  {
    name: "queued, fresh",
    task: snapshot(EXPORT_STATUS.queued, 0),
    blocksAsDuplicate: true,
  },
  {
    name: "processing, just short of stale",
    task: snapshot(EXPORT_STATUS.processing, EXPORT_STALE_AFTER_MS - 1),
    blocksAsDuplicate: true,
  },
  {
    name: "processing, exactly stale",
    task: snapshot(EXPORT_STATUS.processing, EXPORT_STALE_AFTER_MS),
    blocksAsDuplicate: false,
  },
  {
    name: "succeeded",
    task: snapshot(EXPORT_STATUS.succeeded, 0),
    blocksAsDuplicate: false,
  },
  {
    name: "failed",
    task: snapshot(EXPORT_STATUS.failed, 0),
    blocksAsDuplicate: false,
  },
] as const;

const MAX_LEVELS = [
  { name: "cap of one", max: 1 },
  { name: "the configured cap", max: MAX_INFLIGHT_EXPORTS_PER_USER },
] as const;

/** Offsets from the cap, so "at the cap" is a boundary the array must hit. */
const COUNT_OFFSET_LEVELS = [
  { name: "well below the cap", offset: -1 },
  { name: "exactly at the cap", offset: 0 },
  { name: "above the cap", offset: 1 },
] as const;

describe("decideExportAdmission", () => {
  const factors = [TASK_LEVELS, MAX_LEVELS, COUNT_OFFSET_LEVELS];
  const rows = pairwiseRows(factors);

  it("the covering array reaches every level of every factor", () => {
    for (let i = 0; i < factors.length; i += 1) {
      const seen = new Set(rows.map((row) => row[i]));
      expect(seen.size).toBe(factors[i].length);
    }
  });

  for (const row of rows) {
    const task = TASK_LEVELS[row[0]];
    const cap = MAX_LEVELS[row[1]];
    const count = COUNT_OFFSET_LEVELS[row[2]];
    const inFlightCount = Math.max(0, cap.max + count.offset);
    const overCap = inFlightCount >= cap.max;

    // C-19: the duplicate is the direct cause of *this* request, so it wins
    // whenever both conditions hold.
    const expected: { admit: boolean; rejection: ExportRejection | null } =
      task.blocksAsDuplicate
        ? { admit: false, rejection: EXPORT_REJECTION.duplicateInFlight }
        : overCap
          ? { admit: false, rejection: EXPORT_REJECTION.tooManyInFlight }
          : { admit: true, rejection: null };

    it(`${task.name} / ${cap.name} / ${count.name}`, () => {
      expect(
        decideExportAdmission({
          inFlightCount,
          max: cap.max,
          existingTask: task.task,
          now: NOW,
        }),
      ).toEqual(expected);
    });
  }

  it("prefers the duplicate rejection when both conditions hold at once", () => {
    // The single cell that can tell the two rejections' priority apart.
    expect(
      decideExportAdmission({
        inFlightCount: MAX_INFLIGHT_EXPORTS_PER_USER,
        max: MAX_INFLIGHT_EXPORTS_PER_USER,
        existingTask: snapshot(EXPORT_STATUS.queued, 0),
        now: NOW,
      }),
    ).toEqual({
      admit: false,
      rejection: EXPORT_REJECTION.duplicateInFlight,
    });
  });
});

describe("rejection mapping", () => {
  it("enumerates exactly the two rejections", () => {
    expect(Object.keys(EXPORT_REJECTION).sort()).toEqual([
      "duplicateInFlight",
      "tooManyInFlight",
    ]);
    expect(Object.keys(EXPORT_REJECTION_STATUS).sort()).toEqual(
      Object.keys(EXPORT_REJECTION).sort(),
    );
    expect(Object.keys(EXPORT_REJECTION_MESSAGE).sort()).toEqual(
      Object.keys(EXPORT_REJECTION).sort(),
    );
  });

  it("gives the two rejections different status codes", () => {
    // Collapsing both onto one code must turn this red: a client cannot tell
    // "wait for this animation" from "you are running too many" otherwise.
    const codes = Object.values(EXPORT_REJECTION_STATUS);
    expect(new Set(codes).size).toBe(codes.length);
    expect(EXPORT_REJECTION_STATUS[EXPORT_REJECTION.duplicateInFlight]).toBe(
      409,
    );
    expect(EXPORT_REJECTION_STATUS[EXPORT_REJECTION.tooManyInFlight]).toBe(429);
  });

  it("gives the two rejections different messages, neither naming a task", () => {
    const messages = Object.values(EXPORT_REJECTION_MESSAGE);
    expect(new Set(messages).size).toBe(messages.length);
    for (const message of messages) {
      expect(message).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
    }
  });
});

describe("isDuplicateTaskConflict", () => {
  const CASES: readonly { name: string; error: unknown; expected: boolean }[] =
    [
      { name: "Prisma P2002", error: { code: "P2002" }, expected: true },
      {
        name: "an error object carrying P2002",
        error: Object.assign(new Error("unique constraint"), {
          code: "P2002",
        }),
        expected: true,
      },
      { name: "Prisma P2025", error: { code: "P2025" }, expected: false },
      { name: "a plain error", error: new Error("boom"), expected: false },
      { name: "null", error: null, expected: false },
      { name: "undefined", error: undefined, expected: false },
      { name: "a string", error: "P2002", expected: false },
    ];

  for (const { name, error, expected } of CASES) {
    it(`${name} -> ${String(expected)}`, () => {
      expect(isDuplicateTaskConflict(error)).toBe(expected);
    });
  }
});
