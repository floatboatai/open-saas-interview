/**
 * AI Guardian — 环境变量 Zod Schema
 *
 * 所有 AI 守护模块的配置项均带有合理默认值，
 * 确保本地开发环境无需额外配置即可启动（Redis 连接失败时自动降级到 DB 模式）。
 */
import * as z from "zod";

export const aiGuardianEnvSchema = z.object({
  /**
   * Redis 连接 URL。
   * 默认指向本地 Redis；连接失败时 redis-client 自动降级到 DB 乐观锁模式，
   * 因此本地开发无需安装 Redis。
   */
  AI_GUARDIAN_REDIS_URL: z.string().default("redis://127.0.0.1:6379"),

  /** 单用户每分钟最大 AI 调用次数（滑动窗口） */
  AI_GUARDIAN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).default(5),

  /** 单用户每小时最大 AI 调用次数（滑动窗口） */
  AI_GUARDIAN_RATE_LIMIT_PER_HOUR: z.coerce.number().int().min(0).default(30),

  /** 免费用户每日 AI 调用上限，0 表示不限制 */
  AI_GUARDIAN_DAILY_LIMIT_FREE: z.coerce.number().int().min(0).default(10),

  /** 付费用户每日 AI 调用上限，0 表示不限制 */
  AI_GUARDIAN_DAILY_LIMIT_PAID: z.coerce.number().int().min(0).default(50),

  /** 免费用户每月 AI 调用上限，0 表示不限制 */
  AI_GUARDIAN_MONTHLY_LIMIT_FREE: z.coerce.number().int().min(0).default(100),

  /** 付费用户每月 AI 调用上限，0 表示不限制 */
  AI_GUARDIAN_MONTHLY_LIMIT_PAID: z.coerce.number().int().min(0).default(1000),

  /** 每 1K prompt tokens 的估算成本（USD），用于管理后台成本仪表盘 */
  AI_GUARDIAN_COST_PER_1K_PROMPT_TOKENS: z.coerce.number().min(0).default(0.0015),

  /** 每 1K completion tokens 的估算成本（USD） */
  AI_GUARDIAN_COST_PER_1K_COMPLETION_TOKENS: z.coerce.number().min(0).default(0.002),

  /**
   * 分布式锁 TTL（毫秒）。
   * 默认 180 秒以覆盖 OpenAI 高负载 P99 延迟；
   * 超时后 Lua 脚本保证安全释放，防止误删其他请求的锁。
   */
  AI_GUARDIAN_LOCK_TTL_MS: z.coerce.number().int().min(1000).default(180_000),

  /**
   * 日/月配额重置使用的 IANA 时区（如 Asia/Shanghai、America/New_York）。
   * 默认 UTC。
   */
  AI_GUARDIAN_QUOTA_TIMEZONE: z.string().default("UTC"),
});

export type AiGuardianEnv = z.infer<typeof aiGuardianEnvSchema>;
