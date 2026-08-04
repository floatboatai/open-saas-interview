import { describe, expect, it } from "vitest";
import { hashScheduleRequest, snapshotScheduleRequest } from "./request";

const tasks = [
  {
    id: "task-b",
    createdAt: new Date("2026-08-04T12:00:00.000Z"),
    userId: "private-user-id",
    description: "Write tests",
    time: "2",
    isDone: false,
    internalSecret: "must-not-leak",
  },
  {
    id: "task-a",
    createdAt: new Date("2026-08-03T12:00:00.000Z"),
    userId: "private-user-id",
    description: "Read implementation",
    time: "1",
    isDone: true,
    internalSecret: "must-not-leak",
  },
];

describe("snapshotScheduleRequest", () => {
  it("produces stable task ordering regardless of query order", () => {
    const forward = snapshotScheduleRequest(tasks, 8);
    const reverse = snapshotScheduleRequest([...tasks].reverse(), 8);

    expect(forward).toEqual(reverse);
    expect(forward.tasks.map(({ id }) => id)).toEqual(["task-a", "task-b"]);
    expect(hashScheduleRequest(forward)).toBe(hashScheduleRequest(reverse));
  });

  it("copies only provider-relevant fields", () => {
    expect(snapshotScheduleRequest(tasks, 8)).toEqual({
      hours: 8,
      tasks: [
        {
          id: "task-a",
          description: "Read implementation",
          time: "1",
          isDone: true,
        },
        {
          id: "task-b",
          description: "Write tests",
          time: "2",
          isDone: false,
        },
      ],
    });
    expect(JSON.stringify(snapshotScheduleRequest(tasks, 8))).not.toContain(
      "private-user-id",
    );
    expect(JSON.stringify(snapshotScheduleRequest(tasks, 8))).not.toContain(
      "must-not-leak",
    );
  });
});

describe("hashScheduleRequest", () => {
  it("changes when any request payload field changes", () => {
    const baseline = snapshotScheduleRequest(tasks, 8);
    const changedHours = { ...baseline, hours: 7 };
    const changedTask = {
      ...baseline,
      tasks: baseline.tasks.map((task, index) =>
        index === 0 ? { ...task, description: "Changed" } : task,
      ),
    };

    expect(hashScheduleRequest(changedHours)).not.toBe(
      hashScheduleRequest(baseline),
    );
    expect(hashScheduleRequest(changedTask)).not.toBe(
      hashScheduleRequest(baseline),
    );
  });
});
