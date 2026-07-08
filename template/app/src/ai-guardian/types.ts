/**
 * AI Guardian — 模块共享类型定义
 *
 * 定义了守卫链全生命周期的输入、输出及内部状态类型，
 * 确保分布式锁、限流器、幂等守卫和配额服务之间的契约一致性。
 */

/** 审计日志中的调用状态枚举（含占位状态 PROCESSING） */
export const AiCallStatus = {
  SUCCESS: "SUCCESS",
  RATE_LIMITED: "RATE_LIMITED",
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
  DUPLICATE: "DUPLICATE",
  CONCURRENCY_LOCK: "CONCURRENCY_LOCK",
  ERROR: "ERROR",
  /** DB 降级模式的幂等占位记录，正常流程中会被清理 */
  PROCESSING: "PROCESSING",
} as const;

export type AiCallStatusValue = (typeof AiCallStatus)[keyof typeof AiCallStatus];

/** 守卫拒绝原因的 discriminated union，便于前端精确匹配错误码 */
export type GuardDenyReason =
  | "CONCURRENCY_LOCK"
  | "RATE_LIMIT_EXCEEDED"
  | "QUOTA_EXCEEDED"
  | "DUPLICATE_REQUEST"
  | "SYSTEM_ERROR";

/** AiGuardian.enter() 的输入参数 */
export interface GuardEnterInput {
  userId: string;
  action: string;
  requestId: string;
  isPaidUser: boolean;
}

/**
 * 当前配额余量快照。
 * 注意：creditsRemaining 为预估值（基于 enter 阶段读取的 credits - 1），
 * 实际扣减发生在 exit() 阶段的 settle() 调用中，若 settle 失败则与真实余额不一致。
 */
export interface QuotaSnapshot {
  /** 预估剩余 credits（预估值，非实时余额） */
  creditsRemaining: number;
  dailyCallsRemaining: number;
  monthlyCallsRemaining: number;
}

/** GuardResult 成功分支：携带锁句柄和配额余量，供 exit() 和调用方使用 */
export interface GuardAllowed {
  allowed: true;
  traceId: string;
  /** 分布式锁句柄，必须传递给 exit() 以安全释放 */
  lockHandle: LockHandle;
  /** 用户是否为付费订阅用户，exit() 据此决定是否扣减 credits */
  isPaidUser: boolean;
  /** 当前配额余量快照（creditsRemaining 为预估值） */
  quota: QuotaSnapshot;
}

/** GuardResult 拒绝分支：携带拒绝原因和用户提示消息 */
export interface GuardDenied {
  allowed: false;
  traceId: string;
  reason: GuardDenyReason;
  message: string;
  retryAfterSeconds?: number;
}

/** AiGuardian.enter() 的返回结果（discriminated union） */
export type GuardResult = GuardAllowed | GuardDenied;

/** AiGuardian.exit() 的输入参数 */
export interface GuardExitInput {
  userId: string;
  action: string;
  traceId: string;
  requestId: string;
  /** enter() 返回的锁句柄，exit() 据此释放分布式锁 */
  lockHandle: LockHandle;
  /** enter() 阶段确定的付费状态，exit() 据此决定是否扣减 credits */
  isPaidUser: boolean;
  promptTokens: number;
  completionTokens: number;
  model: string;
  durationMs: number;
  status: "SUCCESS" | "ERROR";
  errorMessage?: string;
}

/**
 * 分布式锁的句柄，用于安全释放。
 * 使用可辨识联合区分已获取/未获取状态：
 * - acquired=true 时携带 lockToken，Lua 释放脚本通过比对 token 防止 TTL 过期后误删
 * - acquired=false 时无 lockToken，调用 release() 会被守卫跳过
 */
export type LockHandle =
  | { lockKey: string; acquired: true; lockToken: string }
  | { lockKey: string; acquired: false };

/** 滑动窗口限流检查结果 */
export interface RateLimitCheckResult {
  allowed: boolean;
  remainingRequests: number;
  retryAfterSeconds: number;
}

/** 幂等性检查结果 */
export interface IdempotencyCheckResult {
  isDuplicate: boolean;
}

/** 配额检查结果 */
export interface QuotaCheckResult {
  allowed: boolean;
  reason?: "CREDITS_EXHAUSTED" | "DAILY_LIMIT_REACHED" | "MONTHLY_LIMIT_REACHED";
  creditsRemaining: number;
  dailyCallsRemaining: number;
  monthlyCallsRemaining: number;
  /** DB 真实付费状态（从 DB 实时读取，与调用方传入的 isPaidUser 可能不一致） */
  isPaidUser?: boolean;
}

/**
 * Prisma 事务客户端的最小接口约束。
 * 包含 AI Guardian 模块和 demo-ai-app 模块在 $transaction 回调中需要的 delegate。
 * 替代 `unknown` 类型，消除调用方的 `as` 断言。
 */
export interface PrismaTransactionClient {
  user: {
    updateMany(args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }): Promise<{ count: number }>;
  };
  gptResponse: {
    create(args: { data: Record<string, unknown> }): Promise<unknown>;
  };
  aiAuditLog: {
    delete(args: { where: Record<string, unknown> }): Promise<{ id: string }>;
    create(args: { data: Record<string, unknown> }): Promise<{ id: string }>;
  };
}

/** 幂等检查时仅需的审计记录字段 */
export interface IdempotencyAuditRecord {
  id: string;
  status: string;
}

/**
 * Prisma User delegate 的最小接口约束。
 * 通过接口抽象避免直接依赖全局 prisma 实例，便于单元测试 Mock。
 */
export interface UserDelegate {
  findUnique(args: { where: { id: string } }): Promise<UserRecord | null>;
  updateMany(args: {
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  }): Promise<{ count: number }>;
  update(args: {
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  }): Promise<UserRecord>;
}

/** 从 Prisma User model 中提取的最小字段集合 */
export interface UserRecord {
  id: string;
  credits: number;
  creditsVersion: number;
  aiDailyCallCount: number;
  aiDailyCallDate: string;
  aiMonthlyCallCount: number;
  aiMonthlyCallMonth: string;
  subscriptionStatus: string | null;
}

/**
 * Prisma AiAuditLog delegate 的最小接口约束。
 */
export interface AuditLogDelegate {
  findUnique(args: {
    where: Record<string, unknown>;
    select?: Record<string, boolean>;
  }): Promise<IdempotencyAuditRecord | null>;
  create(args: { data: Record<string, unknown> }): Promise<{ id: string }>;
  findMany(args: {
    where?: Record<string, unknown>;
    orderBy?: Record<string, string>;
    skip?: number;
    take?: number;
  }): Promise<AuditLogRecord[]>;
  count(args: { where?: Record<string, unknown> }): Promise<number>;
  /** 删除记录（用于清理幂等占位记录） */
  delete(args: { where: Record<string, unknown> }): Promise<{ id: string }>;
}

/**
 * AI 调用响应的 _meta 元数据结构。
 * 包含 traceId、token 用量和配额快照，供前端展示和调试。
 */
export interface AiGuardMeta {
  traceId: string;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  /** 配额快照（creditsRemaining 为预估值） */
  quota: QuotaSnapshot;
}

/** 审计日志记录的运行时类型 */
export interface AuditLogRecord {
  id: string;
  createdAt: Date;
  userId: string;
  traceId: string;
  requestId: string;
  action: string;
  status: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  model: string;
  estimatedCostUsd: number;
  durationMs: number;
  errorMessage: string | null;
}
