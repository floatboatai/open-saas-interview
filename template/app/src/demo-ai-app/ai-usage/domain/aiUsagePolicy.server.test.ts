import { describe, expect, it } from "vitest";
import { validateScheduleAgainstRequest } from "../../schedule";
import {
  accountingForSettlement,
  AiUsageError,
  recoveryDecisionFor,
} from "./aiCall";
import {
  calculateCostMicros,
  hashScheduleRequest,
  isCreditExemptSubscription,
  isRetryableTransactionError,
  outputTokenLimitForTaskCount,
  secondsUntil,
  startOfUtcDay,
  validateScheduleRequest,
} from "./aiUsagePolicy";

const task = {
  id: "task-1",
  description: "Prepare release notes",
  time: "1.5",
};

const validSchedule = {
  tasks: [{ name: task.description, priority: "high" as const }],
  taskItems: [
    { description: "Collect changes", time: 0.5, taskName: task.description },
    { description: "Draft notes", time: 0.5, taskName: task.description },
    { description: "Review notes", time: 0.5, taskName: task.description },
  ],
};

describe("AI usage domain policy", () => {
  it("creates a stable hash independent of task ordering", () => {
    const secondTask = { ...task, id: "task-2", description: "Run tests" };

    expect(hashScheduleRequest(8, [task, secondTask])).toBe(
      hashScheduleRequest(8, [secondTask, task]),
    );
    expect(hashScheduleRequest(6, [task, secondTask])).not.toBe(
      hashScheduleRequest(8, [task, secondTask]),
    );
  });

  it.each([
    { hours: 0, tasks: [task] },
    { hours: 25, tasks: [task] },
    { hours: 8, tasks: [] },
    { hours: 8, tasks: [{ ...task, description: "x".repeat(501) }] },
    { hours: 8, tasks: [{ ...task, time: "0" }] },
    { hours: 8, tasks: [{ ...task, time: "1e3" }] },
    { hours: 8, tasks: [{ ...task, time: "24.1" }] },
    {
      hours: 8,
      tasks: [
        task,
        { ...task, id: "task-2", description: " prepare release notes " },
      ],
    },
  ])("rejects bounded-input violations: %#", ({ hours, tasks }) => {
    expect(() => validateScheduleRequest(hours, tasks)).toThrowError(
      expect.objectContaining({ statusCode: 400, code: "INVALID_INPUT" }),
    );
  });

  it("accepts a trimmed positive decimal estimate", () => {
    expect(() =>
      validateScheduleRequest(8, [{ ...task, time: " 0.25 " }]),
    ).not.toThrow();
  });

  it("calculates micro-dollar cost with conservative ceiling", () => {
    const pricing = {
      version: "test",
      inputMicrosPerMillionTokens: 150_000,
      cachedInputMicrosPerMillionTokens: 75_000,
      outputMicrosPerMillionTokens: 600_000,
    };

    expect(calculateCostMicros(pricing, 1_000_000, 1_000_000)).toBe(750_000);
    expect(calculateCostMicros(pricing, 1_000_000, 1_000_000, 500_000)).toBe(
      712_500,
    );
    expect(calculateCostMicros(pricing, 1, 0)).toBe(1);
    expect(() => calculateCostMicros(pricing, -1, 0)).toThrow(AiUsageError);
    expect(() => calculateCostMicros(pricing, 1, 0, 2)).toThrow(AiUsageError);
  });

  it("scales output capacity with task count inside the model cap", () => {
    expect(outputTokenLimitForTaskCount(1)).toBe(1_200);
    expect(outputTokenLimitForTaskCount(3)).toBe(1_240);
    expect(outputTokenLimitForTaskCount(25)).toBe(7_400);
    expect(() => outputTokenLimitForTaskCount(0)).toThrow(AiUsageError);
    expect(() => outputTokenLimitForTaskCount(26)).toThrow(AiUsageError);
  });

  it("uses UTC budget periods and rounded retry delays", () => {
    const now = new Date("2026-08-01T15:30:10.123Z");

    expect(startOfUtcDay(now).toISOString()).toBe("2026-08-01T00:00:00.000Z");
    expect(secondsUntil(new Date(now.getTime() + 1_001), now)).toBe(2);
    expect(secondsUntil(new Date(now.getTime() - 1_000), now)).toBe(1);
  });

  it("distinguishes retryable transaction races and paid subscriptions", () => {
    expect(isRetryableTransactionError({ code: "P2034" })).toBe(true);
    expect(isRetryableTransactionError({ code: "P2002" })).toBe(true);
    expect(isRetryableTransactionError({ code: "P2025" })).toBe(false);
    expect(isCreditExemptSubscription("active")).toBe(true);
    expect(isCreditExemptSubscription("cancel_at_period_end")).toBe(true);
    expect(isCreditExemptSubscription("past_due")).toBe(false);
  });

  it("refunds only leases that expired before provider ownership", () => {
    expect(recoveryDecisionFor("RESERVED")).toMatchObject({
      status: "FAILED",
      refundCredit: true,
      chargeReservedCost: false,
    });
    expect(recoveryDecisionFor("PROVIDER_STARTED")).toMatchObject({
      status: "OUTCOME_UNKNOWN",
      refundCredit: false,
      chargeReservedCost: true,
    });
    expect(recoveryDecisionFor("SUCCEEDED")).toBeUndefined();
  });

  it("keeps settlement accounting in the domain model", () => {
    expect(
      accountingForSettlement(1_000, {
        kind: "SAFE_FAILURE",
        errorCode: "REJECTED",
      }),
    ).toMatchObject({ actualCostMicros: 0, refundCredit: true });
    expect(
      accountingForSettlement(1_000, {
        kind: "BILLED_FAILURE",
        errorCode: "INVALID_OUTPUT",
        actualCostMicros: 45,
        costEstimated: false,
      }),
    ).toMatchObject({ actualCostMicros: 45, refundCredit: true });
    expect(
      accountingForSettlement(1_000, {
        kind: "UNKNOWN",
        errorCode: "TIMEOUT",
      }),
    ).toMatchObject({
      status: "OUTCOME_UNKNOWN",
      actualCostMicros: 1_000,
      refundCredit: false,
    });
  });

  it("validates schedule names, references, subtask count, and time budget", () => {
    expect(validateScheduleAgainstRequest(validSchedule, [task], 2)).toBe(true);
    expect(
      validateScheduleAgainstRequest(
        { ...validSchedule, tasks: [{ name: "Different", priority: "high" }] },
        [task],
        2,
      ),
    ).toBe(false);
    expect(
      validateScheduleAgainstRequest(
        { ...validSchedule, taskItems: validSchedule.taskItems.slice(0, 2) },
        [task],
        2,
      ),
    ).toBe(false);
    expect(validateScheduleAgainstRequest(validSchedule, [task], 1)).toBe(
      false,
    );
  });
});
