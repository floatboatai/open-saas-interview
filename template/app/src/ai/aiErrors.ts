import { HttpError } from "wasp/server";

export const AiErrorCode = {
  CreditInsufficient: "AI_CREDIT_INSUFFICIENT",
  DailyLimitExceeded: "AI_DAILY_LIMIT_EXCEEDED",
  ConcurrencyLimit: "AI_CONCURRENCY_LIMIT",
  DuplicateRequest: "AI_DUPLICATE_REQUEST",
  ProviderError: "AI_PROVIDER_ERROR",
  InvalidRequest: "AI_INVALID_REQUEST",
} as const;

export type AiErrorCodeValue = (typeof AiErrorCode)[keyof typeof AiErrorCode];

export class AiCostError extends HttpError {
  readonly code: AiErrorCodeValue;

  constructor(status: number, code: AiErrorCodeValue, message: string) {
    super(status, message);
    this.code = code;
  }
}

export function throwAiCostError(
  status: number,
  code: AiErrorCodeValue,
  message: string,
): never {
  throw new AiCostError(status, code, message);
}
