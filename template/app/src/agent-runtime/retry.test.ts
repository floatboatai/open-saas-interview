import { describe, expect, it, vi } from "vitest";
import { withRetry } from "./retry";
import { AgentRuntimeError } from "./types";

describe("Agent Runtime retry policy", () => {
  it("retries transient failures and returns the successful result", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(
        new AgentRuntimeError("temporary", "PROVIDER_TRANSIENT", true),
      )
      .mockResolvedValue("ok");
    const sleep = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

    await expect(
      withRetry(
        operation,
        { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 },
        sleep,
      ),
    ).resolves.toBe("ok");
    expect(operation).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("does not retry permanent safety failures", async () => {
    const operation = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new AgentRuntimeError("unsafe", "SECURITY", false));
    await expect(
      withRetry(operation, { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 }),
    ).rejects.toMatchObject({ category: "SECURITY" });
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
