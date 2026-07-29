import { randomUUID } from "node:crypto";
import { isSubscribedForAi } from "./aiCallRules";

const RATE_LIMIT = 5;
const REJECTION_AUDIT_LIMIT = 5;
const OPERATION_WINDOW_SECONDS = 60;
const LEASE_SECONDS = 120;

export type AiCallSqlResult<Row> = {
  rows: Row[];
};

export type AiCallSqlClient = {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<AiCallSqlResult<Row>>;
  execute(text: string, values?: readonly unknown[]): Promise<number>;
};

export type AiCallDatabase = {
  transaction<T>(work: (client: AiCallSqlClient) => Promise<T>): Promise<T>;
};

export type AdmitAiCallInput = {
  userId: string;
  operation: string;
  idempotencyKey: string;
  requestHash: string;
  model: string;
};

export type AiCallRejectionReason =
  | "QUOTA"
  | "RATE_LIMIT"
  | "CONCURRENCY_LIMIT";

export type AdmitAiCallResult =
  | {
      kind: "ADMITTED";
      callId: string;
      creditReserved: boolean;
    }
  | {
      kind: "REPLAY";
      callId: string;
      gptResponseId: string;
      content: string;
    }
  | {
      kind: "IDEMPOTENCY_CONFLICT";
      callId: string;
      code:
        | "AI_IDEMPOTENCY_IN_PROGRESS"
        | "AI_IDEMPOTENCY_STALE_RECOVERED"
        | "AI_IDEMPOTENCY_PAYLOAD_MISMATCH"
        | "AI_IDEMPOTENCY_TERMINAL";
      retryAfterSeconds?: number;
    }
  | {
      kind: "REJECTED";
      reason: AiCallRejectionReason;
      callId?: string;
      persisted: boolean;
      retryAfterSeconds?: number;
    };

type LockedUser = {
  id: string;
  subscriptionStatus: string | null;
};

type ExistingCall = {
  id: string;
  requestHash: string;
  status: "IN_PROGRESS" | "SUCCEEDED" | "FAILED" | "REJECTED";
  gptResponseId: string | null;
  content: string | null;
  leaseExpired: boolean;
  retryAfterSeconds: number | null;
};

type RateWindow = {
  admittedCount: number;
  retryAfterSeconds: number | null;
};

type ActiveCall = {
  id: string;
  retryAfterSeconds: number;
};

export class AiCallControlError extends Error {
  constructor(readonly code: "USER_NOT_FOUND") {
    super(code);
    this.name = "AiCallControlError";
  }
}

function positiveRetryAfter(value: number | null | undefined): number {
  return Math.max(1, value ?? 1);
}

async function findExistingCall(
  client: AiCallSqlClient,
  input: AdmitAiCallInput,
): Promise<ExistingCall | undefined> {
  const result = await client.query<ExistingCall>(
    `SELECT
       call."id",
       call."requestHash",
       call."status"::text AS "status",
       call."gptResponseId",
       response."content",
       (
         call."status" = 'IN_PROGRESS'
         AND call."leaseExpiresAt" <= CURRENT_TIMESTAMP
       ) AS "leaseExpired",
       CASE
         WHEN call."status" = 'IN_PROGRESS' AND call."leaseExpiresAt" IS NOT NULL
           THEN GREATEST(
             1,
             CEIL(EXTRACT(EPOCH FROM (
               call."leaseExpiresAt" - CURRENT_TIMESTAMP
             )))::int
           )
         ELSE NULL
       END AS "retryAfterSeconds"
     FROM "AiCall" AS call
     LEFT JOIN "GptResponse" AS response
       ON response."id" = call."gptResponseId"
     WHERE call."userId" = $1
       AND call."operation" = $2
       AND call."idempotencyKey" = $3
     LIMIT 1
     FOR UPDATE OF call`,
    [input.userId, input.operation, input.idempotencyKey],
  );
  return result.rows[0];
}

function existingCallResult(
  call: ExistingCall,
  requestHash: string,
): AdmitAiCallResult {
  if (call.requestHash !== requestHash) {
    return {
      kind: "IDEMPOTENCY_CONFLICT",
      callId: call.id,
      code: "AI_IDEMPOTENCY_PAYLOAD_MISMATCH",
    };
  }

  if (
    call.status === "SUCCEEDED" &&
    call.gptResponseId !== null &&
    call.content !== null
  ) {
    return {
      kind: "REPLAY",
      callId: call.id,
      gptResponseId: call.gptResponseId,
      content: call.content,
    };
  }

  if (call.status === "IN_PROGRESS") {
    return {
      kind: "IDEMPOTENCY_CONFLICT",
      callId: call.id,
      code: "AI_IDEMPOTENCY_IN_PROGRESS",
      retryAfterSeconds: positiveRetryAfter(call.retryAfterSeconds),
    };
  }

  return {
    kind: "IDEMPOTENCY_CONFLICT",
    callId: call.id,
    code: "AI_IDEMPOTENCY_TERMINAL",
  };
}

async function persistRejection(
  client: AiCallSqlClient,
  input: AdmitAiCallInput,
  reason: AiCallRejectionReason,
  retryAfterSeconds?: number,
): Promise<AdmitAiCallResult> {
  const auditCount = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS "count"
     FROM "AiCall"
     WHERE "userId" = $1
       AND "status" = 'REJECTED'
       AND "createdAt" > CURRENT_TIMESTAMP - INTERVAL '60 seconds'`,
    [input.userId],
  );

  if ((auditCount.rows[0]?.count ?? 0) >= REJECTION_AUDIT_LIMIT) {
    return {
      kind: "REJECTED",
      reason,
      persisted: false,
      retryAfterSeconds,
    };
  }

  const callId = randomUUID();
  await client.execute(
    `INSERT INTO "AiCall" (
       "id", "createdAt", "updatedAt", "userId", "operation",
       "idempotencyKey", "requestHash", "status", "model",
       "rejectionReason", "completedAt"
     )
     VALUES (
       $1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $2, $3,
       $4, $5, 'REJECTED', $6, $7, CURRENT_TIMESTAMP
     )`,
    [
      callId,
      input.userId,
      input.operation,
      input.idempotencyKey,
      input.requestHash,
      input.model,
      reason,
    ],
  );

  return {
    kind: "REJECTED",
    reason,
    callId,
    persisted: true,
    retryAfterSeconds,
  };
}

type RecoverableCall = {
  id: string;
  creditReserved: boolean;
  creditCharged: boolean;
};

async function recoverExpiredForLockedUser(
  client: AiCallSqlClient,
  userId: string,
  {
    callIds,
    limit = 100,
    skipLocked = false,
  }: {
    callIds?: readonly string[];
    limit?: number;
    skipLocked?: boolean;
  } = {},
): Promise<string[]> {
  const values: unknown[] = [userId, limit];
  const callFilter = callIds ? `AND "id" = ANY($3::text[])` : "";
  if (callIds) {
    values.push(callIds);
  }

  const recoverable = await client.query<RecoverableCall>(
    `SELECT "id", "creditReserved", "creditCharged"
     FROM "AiCall"
     WHERE "userId" = $1
       AND "status" = 'IN_PROGRESS'
       AND "leaseExpiresAt" <= CURRENT_TIMESTAMP
       ${callFilter}
     ORDER BY "leaseExpiresAt" ASC
     LIMIT $2
     FOR UPDATE${skipLocked ? " SKIP LOCKED" : ""}`,
    values,
  );
  if (recoverable.rows.length === 0) {
    return [];
  }

  const recoveredIds = recoverable.rows.map(({ id }) => id);
  const refundCount = recoverable.rows.filter(
    ({ creditReserved, creditCharged }) => creditReserved && !creditCharged,
  ).length;

  if (refundCount > 0) {
    await client.execute(
      `UPDATE "User"
       SET "credits" = "credits" + $2
       WHERE "id" = $1`,
      [userId, refundCount],
    );
  }

  await client.execute(
    `UPDATE "AiCall"
     SET
       "status" = 'FAILED',
       "errorCode" = 'STALE_IN_PROGRESS',
       "completedAt" = CURRENT_TIMESTAMP,
       "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = ANY($1::text[])
       AND "status" = 'IN_PROGRESS'`,
    [recoveredIds],
  );

  return recoveredIds;
}

export async function admitAiCall(
  database: AiCallDatabase,
  input: AdmitAiCallInput,
): Promise<AdmitAiCallResult> {
  return database.transaction(async (client) => {
    const userResult = await client.query<LockedUser>(
      `SELECT
         "id",
         "subscriptionStatus"
       FROM "User"
       WHERE "id" = $1
       FOR UPDATE`,
      [input.userId],
    );
    const user = userResult.rows[0];
    if (!user) {
      throw new AiCallControlError("USER_NOT_FOUND");
    }

    const existingCall = await findExistingCall(client, input);
    if (existingCall) {
      if (existingCall.status === "IN_PROGRESS" && existingCall.leaseExpired) {
        await recoverExpiredForLockedUser(client, input.userId, {
          callIds: [existingCall.id],
          limit: 1,
        });
        return {
          kind: "IDEMPOTENCY_CONFLICT",
          callId: existingCall.id,
          code: "AI_IDEMPOTENCY_STALE_RECOVERED",
        };
      }
      return existingCallResult(existingCall, input.requestHash);
    }

    await recoverExpiredForLockedUser(client, input.userId);

    const rateWindow = await client.query<RateWindow>(
      `SELECT
         COUNT(*)::int AS "admittedCount",
         CASE
           WHEN COUNT(*) >= $2
             THEN GREATEST(
               1,
               CEIL(EXTRACT(EPOCH FROM (
                 MIN("startedAt") + INTERVAL '60 seconds' - CURRENT_TIMESTAMP
               )))::int
             )
           ELSE NULL
         END AS "retryAfterSeconds"
       FROM (
         SELECT "startedAt"
         FROM "AiCall"
         WHERE "userId" = $1
           AND "startedAt" > CURRENT_TIMESTAMP - INTERVAL '60 seconds'
         ORDER BY "startedAt" ASC
         LIMIT $2
       ) AS recent`,
      [input.userId, RATE_LIMIT],
    );
    const currentWindow = rateWindow.rows[0];
    if ((currentWindow?.admittedCount ?? 0) >= RATE_LIMIT) {
      return persistRejection(
        client,
        input,
        "RATE_LIMIT",
        positiveRetryAfter(currentWindow?.retryAfterSeconds),
      );
    }

    const activeResult = await client.query<ActiveCall>(
      `SELECT
         "id",
         GREATEST(
           1,
           CEIL(EXTRACT(EPOCH FROM (
             "leaseExpiresAt" - CURRENT_TIMESTAMP
           )))::int
         ) AS "retryAfterSeconds"
       FROM "AiCall"
       WHERE "userId" = $1
         AND "status" = 'IN_PROGRESS'
         AND "leaseExpiresAt" > CURRENT_TIMESTAMP
       ORDER BY "leaseExpiresAt" ASC
       LIMIT 1`,
      [input.userId],
    );
    const activeCall = activeResult.rows[0];
    if (activeCall) {
      return persistRejection(
        client,
        input,
        "CONCURRENCY_LIMIT",
        positiveRetryAfter(activeCall.retryAfterSeconds),
      );
    }

    const creditReserved = !isSubscribedForAi(user.subscriptionStatus);
    if (creditReserved) {
      const reservation = await client.query<{ id: string }>(
        `UPDATE "User"
         SET "credits" = "credits" - 1
         WHERE "id" = $1
           AND "credits" > 0
         RETURNING "id"`,
        [input.userId],
      );
      if (reservation.rows.length !== 1) {
        return persistRejection(client, input, "QUOTA");
      }
    }

    const callId = randomUUID();
    await client.execute(
      `INSERT INTO "AiCall" (
         "id", "createdAt", "updatedAt", "userId", "operation",
         "idempotencyKey", "requestHash", "status", "model",
         "creditReserved", "creditCharged", "startedAt", "leaseExpiresAt"
       )
       VALUES (
         $1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $2, $3,
         $4, $5, 'IN_PROGRESS', $6, $7, false,
         CURRENT_TIMESTAMP,
         CURRENT_TIMESTAMP + ($8 * INTERVAL '1 second')
       )`,
      [
        callId,
        input.userId,
        input.operation,
        input.idempotencyKey,
        input.requestHash,
        input.model,
        creditReserved,
        LEASE_SECONDS,
      ],
    );

    return {
      kind: "ADMITTED",
      callId,
      creditReserved,
    };
  });
}

export type ProviderStartClaim =
  | { claimed: true; callId: string }
  | { claimed: false; callId: string };

export async function claimAiCallProviderStart(
  database: AiCallDatabase,
  {
    callId,
    userId,
  }: {
    callId: string;
    userId: string;
  },
): Promise<ProviderStartClaim> {
  return database.transaction(async (client) => {
    const result = await client.query<{ id: string }>(
      `UPDATE "AiCall"
       SET
         "providerStartedAt" = CURRENT_TIMESTAMP,
         "leaseExpiresAt" =
           CURRENT_TIMESTAMP + ($3 * INTERVAL '1 second'),
         "updatedAt" = CURRENT_TIMESTAMP
       WHERE "id" = $1
         AND "userId" = $2
         AND "status" = 'IN_PROGRESS'
         AND "providerStartedAt" IS NULL
         AND "leaseExpiresAt" > CURRENT_TIMESTAMP
       RETURNING "id"`,
      [callId, userId, LEASE_SECONDS],
    );
    return result.rows.length === 1
      ? { claimed: true, callId }
      : { claimed: false, callId };
  });
}

export type AiCallProviderMetadata = {
  model?: string | null;
  providerRequestId?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  durationMs?: number | null;
};

export async function finalizeAiCallSuccess(
  database: AiCallDatabase,
  {
    callId,
    userId,
    content,
    metadata = {},
  }: {
    callId: string;
    userId: string;
    content: string;
    metadata?: AiCallProviderMetadata;
  },
): Promise<{ finalized: true; gptResponseId: string } | { finalized: false }> {
  return database.transaction(async (client) => {
    const user = await client.query<{ id: string }>(
      `SELECT "id"
       FROM "User"
       WHERE "id" = $1
       FOR UPDATE`,
      [userId],
    );
    if (!user.rows[0]) {
      throw new AiCallControlError("USER_NOT_FOUND");
    }

    const call = await client.query<{
      id: string;
      creditReserved: boolean;
    }>(
      `SELECT "id", "creditReserved"
       FROM "AiCall"
       WHERE "id" = $1
         AND "userId" = $2
         AND "status" = 'IN_PROGRESS'
       FOR UPDATE`,
      [callId, userId],
    );
    if (!call.rows[0]) {
      return { finalized: false };
    }

    const gptResponseId = randomUUID();
    await client.execute(
      `INSERT INTO "GptResponse" (
         "id", "createdAt", "updatedAt", "userId", "content"
       )
       VALUES ($1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $2, $3)`,
      [gptResponseId, userId, content],
    );
    await client.execute(
      `UPDATE "AiCall"
       SET
         "status" = 'SUCCEEDED',
         "gptResponseId" = $3,
         "creditCharged" = "creditReserved",
         "model" = COALESCE($4, "model"),
         "providerRequestId" = $5,
         "promptTokens" = $6,
         "completionTokens" = $7,
         "totalTokens" = $8,
         "durationMs" = $9,
         "completedAt" = CURRENT_TIMESTAMP,
         "updatedAt" = CURRENT_TIMESTAMP
       WHERE "id" = $1
         AND "userId" = $2
         AND "status" = 'IN_PROGRESS'`,
      [
        callId,
        userId,
        gptResponseId,
        metadata.model ?? null,
        metadata.providerRequestId ?? null,
        metadata.promptTokens ?? null,
        metadata.completionTokens ?? null,
        metadata.totalTokens ?? null,
        metadata.durationMs ?? null,
      ],
    );

    return { finalized: true, gptResponseId };
  });
}

export async function finalizeAiCallFailure(
  database: AiCallDatabase,
  {
    callId,
    userId,
    errorCode,
    metadata = {},
  }: {
    callId: string;
    userId: string;
    errorCode: string;
    metadata?: AiCallProviderMetadata;
  },
): Promise<{ finalized: boolean; refunded: boolean }> {
  return database.transaction(async (client) => {
    const user = await client.query<{ id: string }>(
      `SELECT "id"
       FROM "User"
       WHERE "id" = $1
       FOR UPDATE`,
      [userId],
    );
    if (!user.rows[0]) {
      throw new AiCallControlError("USER_NOT_FOUND");
    }

    const call = await client.query<{
      creditReserved: boolean;
      creditCharged: boolean;
    }>(
      `SELECT "creditReserved", "creditCharged"
       FROM "AiCall"
       WHERE "id" = $1
         AND "userId" = $2
         AND "status" = 'IN_PROGRESS'
       FOR UPDATE`,
      [callId, userId],
    );
    const currentCall = call.rows[0];
    if (!currentCall) {
      return { finalized: false, refunded: false };
    }

    const refunded = currentCall.creditReserved && !currentCall.creditCharged;
    if (refunded) {
      await client.execute(
        `UPDATE "User"
         SET "credits" = "credits" + 1
         WHERE "id" = $1`,
        [userId],
      );
    }

    await client.execute(
      `UPDATE "AiCall"
       SET
         "status" = 'FAILED',
         "errorCode" = $3,
         "providerRequestId" = $4,
         "promptTokens" = $5,
         "completionTokens" = $6,
         "totalTokens" = $7,
         "durationMs" = $8,
         "completedAt" = CURRENT_TIMESTAMP,
         "updatedAt" = CURRENT_TIMESTAMP
       WHERE "id" = $1
         AND "userId" = $2
         AND "status" = 'IN_PROGRESS'`,
      [
        callId,
        userId,
        errorCode,
        metadata.providerRequestId ?? null,
        metadata.promptTokens ?? null,
        metadata.completionTokens ?? null,
        metadata.totalTokens ?? null,
        metadata.durationMs ?? null,
      ],
    );

    return { finalized: true, refunded };
  });
}

export async function recoverExpiredAiCallsForUser(
  database: AiCallDatabase,
  {
    userId,
    limit = 100,
    callIds,
  }: {
    userId: string;
    limit?: number;
    callIds?: readonly string[];
  },
): Promise<string[]> {
  return database.transaction(async (client) => {
    const user = await client.query<{ id: string }>(
      `SELECT "id"
       FROM "User"
       WHERE "id" = $1
       FOR UPDATE`,
      [userId],
    );
    if (!user.rows[0]) {
      return [];
    }
    return recoverExpiredForLockedUser(client, userId, {
      callIds,
      limit,
      skipLocked: true,
    });
  });
}

export async function recoverExpiredAiCalls(
  database: AiCallDatabase,
  { limit = 100 }: { limit?: number } = {},
): Promise<string[]> {
  const candidates = await database.transaction((client) =>
    client.query<{ id: string; userId: string }>(
      `SELECT "id", "userId"
       FROM "AiCall"
       WHERE "status" = 'IN_PROGRESS'
         AND "leaseExpiresAt" <= CURRENT_TIMESTAMP
       ORDER BY "leaseExpiresAt" ASC
       LIMIT $1`,
      [limit],
    ),
  );
  const callsByUser = new Map<string, string[]>();
  for (const { id, userId } of candidates.rows) {
    const userCalls = callsByUser.get(userId) ?? [];
    userCalls.push(id);
    callsByUser.set(userId, userCalls);
  }

  const recovered: string[] = [];
  for (const [userId, callIds] of callsByUser) {
    const remaining = limit - recovered.length;
    if (remaining <= 0) {
      break;
    }
    recovered.push(
      ...(await recoverExpiredAiCallsForUser(database, {
        userId,
        callIds,
        limit: remaining,
      })),
    );
  }
  return recovered;
}

export const aiCallControlLimits = {
  rateLimit: RATE_LIMIT,
  operationWindowSeconds: OPERATION_WINDOW_SECONDS,
  rejectionAuditLimit: REJECTION_AUDIT_LIMIT,
  leaseSeconds: LEASE_SECONDS,
} as const;
