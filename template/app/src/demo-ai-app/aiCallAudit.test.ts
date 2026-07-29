import { describe, expect, it } from "vitest";
import { createAiCallAuditLogger, type AiCallAuditEvent } from "./aiCallAudit";

describe("AI call audit logging", () => {
  it("emits only the explicit sanitized metadata contract", () => {
    const captured: string[] = [];
    const logger = createAiCallAuditLogger({
      sink: (event) => captured.push(JSON.stringify(event)),
      now: () => 120_000,
    });
    const event: AiCallAuditEvent = {
      event: "AI_CALL_REJECTED",
      userId: "user-1",
      operation: "generateGptResponse",
      reason: "QUOTA",
      persisted: true,
    };

    logger.log(event);

    expect(captured).toEqual([JSON.stringify(event)]);
    expect(captured[0]).not.toContain("Prepare interview");
    expect(captured[0]).not.toContain("OPENAI_API_KEY");
    expect(captured[0]).not.toContain("sk-");
  });

  it("samples suppressed rejection events once per process/user/reason/bucket", () => {
    const captured: AiCallAuditEvent[] = [];
    let now = 120_000;
    const logger = createAiCallAuditLogger({
      sink: (event) => captured.push(event),
      now: () => now,
    });
    const event: AiCallAuditEvent = {
      event: "AI_CALL_REJECTION_SUPPRESSED",
      userId: "user-1",
      operation: "generateGptResponse",
      reason: "RATE_LIMIT",
      persisted: false,
      retryAfterSeconds: 10,
    };

    logger.log(event);
    logger.log(event);
    now += 60_000;
    logger.log(event);

    expect(captured).toHaveLength(2);
  });
});
