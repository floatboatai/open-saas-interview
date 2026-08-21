/**
 * AI 调用防护模块
 * 包含：滑动窗口限流器 + 并发锁
 */

interface RateLimitEntry {
  timestamps: number[];
}

interface RateLimitResult {
  allowed: boolean;
  retryAfterMs?: number;
  remaining: number;
  limit: number;
}

interface RateLimitStatus {
  perMinute: number;
  perHour: number;
  remaining: number;
  maxPerMinute: number;
  maxPerHour: number;
}

class RateLimiter {
  private store = new Map<string, RateLimitEntry>();
  private readonly maxPerMinute: number;
  private readonly maxPerHour: number;

  constructor(maxPerMinute = 20, maxPerHour = 100) {
    this.maxPerMinute = maxPerMinute;
    this.maxPerHour = maxPerHour;
  }

  check(userId: string, _modelName?: string): RateLimitResult {
    const key = `${userId}:${_modelName ?? "default"}`;
    const now = Date.now();
    const oneMinuteAgo = now - 60 * 1000;
    const oneHourAgo = now - 60 * 60 * 1000;

    let entry = this.store.get(key);
    if (!entry) {
      entry = { timestamps: [] };
      this.store.set(key, entry);
    }

    // 清理过期记录
    entry.timestamps = entry.timestamps.filter((t) => t > oneHourAgo);

    const minuteCount = entry.timestamps.filter((t) => t > oneMinuteAgo).length;
    const hourCount = entry.timestamps.length;

    if (minuteCount >= this.maxPerMinute) {
      const oldestInWindow = entry.timestamps
        .filter((t) => t > oneMinuteAgo)
        .sort((a, b) => a - b)[0];
      return {
        allowed: false,
        retryAfterMs: oldestInWindow + 60 * 1000 - now,
        remaining: 0,
        limit: this.maxPerMinute,
      };
    }

    if (hourCount >= this.maxPerHour) {
      const oldestInWindow = entry.timestamps.sort((a, b) => a - b)[0];
      return {
        allowed: false,
        retryAfterMs: oldestInWindow + 60 * 60 * 1000 - now,
        remaining: 0,
        limit: this.maxPerHour,
      };
    }

    // 记录本次请求
    entry.timestamps.push(now);

    return {
      allowed: true,
      remaining: Math.min(
        this.maxPerMinute - minuteCount - 1,
        this.maxPerHour - hourCount - 1,
      ),
      limit: this.maxPerMinute,
    };
  }

  getStatus(userId: string): RateLimitStatus {
    const now = Date.now();
    const oneMinuteAgo = now - 60 * 1000;
    const oneHourAgo = now - 60 * 60 * 1000;

    let perMinuteCount = 0;
    let perHourCount = 0;

    // 统计该用户所有模型的调用
    for (const [key, entry] of this.store.entries()) {
      if (key.startsWith(`${userId}:`)) {
        perMinuteCount += entry.timestamps.filter(
          (t) => t > oneMinuteAgo,
        ).length;
        perHourCount += entry.timestamps.filter((t) => t > oneHourAgo).length;
      }
    }

    return {
      perMinute: perMinuteCount,
      perHour: perHourCount,
      remaining: Math.max(
        0,
        Math.min(
          this.maxPerMinute - perMinuteCount,
          this.maxPerHour - perHourCount,
        ),
      ),
      maxPerMinute: this.maxPerMinute,
      maxPerHour: this.maxPerHour,
    };
  }

  /** 清理过期数据（定期调用） */
  cleanup(): void {
    const oneHourAgo = Date.now() - 60 * 60 * 1000;
    for (const [key, entry] of this.store.entries()) {
      entry.timestamps = entry.timestamps.filter((t) => t > oneHourAgo);
      if (entry.timestamps.length === 0) {
        this.store.delete(key);
      }
    }
  }
}

class ConcurrencyGuard {
  private activeRequests = new Set<string>();

  acquire(userId: string): boolean {
    if (this.activeRequests.has(userId)) {
      return false;
    }
    this.activeRequests.add(userId);
    return true;
  }

  release(userId: string): void {
    this.activeRequests.delete(userId);
  }

  isActive(userId: string): boolean {
    return this.activeRequests.has(userId);
  }
}

export const rateLimiter = new RateLimiter(20, 100);
export const concurrencyGuard = new ConcurrencyGuard();

// 每 10 分钟清理一次过期数据
setInterval(() => rateLimiter.cleanup(), 10 * 60 * 1000);
