import { createHash } from "node:crypto";
import type { AiTelemetry, AiTelemetryEvent } from "../application/ports";

export const structuredAiTelemetry: AiTelemetry = {
  record(event) {
    const { userId, ...fields } = event;
    const payload = JSON.stringify({
      timestamp: new Date().toISOString(),
      component: "ai-usage-control",
      traceId: event.callId,
      userKey: createHash("sha256").update(userId).digest("hex").slice(0, 16),
      ...fields,
    });

    if (event.level === "error") {
      console.error(payload);
    } else if (event.level === "warn") {
      console.warn(payload);
    } else {
      console.info(payload);
    }
  },
};

export async function recordRecoveryTelemetry(
  event: Omit<AiTelemetryEvent, "name" | "level">,
): Promise<void> {
  await structuredAiTelemetry.record({
    ...event,
    name: "ai.call.recovered",
    level: event.errorCode?.includes("AFTER_PROVIDER") ? "error" : "warn",
  });
}
