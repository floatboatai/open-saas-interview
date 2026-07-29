import { describe, expect, it } from "vitest";
import {
  canonicalizeAiRequest,
  hashAiRequest,
  isSubscribedForAi,
  parseGenerateScheduleInput,
  retryAfterSeconds,
} from "./aiCallRules";

const tasks = [
  {
    id: "task-b",
    description: "Build the implementation",
    time: "2",
    isDone: false,
  },
  {
    id: "task-a",
    description: "Write the tests",
    time: "1",
    isDone: true,
  },
];

describe("AI call input and identity rules", () => {
  it("produces a stable request hash for a deterministic Task snapshot", () => {
    const reorderedTasks = [tasks[1]!, tasks[0]!];

    expect(hashAiRequest({ hours: 3, tasks })).toBe(
      hashAiRequest({ hours: 3, tasks: reorderedTasks }),
    );
    expect(canonicalizeAiRequest({ hours: 3, tasks })).toBe(
      '{"hours":3,"tasks":[{"id":"task-a","description":"Write the tests","time":"1","isDone":true},{"id":"task-b","description":"Build the implementation","time":"2","isDone":false}]}',
    );
  });

  it.each([
    { hours: 3.5, tasks },
    {
      hours: 3,
      tasks: [{ ...tasks[0]!, description: "Changed" }, tasks[1]!],
    },
    {
      hours: 3,
      tasks: [{ ...tasks[0]!, time: "4" }, tasks[1]!],
    },
    {
      hours: 3,
      tasks: [{ ...tasks[0]!, isDone: true }, tasks[1]!],
    },
  ])("changes the hash when an included field changes", (request) => {
    expect(hashAiRequest(request)).not.toBe(hashAiRequest({ hours: 3, tasks }));
  });

  it.each([1, 1.5, 24])("accepts valid schedule hours: %s", (hours) => {
    expect(
      parseGenerateScheduleInput({
        hours,
        idempotencyKey: "b8f6f13b-a367-4d10-938f-48ef565bf4b8",
      }),
    ).toEqual({
      hours,
      idempotencyKey: "b8f6f13b-a367-4d10-938f-48ef565bf4b8",
    });
  });

  it.each([NaN, Infinity, -Infinity, 0, 0.5, 24.5, 1.1])(
    "rejects invalid schedule hours: %s",
    (hours) => {
      expect(() =>
        parseGenerateScheduleInput({
          hours,
          idempotencyKey: "b8f6f13b-a367-4d10-938f-48ef565bf4b8",
        }),
      ).toThrow();
    },
  );

  it.each([
    undefined,
    "",
    "not-a-uuid",
    "B8F6F13B-A367-4D10-938F-48EF565BF4B8",
    "b8f6f13b-a367-4d10-938f-48ef565bf4b8-extra",
  ])("rejects a missing or non-canonical idempotency key: %s", (key) => {
    expect(() =>
      parseGenerateScheduleInput({ hours: 1, idempotencyKey: key }),
    ).toThrow();
  });
});

describe("AI subscription and retry rules", () => {
  it.each(["active", "cancel_at_period_end"])(
    "treats %s as subscribed",
    (status) => {
      expect(isSubscribedForAi(status)).toBe(true);
    },
  );

  it.each([null, undefined, "past_due", "deleted", "unknown"])(
    "treats %s as non-subscribed",
    (status) => {
      expect(isSubscribedForAi(status)).toBe(false);
    },
  );

  it.each([
    { milliseconds: 0, expected: 1 },
    { milliseconds: 1, expected: 1 },
    { milliseconds: 1_001, expected: 2 },
    { milliseconds: 60_000, expected: 60 },
  ])(
    "rounds retry-after up with a one-second minimum",
    ({ milliseconds, expected }) => {
      expect(retryAfterSeconds(milliseconds)).toBe(expected);
    },
  );
});
