/**
 * @author fxbin
 * @description OpenAI 调用熔断器
 *
 * 当 OpenAI 连续失败时触发熔断，短时间内直接拒绝所有请求，
 * 避免无效调用消耗 credits 和 token，同时减轻下游压力。
 *
 * 状态机（简化版）：
 * - Closed（正常）：记录连续失败次数，成功则重置
 * - Open（熔断）：拒绝所有请求，等待冷却时间结束
 * - 冷却超时后自动恢复为 Closed，允许下一次请求试探
 *
 * 实现说明：
 * - 内存计数器，单实例有效，多实例部署时各实例独立计数
 * - 不依赖 Redis，符合 MVP 的 KISS 原则
 * - 熔断是全局维度（所有用户共享），因为 OpenAI 故障是全局性的
 *
 * 后续扩展方向：
 * - 引入 half-open 状态，冷却后只放行一个试探请求
 * - 迁移到 Redis 实现多实例共享熔断状态
 */

/**
 * 触发熔断的连续失败次数阈值
 * 连续失败 3 次即熔断，避免用户反复碰壁
 */
const CIRCUIT_FAILURE_THRESHOLD = 3;

/**
 * 熔断冷却时间（毫秒）
 * 熔断后 30 秒内拒绝所有请求，超时后自动恢复
 */
const CIRCUIT_COOLDOWN_MS = 30 * 1000;

/**
 * 当前连续失败次数
 * 成功调用重置为 0
 */
let consecutiveFailures = 0;

/**
 * 熔断恢复时间点
 * 为 null 表示未熔断；为未来时间点表示熔断中
 */
let circuitOpenUntil: Date | null = null;

/**
 * 熔断器检查结果
 * - closed 为 true 表示放行
 * - closed 为 false 时 retryAfterMs 提示多久后重试
 */
export type CircuitState =
  | { closed: true }
  | { closed: false; retryAfterMs: number };

/**
 * 检查熔断器是否开启
 *
 * 若处于熔断冷却期内，返回 closed=false 及建议重试时间。
 * 冷却期过后自动恢复为 closed=true，允许下一次请求试探。
 *
 * @returns 熔断器状态
 */
export function checkCircuit(): CircuitState {
  if (circuitOpenUntil !== null) {
    const remainingMs = circuitOpenUntil.getTime() - Date.now();
    if (remainingMs > 0) {
      return { closed: false, retryAfterMs: remainingMs };
    }
    // 冷却期已过，自动恢复
    circuitOpenUntil = null;
  }
  return { closed: true };
}

/**
 * 记录一次成功调用
 *
 * 成功意味着 OpenAI 已恢复，重置连续失败计数并关闭熔断
 */
export function recordSuccess(): void {
  consecutiveFailures = 0;
  circuitOpenUntil = null;
}

/**
 * 记录一次失败调用
 *
 * 连续失败次数累加，达到阈值时开启熔断
 */
export function recordFailure(): void {
  consecutiveFailures += 1;
  if (consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
    circuitOpenUntil = new Date(Date.now() + CIRCUIT_COOLDOWN_MS);
  }
}
