import type { User } from "wasp/entities";
import type { AiAction, AiUsageStatus } from "./constants";

export type AiGuardRequestMeta = Record<string, unknown>;

export type AiGuardExecuteResult<T> = {
  result: T;
  tokensUsed?: number;
  creditsCost?: number;
};

export type AiGuardOptions = {
  user: User;
  action: AiAction;
  idempotencyKey?: string;
  requestMeta?: AiGuardRequestMeta;
};

export type AiQuotaStatus = {
  credits: number;
  isSubscribed: boolean;
  rateLimitMax: number;
  rateLimitUsed: number;
  rateLimitRemaining: number;
  windowResetAt: Date;
};

export type AiUsageLogSummary = {
  id: string;
  createdAt: Date;
  userId: string;
  userEmail: string | null;
  action: string;
  status: AiUsageStatus;
  tokensUsed: number | null;
  creditsCost: number;
  latencyMs: number | null;
  errorMessage: string | null;
};
