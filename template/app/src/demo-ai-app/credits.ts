import { prisma } from "wasp/server";

/**
 * @author fxbin
 * @description AI 调用额度原子扣减与回滚
 *
 * 本模块用数据库级 CAS（Compare-And-Set）修复 generateGptResponse 的并发漏洞：
 * 原实现先查 context.user.credits 再 decrement，中间有数秒 OpenAI 调用窗口，
 * 两个并发请求可同时通过 credits>0 检查并都扣减，导致额度透支。
 *
 * 修复方案：Prisma updateMany + where credits>=amount，
 * PostgreSQL 层面等价于 UPDATE User SET credits = credits - ? WHERE id = ? AND credits >= ?，
 * 行级锁保证单条语句绝对原子，无 TOCTOU（Time-Of-Check-To-Time-Of-Use）漏洞。
 */

/**
 * 单次 AI 调用消耗的额度数量
 * 当前业务规则为每次调用扣减 1 个 credit
 */
const CREDITS_PER_AI_CALL = 1;

/**
 * 额度扣减结果
 * - success 为 true 表示扣减成功
 * - success 为 false 时 reason 说明失败原因
 */
export type DeductCreditResult =
  | { success: true }
  | { success: false; reason: "insufficient_credits" };

/**
 * 原子预扣 AI 调用额度
 *
 * 使用 Prisma updateMany + where credits>=amount 实现数据库级 CAS。
 * count 为 0 表示额度不足或用户不存在，扣减未发生；
 * count 为 1 表示扣减成功。整个过程单条 SQL 完成，无并发窗口。
 *
 * @param userId 用户 ID
 * @param amount 扣减数量，默认为单次 AI 调用消耗量
 * @returns 扣减结果，调用方根据 success 决定是否继续业务流程
 */
export async function deductCreditAtomic(
  userId: string,
  amount: number = CREDITS_PER_AI_CALL,
): Promise<DeductCreditResult> {
  const result = await prisma.user.updateMany({
    where: {
      id: userId,
      credits: { gte: amount },
    },
    data: {
      credits: { decrement: amount },
    },
  });

  if (result.count === 0) {
    return { success: false, reason: "insufficient_credits" };
  }
  return { success: true };
}

/**
 * 原子回滚 AI 调用额度
 *
 * 用于 OpenAI 调用失败后将已预扣的额度退还给用户。
 * 使用 increment 操作，数据库级原子。
 *
 * 注意：本方法不检查用户是否存在或额度上限，
 * 调用方需确保仅在 deductCreditAtomic 成功后调用一次，
 * 避免重复回滚导致额度异常增长。
 *
 * @param userId 用户 ID
 * @param amount 回滚数量，应与扣减数量一致
 */
export async function refundCreditAtomic(
  userId: string,
  amount: number = CREDITS_PER_AI_CALL,
): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: {
      credits: { increment: amount },
    },
  });
}
