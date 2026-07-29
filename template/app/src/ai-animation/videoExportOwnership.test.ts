import { describe, expect, it } from "vitest";
import { EXPORT_FORMATS } from "./videoExportFormat";
import * as ownership from "./videoExportOwnership";
import {
  fencedExportTaskUpdateArgs,
  ownedAnimationArgs,
  ownedExportTaskArgs,
  ownedExportTaskByAnimationArgs,
  ownedExportTaskUpsertArgs,
  ownedExportTasksQueryArgs,
  ownedInFlightTasksArgs,
} from "./videoExportOwnership";
import { EXPORT_STATUS } from "./videoExportStatus";

/**
 * The ownership-carrying argument builders (C-14, C-18, C-64, C-65).
 *
 * These functions are the only reason "does this path filter by the current
 * user?" is answerable by reading one file, so the suite checks that property
 * over *all* of them at once rather than builder by builder: a new builder that
 * forgot `userId` would be added to the module and the loop below would fail
 * without anybody remembering to write a case for it.
 *
 * Mutation check: `prompt/output/round1-unit-mutation-proof.sh`.
 */

const USER = "user-1";
const OTHER_USER = "user-2";
const ANIMATION = "animation-1";
const TASK = "task-1";
const NOW = new Date("2026-03-04T05:06:07.000Z");

/** Every runtime export, called with this user's ids. */
const BUILDERS: readonly { name: string; args: { where: unknown } }[] = [
  { name: "ownedAnimationArgs", args: ownedAnimationArgs(USER, ANIMATION) },
  {
    name: "ownedExportTasksQueryArgs",
    args: ownedExportTasksQueryArgs(USER),
  },
  { name: "ownedExportTaskArgs", args: ownedExportTaskArgs(USER, TASK) },
  {
    name: "ownedExportTaskByAnimationArgs",
    args: ownedExportTaskByAnimationArgs(USER, ANIMATION, EXPORT_FORMATS.webm),
  },
  { name: "ownedInFlightTasksArgs", args: ownedInFlightTasksArgs(USER) },
  {
    name: "ownedExportTaskUpsertArgs",
    args: ownedExportTaskUpsertArgs({
      userId: USER,
      animationId: ANIMATION,
      format: EXPORT_FORMATS.webm,
      now: NOW,
    }),
  },
  {
    name: "fencedExportTaskUpdateArgs",
    args: fencedExportTaskUpdateArgs({
      userId: USER,
      taskId: TASK,
      runEpoch: 7,
      data: { status: EXPORT_STATUS.processing },
    }),
  },
];

describe("C-14's enumeration", () => {
  it("is exactly seven runtime exports, all covered here", () => {
    const runtimeExports = Object.entries(ownership)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name);
    expect(runtimeExports.sort()).toEqual(
      BUILDERS.map(({ name }) => name).sort(),
    );
    expect(runtimeExports).toHaveLength(7);
  });

  for (const { name, args } of BUILDERS) {
    it(`${name} scopes its where clause to the calling user`, () => {
      expect(args.where).toMatchObject({ userId: USER });
      // Not merely "mentions the user": the id must be the one passed in.
      expect(JSON.stringify(args.where)).not.toContain(OTHER_USER);
    });
  }
});

describe("ownedAnimationArgs", () => {
  it("selects one animation by id and owner", () => {
    expect(ownedAnimationArgs(USER, ANIMATION)).toEqual({
      where: { id: ANIMATION, userId: USER },
    });
  });
});

describe("ownedExportTasksQueryArgs", () => {
  const args = ownedExportTasksQueryArgs(USER);

  it("selects exactly C-18's ten columns", () => {
    expect(Object.keys(args.select).sort()).toEqual(
      [
        "animationId",
        "artifactExpiresAt",
        "attemptCount",
        "createdAt",
        "failureReason",
        "format",
        "id",
        "status",
        "updatedAt",
        "videoBytes",
      ].sort(),
    );
    expect(Object.values(args.select).every((flag) => flag === true)).toBe(
      true,
    );
  });

  it("selects no column that could hold video bytes (C-03)", () => {
    // `videoBytes` is a byte *count*; a column holding the payload itself would
    // show up here as an extra key and fail the enumeration above too.
    for (const column of Object.keys(args.select)) {
      expect(column).not.toMatch(/^(video|artifact)(Data|Blob|Buffer|Body)$/);
    }
  });

  it("returns the newest task first", () => {
    expect(args.orderBy).toEqual({ createdAt: "desc" });
  });
});

describe("ownedInFlightTasksArgs", () => {
  const args = ownedInFlightTasksArgs(USER);

  it("matches exactly the two in-flight statuses", () => {
    expect(args.where.status).toEqual({
      in: [EXPORT_STATUS.queued, EXPORT_STATUS.processing],
    });
  });

  it("carries no time comparison — staleness is decided in the application", () => {
    // A `updatedAt: { lt: ... }` here would be a second implementation of C-06,
    // free to disagree with `canRequestExport`.
    expect(JSON.stringify(args.where)).not.toContain("updatedAt");
  });

  it("selects only what the admission decision reads", () => {
    expect(Object.keys(args.select).sort()).toEqual([
      "animationId",
      "id",
      "status",
      "updatedAt",
    ]);
  });
});

describe("ownedExportTaskUpsertArgs", () => {
  const args = ownedExportTaskUpsertArgs({
    userId: USER,
    animationId: ANIMATION,
    format: EXPORT_FORMATS.mp4,
    now: NOW,
  });

  it("keys the upsert on the (animation, format) composite unique index", () => {
    expect(args.where).toEqual({
      animationId_format: {
        animationId: ANIMATION,
        format: EXPORT_FORMATS.mp4,
      },
      userId: USER,
    });
  });

  it("creates a queued task with a clean slate", () => {
    expect(args.create).toEqual({
      userId: USER,
      animationId: ANIMATION,
      status: EXPORT_STATUS.queued,
      format: EXPORT_FORMATS.mp4,
      attemptCount: 0,
      failureReason: null,
      videoBytes: null,
      artifactExpiresAt: null,
    });
  });

  it("resets exactly C-64's seven fields on re-export", () => {
    // Written as an exhaustive comparison: a field left out of the reset is the
    // defect C-64 exists to prevent (a stale attemptCount exhausts the retries
    // of the *new* run on its first failure), and a `toMatchObject` here would
    // not notice.
    expect(args.update).toEqual({
      status: EXPORT_STATUS.queued,
      format: EXPORT_FORMATS.mp4,
      attemptCount: 0,
      failureReason: null,
      videoBytes: null,
      artifactExpiresAt: null,
      runEpoch: { increment: 1 },
    });
    expect(Object.keys(args.update)).toHaveLength(7);
  });

  it("advances the fence rather than assigning it a value", () => {
    // An absolute `runEpoch: n` computed from a read would race with a
    // concurrent re-export; the increment is what makes it monotonic.
    expect(args.update.runEpoch).toEqual({ increment: 1 });
  });

  it("derives no written field from the request timestamp", () => {
    const later = ownedExportTaskUpsertArgs({
      userId: USER,
      animationId: ANIMATION,
      format: EXPORT_FORMATS.mp4,
      now: new Date(NOW.getTime() + 86400000),
    });
    expect(later).toEqual(args);
  });
});

describe("fencedExportTaskUpdateArgs", () => {
  it("fences on the task, the owner and the run epoch together", () => {
    const args = fencedExportTaskUpdateArgs({
      userId: USER,
      taskId: TASK,
      runEpoch: 3,
      data: { status: EXPORT_STATUS.succeeded, videoBytes: 42 },
    });
    expect(args.where).toEqual({ id: TASK, userId: USER, runEpoch: 3 });
    expect(Object.keys(args.where).sort()).toEqual([
      "id",
      "runEpoch",
      "userId",
    ]);
    expect(args.data).toEqual({
      status: EXPORT_STATUS.succeeded,
      videoBytes: 42,
    });
  });

  it("passes the caller's data through untouched", () => {
    const data = {
      status: EXPORT_STATUS.processing,
      attemptCount: { increment: 1 },
    };
    expect(
      fencedExportTaskUpdateArgs({
        userId: USER,
        taskId: TASK,
        runEpoch: 0,
        data,
      }).data,
    ).toBe(data);
  });

  it("keeps epoch zero in the fence rather than dropping it as falsy", () => {
    const args = fencedExportTaskUpdateArgs({
      userId: USER,
      taskId: TASK,
      runEpoch: 0,
      data: { status: EXPORT_STATUS.failed },
    });
    expect(args.where).toHaveProperty("runEpoch", 0);
  });
});
