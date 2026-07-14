import { AnimationGenerationStatus, type PrismaClient } from "@prisma/client";
import { prisma } from "wasp/server";

type JobContext = {
  entities: {
    Animation: PrismaClient["animation"];
    User: PrismaClient["user"];
  };
};

export async function refundStaleAnimationCredits(
  _args: never,
  _context: JobContext,
) {
  void _args;
  void _context;
  const cutoff = new Date(Date.now() - 15 * 60 * 1000);
  const stale = await prisma.animation.findMany({
    where: {
      generationStatus: AnimationGenerationStatus.GENERATING,
      createdAt: { lt: cutoff },
    },
    select: { id: true, userId: true, creditReserved: true },
    take: 100,
  });

  for (const animation of stale) {
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.animation.updateMany({
        where: {
          id: animation.id,
          generationStatus: AnimationGenerationStatus.GENERATING,
        },
        data: {
          creditReserved: false,
          creditRefunded: animation.creditReserved,
          generationStatus: AnimationGenerationStatus.GENERATION_FAILED,
          generationErrorCode: "GENERATION_TIMEOUT",
          generationErrorMessage: "Animation generation timed out",
        },
      });
      if (claimed.count === 1 && animation.creditReserved) {
        await tx.user.update({
          where: { id: animation.userId },
          data: { credits: { increment: 1 } },
        });
      }
    });
  }
}
