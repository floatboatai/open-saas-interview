const DEFINITE_TRANSACTION_ABORT_CODES = new Set([
  "55P03",
  "57014",
  "P2024",
  "P2028",
  "P2034",
]);

export function postgresErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;

  const meta = "meta" in error ? error.meta : null;
  if (meta && typeof meta === "object" && "code" in meta) {
    const code = meta.code;
    if (typeof code === "string") return code;
  }

  if ("cause" in error) {
    const nested = postgresErrorCode(error.cause);
    if (nested) return nested;
  }

  if ("code" in error) {
    const code = error.code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
      return code;
    }
  }
  return null;
}

export function isDefiniteTransactionAbort(error: unknown): boolean {
  const code = postgresErrorCode(error);
  if (code && DEFINITE_TRANSACTION_ABORT_CODES.has(code)) return true;

  const message = errorMessage(error);
  return /lock timeout|statement timeout|canceling statement due to/i.test(
    message,
  );
}

export function isCommitOutcomeUnknown(error: unknown): boolean {
  const code = postgresErrorCode(error);
  if (code === "P1001" || code === "P1017") return true;
  return /connection (?:was )?(?:closed|lost|reset)|server has closed the connection|can't reach database server/i.test(
    errorMessage(error),
  );
}

export function isRetryableDatabaseError(error: unknown): boolean {
  return isDefiniteTransactionAbort(error) || isCommitOutcomeUnknown(error);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    return typeof error.message === "string" ? error.message : "";
  }
  return "";
}
