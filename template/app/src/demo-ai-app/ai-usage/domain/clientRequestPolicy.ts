const RETAINED_REQUEST_ERROR_CODES = new Set([
  "REQUEST_IN_PROGRESS",
  "CONCURRENT_LIMIT",
  "SETTLEMENT_UNCERTAIN",
  "OUTCOME_UNKNOWN",
]);

export function shouldRetainAiRequestId(errorCode?: string): boolean {
  return errorCode !== undefined && RETAINED_REQUEST_ERROR_CODES.has(errorCode);
}
