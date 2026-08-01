import { describe, expect, it } from "vitest";

import {
  MAX_AI_OUTPUT_TOKENS,
  MAX_TASK_DESCRIPTION_CHARS,
  MAX_TASK_TIME_CHARS,
  MAX_TASKS_PER_AI_CALL,
  prepareTasksForPrompt,
} from "../../src/demo-ai-app/promptBudget";

describe("AI prompt budget", () => {
  it("accepts an input at every hard boundary", () => {
    const tasks = Array.from({ length: MAX_TASKS_PER_AI_CALL }, () => ({
      description: "d".repeat(MAX_TASK_DESCRIPTION_CHARS),
      time: "t".repeat(MAX_TASK_TIME_CHARS),
    }));

    expect(prepareTasksForPrompt(tasks)).toEqual(tasks);
    expect(MAX_AI_OUTPUT_TOKENS).toBe(4_096);
  });

  it("rejects too many tasks", () => {
    const tasks = Array.from({ length: MAX_TASKS_PER_AI_CALL + 1 }, () => ({
      description: "task",
      time: "1",
    }));

    expect(() => prepareTasksForPrompt(tasks)).toThrow("At most 20 tasks");
  });

  it("rejects an oversized description", () => {
    expect(() =>
      prepareTasksForPrompt([
        {
          description: "d".repeat(MAX_TASK_DESCRIPTION_CHARS + 1),
          time: "1",
        },
      ]),
    ).toThrow("at most 500 characters");
  });

  it("rejects an oversized time value", () => {
    expect(() =>
      prepareTasksForPrompt([
        {
          description: "task",
          time: "t".repeat(MAX_TASK_TIME_CHARS + 1),
        },
      ]),
    ).toThrow("at most 32 characters");
  });
});
