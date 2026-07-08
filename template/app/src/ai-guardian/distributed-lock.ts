/**
 * AI Guardian — 双模式分布式锁
 *
 * 提供 Redis 优先、DB 降级的分布式互斥锁实现：
 * - Redis 模式：使用 SET NX PX 原子命令获取锁，Lua 脚本安全释放（防止过期误删）
 * - DB 降级模式：acquire 返回 true（放行），由上层 QuotaService 的 Prisma 乐观锁兜底
 *
 * 设计决策：
 * - 每次 acquire 生成唯一 lockToken（UUID），Lua 释放时校验 token 匹配
 *   原因：若所有锁使用相同常量 value，当锁 A 的 TTL 过期后锁 B 获取同名锁，
 *   锁 A 的 release 调用会因 value 相同而误删锁 B（Critical #1 修复）
 * - DB 降级时 acquire 返回 true 而非 false，因为真正的并发控制交给 Prisma creditsVersion 乐观锁
 */
import { randomUUID } from "node:crypto";

import { getLockTtlMs } from "./config";
import { MODULE_NAME, REDIS_KEY_PREFIX } from "./constants";
import { getRedis } from "./redis-client";
import type { LockHandle } from "./types";

/** Lua 脚本：仅在 key 的 value 与传入的唯一 token 匹配时才删除 */
const SAFE_RELEASE_LUA_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  else
    return 0
  end
`;

/** Lua 脚本：校验 token 后延长锁 TTL，防止长耗时 AI 调用期间锁过期 */
const SAFE_EXTEND_LUA_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("pexpire", KEYS[1], ARGV[2])
  else
    return 0
  end
`;

/**
 * 分布式锁服务。
 *
 * 提供 acquire / release / forceRelease 三个核心操作，
 * 内部自动根据 Redis 可用性选择 Redis 或 DB 降级模式。
 */
export class DistributedLock {
  /**
   * 尝试获取指定 key 的分布式锁。
   *
   * 每次成功获取时生成唯一 lockToken（UUID），确保：
   * - 锁 A 过期后锁 B 获取同名 key 时，两者 token 不同
   * - 锁 A 的 release 调用不会误删锁 B（Lua 脚本 token 校验不通过）
   *
   * @param lockKey - 锁的唯一标识（建议格式：`{prefix}{userId}:{action}`）
   * @returns LockHandle 句柄，acquired=true 时携带 lockToken
   */
  public static async acquire(lockKey: string): Promise<LockHandle> {
    const fullKey = REDIS_KEY_PREFIX.LOCK + lockKey;
    const redis = getRedis();

    if (redis) {
      // 每次获取锁生成唯一 token，解决常量 value 导致的 Lua 校验失效问题
      const lockToken = randomUUID();
      try {
        const result = await redis.set(
          fullKey,
          lockToken,
          "PX",
          getLockTtlMs(),
          "NX",
        );
        if (result === "OK") {
          return { lockKey: fullKey, acquired: true as const, lockToken };
        }
        return { lockKey: fullKey, acquired: false as const };
      } catch (err) {
        // Redis 操作异常时 fail-closed，交由上层返回 CONCURRENCY_LOCK
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: "WARN",
            module: MODULE_NAME,
            action: "lock_acquire_error",
            error: err instanceof Error ? err.message : String(err),
          }),
        );
        return { lockKey: fullKey, acquired: false as const };
      }
    }

    // DB 降级模式：生成 token 保持一致性，放行交由 Prisma 乐观锁
    return { lockKey: fullKey, acquired: true as const, lockToken: randomUUID() };
  }

  /**
   * 安全释放锁。
   * 使用 Lua 脚本校验 lockToken 后再删除，防止锁 TTL 过期后误删其他请求的锁。
   *
   * Critical #1 修复：
   * 旧实现使用常量 LOCK_VALUE，当锁 A 过期、锁 B 获取同名 key 时，
   * 锁 A 的 release 会因 value 相同而误删锁 B。
   * 新实现使用每次 acquire 生成的唯一 lockToken，Lua 脚本仅在 token 匹配时才删除。
   *
   * @param handle - acquire() 返回的 LockHandle 句柄（含 lockToken）
   */
  public static async release(handle: LockHandle): Promise<void> {
    if (!handle.acquired) {
      return;
    }

    const redis = getRedis();
    if (!redis) {
      return;
    }

    try {
      // 传入 handle.lockToken（而非常量），Lua 脚本比对 token 后才执行 del
      // 类型安全：此处 handle.acquired === true，因此 lockToken 必定存在
      await redis.eval(SAFE_RELEASE_LUA_SCRIPT, 1, handle.lockKey, handle.lockToken);
    } catch (err) {
      // 释放失败不中断业务流程：锁会在 TTL 后自动过期
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          action: "lock_release_error",
          lockKey: handle.lockKey,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  /**
   * 强制释放锁（应急场景）。
   * 跳过 token 校验直接删除，仅在 catch 块中的 forceRelease 路径使用。
   *
   * @param lockKey - 锁的标识 key
   */
  /**
   * 在 Redis 活跃时延长锁 TTL；DB 降级模式为 no-op。
   * Redis 模式下续期失败时抛出，防止长耗时调用期间锁过期导致并发穿透。
   */
  public static async requireExtend(handle: LockHandle): Promise<void> {
    if (!handle.acquired || !getRedis()) {
      return;
    }

    const extended = await DistributedLock.extend(handle);
    if (!extended) {
      throw new Error("Distributed lock extend failed");
    }
  }

  /**
   * 延长已持有锁的 TTL（长耗时 AI 调用期间防止锁过期导致并发穿透）。
   *
   * @returns 是否成功续期（token 不匹配或 Redis 不可用时返回 false）
   */
  public static async extend(handle: LockHandle): Promise<boolean> {
    if (!handle.acquired) {
      return false;
    }

    const redis = getRedis();
    if (!redis) {
      return false;
    }

    try {
      const result = await redis.eval(
        SAFE_EXTEND_LUA_SCRIPT,
        1,
        handle.lockKey,
        handle.lockToken,
        String(getLockTtlMs()),
      );
      return result === 1;
    } catch (err) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          action: "lock_extend_error",
          lockKey: handle.lockKey,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return false;
    }
  }

  public static async forceRelease(lockKey: string): Promise<void> {
    const fullKey = REDIS_KEY_PREFIX.LOCK + lockKey;
    const redis = getRedis();
    if (!redis) {
      return;
    }

    try {
      await redis.del(fullKey);
    } catch {
      // 容错：强制释放失败不影响业务
    }
  }
}
