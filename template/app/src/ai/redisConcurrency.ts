/**
 * Redis 并发闸门（占位模块，尚未接入 Redis 客户端）
 *
 * 生产环境高并发下，DB count+insert 仍有瓶颈；可用 Redis INCR 做毫秒级闸门：
 *
 * ```typescript
 * const key = `ai:pending:${userId}`;
 * const slots = await redis.incr(key);
 * if (slots > MAX) { await redis.decr(key); throw 429; }
 * try { await callAi(); } finally { await redis.decr(key); }
 * await redis.expire(key, 300); // 防止进程崩溃导致计数泄漏
 * ```
 *
 * 分层原则（与秒杀一致）：
 * - Redis：并发槽闸门（允许短暂偏差，可 TTL 修复）
 * - DB：额度账本 + AiUsage 审计（最终真相）
 *
 * TODO(prod): 接入 ioredis，在 withAiCostGuard 中替换 DB 行锁计数
 * FIXME: Redis 与 DB PENDING 数可能不一致，需定时对账任务 reconcilePendingSlots()
 */

/** TODO(prod): 实现 Redis INCR 占坑，返回当前并发数 */
export async function acquireRedisConcurrencySlot(
  _userId: string,
): Promise<{ acquired: false } | { acquired: true; release: () => Promise<void> }> {
  // 尚未接入 Redis，调用方应回退到 DB 行锁方案（见 aiCostGuard.ts）
  return { acquired: false };
}

/** TODO(prod): 定时对账 — 将 Redis pending 计数与 DB count(PENDING) 对齐 */
export async function reconcilePendingSlots(_userId: string): Promise<void> {
  // noop
}
