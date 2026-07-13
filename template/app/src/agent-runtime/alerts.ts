import type { AlertSeverity, Prisma, PrismaClient } from "@prisma/client";

type AlertClient = Pick<PrismaClient, "alert">;

export type CreateAlertInput = {
  dedupeKey: string;
  type: string;
  severity: AlertSeverity;
  title: string;
  details?: Prisma.InputJsonObject;
  runId?: string;
  invocationId?: string;
};

/** Creates or increments a deduplicated operator alert. */
export async function upsertAlert(
  db: AlertClient,
  input: CreateAlertInput,
): Promise<void> {
  await db.alert.upsert({
    where: { dedupeKey: input.dedupeKey },
    create: {
      dedupeKey: input.dedupeKey,
      type: input.type,
      severity: input.severity,
      title: input.title,
      details: input.details,
      runId: input.runId,
      invocationId: input.invocationId,
    },
    update: {
      lastSeenAt: new Date(),
      occurrenceCount: { increment: 1 },
      details: input.details,
      acknowledgedAt: null,
      acknowledgedById: null,
    },
  });
}
