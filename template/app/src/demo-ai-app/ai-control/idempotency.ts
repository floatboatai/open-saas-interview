import { timingSafeEqual } from "node:crypto";

export type AiInvocationStatus =
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "OUTCOME_UNKNOWN";

export type ExistingInvocationDecision =
  | { kind: "CONFLICT"; code: "IDEMPOTENCY_KEY_REUSED" }
  | { kind: "IN_PROGRESS" }
  | {
      kind: "TERMINAL";
      status: Exclude<AiInvocationStatus, "RUNNING">;
    };

export function decideExistingInvocation(input: {
  existingStatus: AiInvocationStatus;
  storedPayloadHash: string;
  incomingPayloadHash: string;
}): ExistingInvocationDecision {
  if (!safeHashEqual(input.storedPayloadHash, input.incomingPayloadHash)) {
    return { kind: "CONFLICT", code: "IDEMPOTENCY_KEY_REUSED" };
  }
  if (input.existingStatus === "RUNNING") {
    return { kind: "IN_PROGRESS" };
  }
  return { kind: "TERMINAL", status: input.existingStatus };
}

const KEY_RETAINING_OUTCOMES = new Set([
  "AI_ADMISSION_BUSY",
  "AI_CREDIT_REQUIRED",
  "AI_ATTEMPT_RATE_LIMITED",
  "AI_CONCURRENCY_LIMITED",
  "AI_DISPATCH_RATE_LIMITED",
  "AI_OPERATION_DISABLED",
  "AI_INPUT_LIMIT_EXCEEDED",
  "AI_REQUEST_IN_PROGRESS",
]);

export function shouldRetainIdempotencyKey(outcome: string): boolean {
  return KEY_RETAINING_OUTCOMES.has(outcome);
}

function safeHashEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "utf8");
  const rightBuffer = Buffer.from(right, "utf8");
  return (
    leftBuffer.byteLength === rightBuffer.byteLength &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}
