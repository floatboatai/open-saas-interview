/**
 * AI Guardian — 自定义异常类
 *
 * 每种守卫拦截场景对应一个具体异常类，
 * 携带结构化错误码和 HTTP 状态码，便于上层统一转换。
 */

import { HttpError } from "wasp/server";
import type { GuardDenied, GuardDenyReason } from "./types";

/**
 * 将 GuardDenied 映射为 Wasp HttpError，携带结构化 data 字段。
 *
 * Warning #7 修复：旧实现仅传 (statusCode, message)，丢失了
 * retryAfterSeconds 和 code 等结构化字段，前端无法程序化处理。
 * 新实现通过 HttpError 的 data 参数传递完整上下文。
 */
export function guardDeniedToHttpError(denied: GuardDenied): HttpError {
  const data: Record<string, unknown> = { code: denied.reason };
  if (denied.retryAfterSeconds !== undefined) {
    data.retryAfterSeconds = denied.retryAfterSeconds;
  }

  switch (denied.reason) {
    case "QUOTA_EXCEEDED":
      return new HttpError(402, denied.message, data);
    case "DUPLICATE_REQUEST":
      return new HttpError(409, denied.message, data);
    case "CONCURRENCY_LOCK":
    case "RATE_LIMIT_EXCEEDED":
      return new HttpError(429, denied.message, data);
    case "SYSTEM_ERROR":
      return new HttpError(500, denied.message, data);
  }
}

/** 根据 GuardDenyReason 获取 HTTP 状态码（供非 Wasp 场景使用） */
export function guardDenyReasonToStatusCode(reason: GuardDenyReason): number {
  switch (reason) {
    case "QUOTA_EXCEEDED":
      return 402;
    case "DUPLICATE_REQUEST":
      return 409;
    case "CONCURRENCY_LOCK":
    case "RATE_LIMIT_EXCEEDED":
      return 429;
    case "SYSTEM_ERROR":
      return 500;
  }
}

/**
 * AI 守护模块的基类异常。
 * 所有守卫拦截抛出的异常均继承自此基类，便于上层统一 instanceof 判断。
 */
export class AiGuardianError extends Error {
  public readonly statusCode: number;
  public readonly code: GuardDenyReason;

  constructor(statusCode: number, code: GuardDenyReason, message: string) {
    super(message);
    this.name = "AiGuardianError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * 并发锁冲突异常。
 * 当 Redis SET NX 或 Prisma 乐观锁检测到同一用户有正在处理的请求时抛出。
 */
export class ConcurrencyLockError extends AiGuardianError {
  constructor(message = "A concurrent request is already being processed.") {
    super(429, "CONCURRENCY_LOCK", message);
    this.name = "ConcurrencyLockError";
  }
}

/**
 * 请求频率超限异常。
 * 滑动窗口内调用次数超过配置上限时抛出。
 */
export class RateLimitExceededError extends AiGuardianError {
  public readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = "Rate limit exceeded.") {
    super(429, "RATE_LIMIT_EXCEEDED", message);
    this.name = "RateLimitExceededError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * 额度耗尽异常。
 * 用户 credits 为 0、日/月调用次数达到上限时抛出。
 */
export class QuotaExceededError extends AiGuardianError {
  public readonly quotaType: "credits" | "daily" | "monthly";

  constructor(
    quotaType: "credits" | "daily" | "monthly",
    message = "AI call quota exceeded.",
  ) {
    super(402, "QUOTA_EXCEEDED", message);
    this.name = "QuotaExceededError";
    this.quotaType = quotaType;
  }
}

/**
 * 重复请求异常。
 * 同一 requestId 正在处理中或已完成时抛出。
 */
export class DuplicateRequestError extends AiGuardianError {
  constructor(message = "Duplicate request detected.") {
    super(409, "DUPLICATE_REQUEST", message);
    this.name = "DuplicateRequestError";
  }
}
