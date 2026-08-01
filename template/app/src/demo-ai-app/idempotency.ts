import { prisma } from "wasp/server";

import type { AiCallStatus } from "./callLog";

/**
 * @author fxbin
 * @description AI 调用幂等检查
 *
 * 幂等键（requestId）由前端生成，随请求传入。
 * 同一 requestId 只会被完整处理一次，防止以下场景重复扣费：
 * - 用户快速连续点击"生成"按钮
 * - 网络抖动导致前端重试
 * - 移动端弱网下请求超时但服务端已处理
 *
 * 幂等保障分两层：
 * 1. 本模块的 checkIdempotency 做快速查询，挡住非并发的重复请求
 * 2. AiCallLog.requestId 的 @unique 约束做数据库兜底，
 *    防止并发窗口内两个请求同时通过查询检查
 *
 * MVP 未引入 pending 中间态，并发窗口内的极端重复
 * 依赖 credits 原子扣减保证不透支，可接受。
 */

/**
 * 幂等检查结果
 * - exists 为 false 时可继续处理本次请求
 * - exists 为 true 时拒绝重复处理，status 标明上次执行结果
 */
export type IdempotencyCheckResult =
  | { exists: false }
  | { exists: true; status: AiCallStatus };

/**
 * 检查 requestId 是否已被处理
 *
 * 按 requestId 查询 AiCallLog，命中则返回上次执行状态。
 * 调用方应根据 exists 字段决定是否继续业务流程：
 * - exists=false：正常处理
 * - exists=true 且 status=success：返回已处理提示，避免重复扣费
 * - exists=true 且 status=failed：要求前端生成新 requestId 重试
 *
 * @param requestId 前端生成的幂等键
 * @returns 幂等检查结果
 */
export async function checkIdempotency(
  requestId: string,
): Promise<IdempotencyCheckResult> {
  const existingLog = await prisma.aiCallLog.findUnique({
    where: { requestId },
    select: { status: true },
  });

  if (!existingLog) {
    return { exists: false };
  }
  return { exists: true, status: existingLog.status as AiCallStatus };
}
