/**
 * @author fxbin
 * @description AI 调用频率限流
 *
 * 防止用户在 credits 充足时高频滥用 AI 接口。
 * admission 事务会先按 userId 获取 PostgreSQL advisory transaction lock，
 * 再统计窗口内所有调用尝试并创建 pending reservation。
 *
 * 限流维度：单用户（按 userId）
 * 统计口径：AiCallLog 表内窗口时间戳之后的所有调用尝试。
 * pending/failed 同样占用配额，避免并发突发与失败风暴绕过。
 *
 * 订阅用户与免费用户差异化限流：
 * - 订阅用户阈值更高，匹配其付费身份
 * - 免费用户阈值较低，防止滥用
 *
 * 局限性：未做 IP 级或全局级限流，仅防已认证用户滥用。
 */

/**
 * 限流窗口大小（毫秒）
 * 1 分钟窗口，符合"用户不应连续刷 AI"的直觉
 */
export const RATE_LIMIT_WINDOW_MS = 60 * 1000;

/**
 * 免费用户窗口内允许的最大调用次数
 * 1 分钟内最多 5 次，兼顾正常使用与防滥用
 */
export const RATE_LIMIT_MAX_CALLS_FREE = 5;

/**
 * 订阅用户窗口内允许的最大调用次数
 * 1 分钟内最多 10 次，匹配付费身份
 */
export const RATE_LIMIT_MAX_CALLS_SUBSCRIBED = 10;

/**
 * 限流策略
 * - windowMs 为窗口大小（毫秒）
 * - maxCalls 为窗口内允许的最大调用次数
 */
export interface RateLimitPolicy {
  windowMs: number;
  maxCalls: number;
}

/**
 * 根据订阅状态返回对应的限流策略
 *
 * @param isSubscribed 是否为订阅用户
 * @returns 限流策略
 */
export function getRateLimitPolicy(isSubscribed: boolean): RateLimitPolicy {
  return {
    windowMs: RATE_LIMIT_WINDOW_MS,
    maxCalls: isSubscribed
      ? RATE_LIMIT_MAX_CALLS_SUBSCRIBED
      : RATE_LIMIT_MAX_CALLS_FREE,
  };
}

/**
 * 计算限流重试等待时间（毫秒）
 *
 * @param oldestAttemptAt 窗口内最早一次调用时间，无记录时返回完整窗口
 * @param policy 限流策略
 * @param now 当前时间
 * @returns 距离窗口释放的剩余毫秒数
 */
export function calculateRetryAfterMs(
  oldestAttemptAt: Date | null,
  policy: RateLimitPolicy,
  now: Date,
): number {
  if (!oldestAttemptAt) {
    return policy.windowMs;
  }
  return Math.max(
    0,
    policy.windowMs - (now.getTime() - oldestAttemptAt.getTime()),
  );
}

/**
 * 将毫秒数转换为人类可读的中文提示
 * 例如：65000 → "1 分钟 5 秒"
 *
 * @param ms 毫秒数
 * @returns 中文可读时间字符串
 */
export function formatRetryAfter(ms: number): string {
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (minutes > 0) {
    parts.push(`${minutes} 分钟`);
  }
  if (seconds > 0) {
    parts.push(`${seconds} 秒`);
  }
  return parts.length > 0 ? parts.join(" ") : "稍候";
}
