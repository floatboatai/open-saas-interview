import type { AiCallRejectionReason } from "./aiCallControl";

type BaseAuditEvent = {
  userId: string;
  operation: string;
  callId?: string;
  retryAfterSeconds?: number;
};

export type AiCallAuditEvent =
  | (BaseAuditEvent & {
      event: "AI_CALL_REJECTED" | "AI_CALL_REJECTION_SUPPRESSED";
      reason: AiCallRejectionReason;
      persisted: boolean;
    })
  | (BaseAuditEvent & {
      event: "AI_CALL_IDEMPOTENCY_CONFLICT";
      code: string;
    })
  | (BaseAuditEvent & {
      event: "AI_CALL_PROVIDER_FAILED";
      code: string;
    });

export type AiCallAuditLogger = {
  log(event: AiCallAuditEvent): void;
};

export function createAiCallAuditLogger({
  sink = (event) => console.info(JSON.stringify(event)),
  now = Date.now,
}: {
  sink?: (event: AiCallAuditEvent) => void;
  now?: () => number;
} = {}): AiCallAuditLogger {
  let activeBucket = -1;
  const sampledSuppressedRejections = new Set<string>();

  return {
    log(event) {
      if (event.event !== "AI_CALL_REJECTION_SUPPRESSED") {
        sink(event);
        return;
      }

      const bucket = Math.floor(now() / 60_000);
      if (bucket !== activeBucket) {
        activeBucket = bucket;
        sampledSuppressedRejections.clear();
      }
      const sampleKey = `${event.userId}:${event.reason}`;
      if (sampledSuppressedRejections.has(sampleKey)) {
        return;
      }
      sampledSuppressedRejections.add(sampleKey);
      sink(event);
    },
  };
}

export const aiCallAuditLogger = createAiCallAuditLogger();
