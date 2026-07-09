import { beforeEach, describe, expect, it, vi } from "vitest";

const mockUsageLedger = vi.hoisted(() => ({
  failAiCallAndRefund: vi.fn(),
  listExpiredPendingAiCalls: vi.fn(),
}));

vi.mock("./usageLedger", () => mockUsageLedger);

describe("AI usage cleanup job wiring", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    delete process.env.AI_PENDING_CALL_TIMEOUT_MS;
    delete process.env.AI_PENDING_CLEANUP_BATCH_SIZE;
  });

  it("passes the configured batch size to expired pending-call lookup", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-08T06:15:00.000Z"));
    process.env.AI_PENDING_CALL_TIMEOUT_MS = "900000";
    process.env.AI_PENDING_CLEANUP_BATCH_SIZE = "25";

    const { cleanupPendingAiCallsJob } = await import("./jobs");
    mockUsageLedger.listExpiredPendingAiCalls.mockResolvedValue([
      { id: "ledger-1" },
      { id: "ledger-2" },
    ]);
    mockUsageLedger.failAiCallAndRefund.mockResolvedValue(undefined);
    const consoleInfo = vi
      .spyOn(console, "info")
      .mockImplementation(() => undefined);

    await cleanupPendingAiCallsJob();

    expect(mockUsageLedger.listExpiredPendingAiCalls).toHaveBeenCalledWith(
      new Date("2026-07-08T06:00:00.000Z"),
      25,
    );
    expect(mockUsageLedger.failAiCallAndRefund).toHaveBeenCalledTimes(2);
    expect(consoleInfo).toHaveBeenCalledWith(
      "Cleaned up 2 expired pending AI calls.",
    );
  });
});
