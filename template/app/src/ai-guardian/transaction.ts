/**
 * AI Guardian — Prisma 事务执行器
 *
 * 通过 Wasp 导出的 prisma 客户端执行跨实体事务，
 * 避免在 Prisma model delegate（context.entities.*）上调用不存在的 $transaction。
 */
import { prisma } from "wasp/server";

import type { PrismaTransactionClient } from "./types";

export async function runInTransaction(
  fn: (tx: PrismaTransactionClient) => Promise<void>,
): Promise<void> {
  await prisma.$transaction(async (prismaTx) => {
    await fn(prismaTx as unknown as PrismaTransactionClient);
  });
}
