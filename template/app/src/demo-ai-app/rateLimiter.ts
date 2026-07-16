/**
 * 内存滑动窗口限流器
 *
 * 双层限流：
 *   - 订阅用户：30 requests / 60s
 *   - 非订阅用户：5 requests / 60s
 */

interface RateLimitEntry {
  timestamps: number[];
}

const buckets = new Map<string, RateLimitEntry>();

const SUBSCRIBED_LIMIT = 30;
const UNSUBSCRIBED_LIMIT = 5;
const WINDOW_MS = 60_000;

/**
 * 检查是否超过限流。返回 true 表示被限流。
 */
export function isRateLimited(
  userId: string,
  isSubscribed: boolean
): boolean {
  const maxRequests = isSubscribed ? SUBSCRIBED_LIMIT : UNSUBSCRIBED_LIMIT;
  const now = Date.now();

  let entry = buckets.get(userId);
  if (!entry) {
    entry = { timestamps: [] };
    buckets.set(userId, entry);
  }

  // 清理窗口外的旧记录
  entry.timestamps = entry.timestamps.filter((t) => now - t < WINDOW_MS);

  if (entry.timestamps.length >= maxRequests) {
    return true; // 被限流
  }

  entry.timestamps.push(now);
  return false;
}

/**
 * 测试/调试用：清空所有限流记录
 */
export function clearRateLimits(): void {
  buckets.clear();
}
