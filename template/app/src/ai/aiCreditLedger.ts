import type { AiCreditAccount } from "wasp/entities";
import { prisma } from "wasp/server";
import { AiErrorCode, throwAiCostError } from "./aiErrors";

type PrismaClientLike = typeof prisma;
type TransactionClient = Omit<
  PrismaClientLike,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

/**
 * 行锁用户额度账户。
 * 在事务内串行化「并发计数 + 预扣 + 插入 PENDING」，解决 count-then-insert 竞态。
 * TODO(Redis): 极高并发时可改用 redisConcurrency.ts 的 INCR 闸门，DB 锁仅做账本。
 */
export async function lockAiCreditAccount(
  tx: TransactionClient,
  userId: string,
): Promise<AiCreditAccount> {
  await tx.$executeRaw`
    SELECT id FROM "AiCreditAccount" WHERE "userId" = ${userId} FOR UPDATE
  `;

  return tx.aiCreditAccount.findUniqueOrThrow({ where: { userId } });
}

/** 同步 User.credits 与 AiCreditAccount.balance */
async function syncUserCreditsBalance(
  tx: TransactionClient,
  userId: string,
  balance: number,
): Promise<void> {
  await tx.user.update({
    where: { id: userId },
    data: { credits: balance },
  });
}

/**
 * 预扣额度（Reserve）— 调用 AI 前冻结预估金额。
 * 使用条件 UPDATE 防止并发超卖：balance 必须 >= amount。
 */
export async function reserveCreditsAtomically(
  tx: TransactionClient,
  userId: string,
  amount: number,
  referenceId: string,
): Promise<void> {
  if (amount <= 0) {
    return;
  }

  const account = await tx.aiCreditAccount.findUnique({ where: { userId } });
  if (!account) {
    throwAiCostError(402, AiErrorCode.CreditInsufficient, "AI 额度账户不存在");
  }

  const result = await tx.aiCreditAccount.updateMany({
    where: {
      userId,
      balance: { gte: amount },
      dailyUsed: { lte: account.dailyLimit - amount },
    },
    data: {
      balance: { decrement: amount },
      dailyUsed: { increment: amount },
    },
  });

  if (result.count !== 1) {
    throwAiCostError(402, AiErrorCode.CreditInsufficient, "AI 额度不足");
  }

  const updated = await tx.aiCreditAccount.findUniqueOrThrow({
    where: { userId },
  });

  await tx.aiCreditTransaction.create({
    data: {
      userId,
      amount: -amount,
      type: "USAGE",
      referenceId,
      balanceBefore: updated.balance + amount,
      balanceAfter: updated.balance,
      // 预扣流水：结算时会按实际成本记录 REFUND 差额
    },
  });

  await syncUserCreditsBalance(tx, userId, updated.balance);
}

/**
 * 退还额度（Refund）— 失败全额退还，或结算时退还「预扣 - 实际」差额。
 */
export async function refundCreditsAtomically(
  tx: TransactionClient,
  userId: string,
  amount: number,
  referenceId: string,
  reason: string,
): Promise<void> {
  if (amount <= 0) {
    return;
  }

  const account = await tx.aiCreditAccount.findUniqueOrThrow({
    where: { userId },
  });

  const newDailyUsed = Math.max(0, account.dailyUsed - amount);

  const updated = await tx.aiCreditAccount.update({
    where: { userId },
    data: {
      balance: { increment: amount },
      dailyUsed: newDailyUsed,
    },
  });

  await tx.aiCreditTransaction.create({
    data: {
      userId,
      amount,
      type: "REFUND",
      referenceId,
      balanceBefore: updated.balance - amount,
      balanceAfter: updated.balance,
      // reason 写入业务日志；Schema 无 remark 字段，此处仅代码注释
    },
  });

  await syncUserCreditsBalance(tx, userId, updated.balance);

  void reason;
}

/**
 * 结算（Settle）— AI 调用成功后，按实际成本调整预扣金额。
 *
 * - 实际 < 预扣：REFUND 差额（用户不吃亏）
 * - 实际 = 预扣：无额外操作
 * - 实际 > 预扣：补扣差额（预扣时已乘安全系数，正常应极少触发）
 */
export async function settleReservedCredits(
  db: PrismaClientLike,
  userId: string,
  reservedAmount: number,
  actualCost: number,
  referenceId: string,
): Promise<{ platformAbsorbedCost: number }> {
  if (reservedAmount <= 0 && actualCost <= 0) {
    return { platformAbsorbedCost: 0 };
  }

  let platformAbsorbedCost = 0;

  await db.$transaction(async (tx) => {
    await lockAiCreditAccount(tx as TransactionClient, userId);

    if (actualCost < reservedAmount) {
      await refundCreditsAtomically(
        tx as TransactionClient,
        userId,
        reservedAmount - actualCost,
        referenceId,
        "结算退还预估差额",
      );
    } else if (actualCost > reservedAmount) {
      const extra = actualCost - reservedAmount;
      try {
        await reserveCreditsAtomically(
          tx as TransactionClient,
          userId,
          extra,
          referenceId,
        );
      } catch {
        // 补扣失败：OpenAI 已成功，平台承担差额（记录供对账）
        platformAbsorbedCost = extra;
      }
    }
  });

  return { platformAbsorbedCost };
}

/** 失败回滚：全额退还预扣额度 */
export async function releaseReservedCreditsOnFailure(
  db: PrismaClientLike,
  userId: string,
  reservedAmount: number,
  referenceId: string,
  reason: string,
): Promise<void> {
  if (reservedAmount <= 0) {
    return;
  }

  await db.$transaction(async (tx) => {
    await lockAiCreditAccount(tx as TransactionClient, userId);
    await refundCreditsAtomically(
      tx as TransactionClient,
      userId,
      reservedAmount,
      referenceId,
      reason,
    );
  });
}
