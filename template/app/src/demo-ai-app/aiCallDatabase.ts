import type { AiCallDatabase, AiCallSqlClient } from "./aiCallControl";

type PrismaTransactionClient = {
  $queryRawUnsafe<Row>(query: string, ...values: unknown[]): Promise<Row>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
};

type PrismaClient = {
  $transaction<T>(
    work: (client: PrismaTransactionClient) => Promise<T>,
  ): Promise<T>;
};

export function createPrismaAiCallDatabase(
  prisma: PrismaClient,
): AiCallDatabase {
  return {
    transaction: (work) =>
      prisma.$transaction((client) => {
        const sqlClient: AiCallSqlClient = {
          query: async (query, values = []) => ({
            rows: await client.$queryRawUnsafe(query, ...values),
          }),
          execute: (query, values = []) =>
            client.$executeRawUnsafe(query, ...values),
        };
        return work(sqlClient);
      }),
  };
}
