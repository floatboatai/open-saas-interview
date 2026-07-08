/**
 * AI Guardian — 运行时配置读取
 *
 * 从经 Wasp 校验的 process.env 读取配置，统一处理 0 = 不限制 等语义。
 */
import {
  DEFAULT_LOCK_TTL_MS,
  DEFAULT_QUOTA_LIMITS,
  DEFAULT_RATE_LIMITS,
  DEFAULT_TOKEN_PRICES,
} from "./constants";

function parseEnvInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return parsed;
}

function parseEnvFloat(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return parsed;
}

export function getLockTtlMs(): number {
  const parsed = parseEnvInt("AI_GUARDIAN_LOCK_TTL_MS", DEFAULT_LOCK_TTL_MS);
  return parsed > 0 ? parsed : DEFAULT_LOCK_TTL_MS;
}

/** 0 表示不启用该窗口限流 */
export function getRateLimitPerMinute(): number {
  return parseEnvInt(
    "AI_GUARDIAN_RATE_LIMIT_PER_MINUTE",
    DEFAULT_RATE_LIMITS.PER_MINUTE,
  );
}

/** 0 表示不启用该窗口限流 */
export function getRateLimitPerHour(): number {
  return parseEnvInt(
    "AI_GUARDIAN_RATE_LIMIT_PER_HOUR",
    DEFAULT_RATE_LIMITS.PER_HOUR,
  );
}

export function getDailyLimitFree(): number {
  return parseEnvInt(
    "AI_GUARDIAN_DAILY_LIMIT_FREE",
    DEFAULT_QUOTA_LIMITS.DAILY_FREE,
  );
}

export function getDailyLimitPaid(): number {
  return parseEnvInt(
    "AI_GUARDIAN_DAILY_LIMIT_PAID",
    DEFAULT_QUOTA_LIMITS.DAILY_PAID,
  );
}

export function getMonthlyLimitFree(): number {
  return parseEnvInt(
    "AI_GUARDIAN_MONTHLY_LIMIT_FREE",
    DEFAULT_QUOTA_LIMITS.MONTHLY_FREE,
  );
}

export function getMonthlyLimitPaid(): number {
  return parseEnvInt(
    "AI_GUARDIAN_MONTHLY_LIMIT_PAID",
    DEFAULT_QUOTA_LIMITS.MONTHLY_PAID,
  );
}

export function getTokenPrices(): {
  promptPer1k: number;
  completionPer1k: number;
} {
  return {
    promptPer1k: parseEnvFloat(
      "AI_GUARDIAN_COST_PER_1K_PROMPT_TOKENS",
      DEFAULT_TOKEN_PRICES.PROMPT_PER_1K,
    ),
    completionPer1k: parseEnvFloat(
      "AI_GUARDIAN_COST_PER_1K_COMPLETION_TOKENS",
      DEFAULT_TOKEN_PRICES.COMPLETION_PER_1K,
    ),
  };
}

/** 配额日/月重置使用的 IANA 时区，默认 UTC */
export function getQuotaTimezone(): string {
  const tz = process.env.AI_GUARDIAN_QUOTA_TIMEZONE?.trim();
  return tz && tz.length > 0 ? tz : "UTC";
}

/**
 * 按配置时区返回指定时刻的配额统计用日期字符串。
 * en-CA locale 输出 YYYY-MM-DD 格式。
 */
export function getQuotaDateStringsForDate(date: Date): {
  todayStr: string;
  currentMonth: string;
} {
  const timeZone = getQuotaTimezone();
  const todayStr = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  return {
    todayStr,
    currentMonth: todayStr.slice(0, 7),
  };
}

/** 按配置时区返回当前时刻的配额统计用日期字符串 */
export function getQuotaDateStrings(): {
  todayStr: string;
  currentMonth: string;
} {
  return getQuotaDateStringsForDate(new Date());
}

/** PROCESSING 占位超过此时间视为僵死请求，触发配额回滚 */
export function getStaleReservationMs(): number {
  return getLockTtlMs() + 30_000;
}
