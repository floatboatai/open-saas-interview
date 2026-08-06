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

/**
 * Wasp wraps HttpError data in the HTTP response shape `{ message, data }`
 * before assigning that full response to WaspHttpError.data on the client.
 */
export function extractAiErrorCode(error: unknown): string | undefined {
  if (!isRecord(error) || !isRecord(error.data)) return undefined;
  const httpErrorData = error.data.data;
  if (!isRecord(httpErrorData)) return undefined;
  return typeof httpErrorData.code === "string"
    ? httpErrorData.code
    : undefined;
}

export function shouldRetainClientIdempotencyKey(
  outcome: string | undefined,
): boolean {
  return outcome === undefined || KEY_RETAINING_OUTCOMES.has(outcome);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
