import { prisma } from "wasp/server";

/**
 * @author fxbin
 * @description AI 调用频率限流
 *
 * 防止用户在 credits 充足时高频滥用 AI 接口。
 * 实现：基于 AiCallLog 表的时间窗口计数，统计用户在窗口内的调用次数，
 * 超过阈值则拒绝。属于应用级限流，不依赖 Redis 等外部组件。
 *
 * 限流维度：单用户（按 userId）
 * 统计口径：AiCallLog 表内窗口时间戳之后的记录数（含成功与失败）
 * 统计失败调用是为了让连续失败重试也受限，避免无效调用耗 token
 *
 * 局限性：
 * - 基于 DB 计数，非内存计数器，有毫秒级窗口，可接受
 * - 未做 IP 级或全局级限流，仅防单用户高频滥用
 * - 高并发下窗口边界存在轻微误差（两个请求同时通过检查）
 *   依赖 credits 原子扣减兜底，不会透支额度
 */

/**
 * 限流窗口大小（毫秒）
 * 1 分钟窗口，符合"用户不应连续刷 AI"的直觉
 */
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

/**
 * 限流窗口内允许的最大调用次数
 * 1 分钟内最多 5 次，兼顾正常使用与防滥用
 */
const RATE_LIMIT_MAX_CALLS = 5;

/**
 * 限流检查结果
 * - allowed 为 true 表示放行
 * - allowed 为 false 时 retryAfterMs 提示用户多久后重试
 */
export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterMs: number };

/**
 * 检查用户是否触发限流
 *
 * 统计 AiCallLog 表中该用户在 RATE_LIMIT_WINDOW_MS 时间窗口内的调用次数，
 * 超过 RATE_LIMIT_MAX_CALLS 则拒绝。
 * 统计 DB 临时故障时放行（fail-open），避免限流功能故障阻塞正常业务。
 *
 * @param userId 用户 ID
 * @returns 限流检查结果
 */
export async function checkRateLimit(
  userId: string,
): Promise<RateLimitResult> {
  const windowStart = new Date(Date.now() - RATE_LIMIT_WINDOW_MS);

  try {
    const recentCallsCount = await prisma.aiCallLog.count({
      where: {
        userId,
        createdAt: { gte: windowStart },
      },
    });

    if (recentCallsCount >= RATE_LIMIT_MAX_CALLS) {
      // 最早一条窗口内记录距今的时间差，作为建议重试时间
      const oldestInWindow = await prisma.aiCallLog.findFirst({
        where: {
          userId,
          createdAt: { gte: windowStart },
        },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      });

      const retryAfterMs = oldestInWindow
        ? RATE_LIMIT_WINDOW_MS -
          (Date.now() - oldestInWindow.createdAt.getTime())
        : RATE_LIMIT_WINDOW_MS;

      return {
        allowed: false,
        retryAfterMs: Math.max(0, retryAfterMs),
      };
    }

    return { allowed: true };
  } catch (error) {
    // DB 故障时 fail-open：放行请求，依赖 credits 扣减作为最终防线
    console.error("Rate limit check failed, allowing request:", error);
    return { allowed: true };
  }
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
