import { HttpError } from "wasp/server";

export const AiErrorCode = {
  CreditInsufficient: "AI_CREDIT_INSUFFICIENT",
  DailyLimitExceeded: "AI_DAILY_LIMIT_EXCEEDED",
  ConcurrencyLimit: "AI_CONCURRENCY_LIMIT",
  DuplicateRequest: "AI_DUPLICATE_REQUEST",
  RequestProcessing: "AI_REQUEST_PROCESSING",
  ProviderError: "AI_PROVIDER_ERROR",
  InvalidRequest: "AI_INVALID_REQUEST",
} as const;

export type AiErrorCodeValue = (typeof AiErrorCode)[keyof typeof AiErrorCode];

export class AiCostError extends HttpError {
  readonly code: AiErrorCodeValue;
  /** 进行中的请求 ID，客户端可据此轮询或等待 */
  readonly requestId?: string;

  constructor(
    status: number,
    code: AiErrorCodeValue,
    message: string,
    requestId?: string,
  ) {
    super(status, message);
    this.code = code;
    this.requestId = requestId;
  }
}

export function throwAiCostError(
  status: number,
  code: AiErrorCodeValue,
  message: string,
  requestId?: string,
): never {
  throw new AiCostError(status, code, message, requestId);
}
