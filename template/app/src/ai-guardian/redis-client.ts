/**
 * AI Guardian — Redis 客户端适配器
 *
 * 采用适配器模式封装 ioredis，提供统一的 getRedis() 访问入口。
 * 连接失败时自动降级（返回 null），上层限流器和分布式锁据此切换 DB 兜底路径。
 *
 * 设计决策：
 * - retryStrategy 返回 null 而非递增延迟，避免在 Redis 不可用时产生无效重连风暴
 * - connectTimeout 设为 2 秒，防止启动阻塞影响 Wasp server 的 health check
 * - 测试环境（NODE_ENV=test）跳过连接初始化，确保单测不依赖真实 Redis
 */
import Redis from "ioredis";

import { MODULE_NAME } from "./constants";

let redisInstance: Redis | null = null;

/** HMR 安全：追踪当前注册的清理函数，重新注册前先移除旧处理器 */
let registeredCleanup: (() => void) | null = null;

/**
 * 初始化 Redis 连接。
 * 仅在非测试环境下执行，连接状态通过事件监听维护。
 *
 * Warning #10 修复：在创建新连接前清理旧实例，
 * 防止 Vite/Wasp HMR 热重载时重复初始化导致 Redis 连接泄漏。
 */
function initRedis(): void {
  if (process.env.NODE_ENV === "test") {
    return;
  }

  // Warning #10：清理旧连接，防止 HMR 热重载时连接泄漏
  if (redisInstance) {
    try {
      redisInstance.disconnect();
    } catch {
      // 旧实例可能已断开，忽略
    }
    redisInstance = null;
  }

  const redisUrl =
    process.env.AI_GUARDIAN_REDIS_URL ?? "redis://127.0.0.1:6379";

  try {
    redisInstance = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      retryStrategy: () => null,
      // 启动阶段允许命令排队，避免 connect 事件前 getRedis() 返回 null 导致误降级
      enableOfflineQueue: true,
      lazyConnect: false,
    });

    redisInstance.on("connect", () => {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "INFO",
          module: MODULE_NAME,
          message: "Redis connected successfully",
        }),
      );
    });

    redisInstance.on("error", (err: Error) => {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          message: "Redis connection error",
          error: err.message,
        }),
      );
    });
  } catch (err) {
    redisInstance = null;
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "WARN",
        module: MODULE_NAME,
        message: "Redis initialization failed, running in DB-only mode",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}

// 模块加载时执行初始化
initRedis();

// 进程退出时清理 Redis 连接，防止半开连接积累
if (process.env.NODE_ENV !== "test") {
  // HMR 安全：移除上一次模块加载时注册的处理器，防止监听器累积触发 MaxListenersExceededWarning
  if (registeredCleanup) {
    process.removeListener("SIGTERM", registeredCleanup);
    process.removeListener("SIGINT", registeredCleanup);
  }

  const cleanupRedis = () => {
    if (redisInstance) {
      try {
        redisInstance.disconnect();
      } catch {
        // 忽略断开连接时的异常
      }
    }
  };

  registeredCleanup = cleanupRedis;
  process.on("SIGTERM", cleanupRedis);
  process.on("SIGINT", cleanupRedis);
}

/**
 * 获取可用的 Redis 实例。
 * 实例创建后即返回（命令在连接完成前会排队），各组件在命令失败时自行降级 DB。
 */
export function getRedis(): Redis | null {
  return redisInstance;
}

/**
 * 检测 Redis 当前是否处于 ready 状态（仅用于监控）。
 */
export function isRedisAvailable(): boolean {
  return redisInstance?.status === "ready";
}
