import { describe, expect, it } from "vitest";
import { getAiEnvConfig } from "./env";

describe("AI env config", () => {
  it("uses defaults when env vars are missing", () => {
    expect(getAiEnvConfig({})).toEqual({
      freeUserMaxRequestsPerMinute: 5,
      subscribedUserMaxRequestsPerMinute: 20,
      rateLimitWindowMs: 60_000,
      pendingLogTimeoutMs: 900_000,
    });
  });

  it("parses valid overrides", () => {
    expect(
      getAiEnvConfig({
        AI_FREE_USER_MAX_REQUESTS_PER_MINUTE: "8",
        AI_SUBSCRIBED_USER_MAX_REQUESTS_PER_MINUTE: "30",
        AI_RATE_LIMIT_WINDOW_MS: "120000",
        AI_PENDING_LOG_TIMEOUT_MS: "600000",
      }),
    ).toEqual({
      freeUserMaxRequestsPerMinute: 8,
      subscribedUserMaxRequestsPerMinute: 30,
      rateLimitWindowMs: 120_000,
      pendingLogTimeoutMs: 600_000,
    });
  });
});
