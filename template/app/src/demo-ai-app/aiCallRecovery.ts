import { prisma } from "wasp/server";
import { recoverExpiredAiCalls } from "./aiCallControl";
import { createPrismaAiCallDatabase } from "./aiCallDatabase";

const aiCallDatabase = createPrismaAiCallDatabase(prisma);

export async function recoverStaleAiCallsJob(): Promise<void> {
  const recoveredCallIds = await recoverExpiredAiCalls(aiCallDatabase, {
    limit: 100,
  });
  if (recoveredCallIds.length > 0) {
    console.info(
      JSON.stringify({
        event: "AI_STALE_CALLS_RECOVERED",
        count: recoveredCallIds.length,
      }),
    );
  }
}
