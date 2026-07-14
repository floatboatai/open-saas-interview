import { Pool, type PoolClient } from "pg";
import { config } from "./config.js";
import type { ClaimedRender } from "./types.js";

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: Math.max(4, config.concurrency * 2),
  application_name: "animation-renderer",
});

export async function claimNextRender(
  workerId: string,
): Promise<ClaimedRender | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<ClaimedRender>(
      `WITH candidate AS (
         SELECT ar."id"
         FROM "AnimationRender" ar
         JOIN "Animation" animation ON animation."id" = ar."animationId"
         WHERE (
           (ar."status" = 'QUEUED' AND ar."nextAttemptAt" <= NOW())
           OR (ar."status" = 'RENDERING' AND ar."leaseExpiresAt" < NOW())
         )
         AND ar."attemptCount" < ar."maxAttempts"
         AND animation."generationStatus" = 'PREVIEW_READY'
         AND animation."html" IS NOT NULL
         ORDER BY ar."nextAttemptAt" ASC, ar."createdAt" ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       ), claimed AS (
         UPDATE "AnimationRender" ar
         SET "status" = 'RENDERING',
             "attemptCount" = ar."attemptCount" + 1,
             "progress" = 1,
             "leaseOwner" = $1,
             "leaseExpiresAt" = NOW() + ($2 * INTERVAL '1 millisecond'),
             "startedAt" = COALESCE(ar."startedAt", NOW()),
             "errorCode" = NULL,
             "errorMessage" = NULL,
             "updatedAt" = NOW()
         FROM candidate
         WHERE ar."id" = candidate."id"
         RETURNING ar.*
       )
       SELECT claimed."id",
              claimed."animationId" AS "animationId",
              claimed."attemptCount" AS "attemptCount",
              claimed."maxAttempts" AS "maxAttempts",
              animation."userId" AS "userId",
              animation."html" AS "html",
              animation."durationMs" AS "durationMs",
              animation."width" AS "width",
              animation."height" AS "height",
              animation."title" AS "title"
       FROM claimed
       JOIN "Animation" animation ON animation."id" = claimed."animationId"
       WHERE animation."generationStatus" = 'PREVIEW_READY'
         AND animation."html" IS NOT NULL`,
      [workerId, config.leaseMs],
    );
    await client.query("COMMIT");
    return result.rows[0] ?? null;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function heartbeat(
  renderId: string,
  workerId: string,
  progress: number,
) {
  await pool.query(
    `UPDATE "AnimationRender"
     SET "progress" = $3,
         "leaseExpiresAt" = NOW() + ($4 * INTERVAL '1 millisecond'),
         "updatedAt" = NOW()
     WHERE "id" = $1 AND "leaseOwner" = $2 AND "status" = 'RENDERING'`,
    [renderId, workerId, Math.max(1, Math.min(99, progress)), config.leaseMs],
  );
}

export async function completeRender({
  renderId,
  workerId,
  mp4S3Key,
  webmS3Key,
  posterS3Key,
}: {
  renderId: string;
  workerId: string;
  mp4S3Key: string;
  webmS3Key: string;
  posterS3Key: string;
}) {
  const result = await pool.query(
    `UPDATE "AnimationRender"
     SET "status" = 'SUCCEEDED',
         "progress" = 100,
         "mp4S3Key" = $3,
         "webmS3Key" = $4,
         "posterS3Key" = $5,
         "leaseOwner" = NULL,
         "leaseExpiresAt" = NULL,
         "completedAt" = NOW(),
         "updatedAt" = NOW()
     WHERE "id" = $1 AND "leaseOwner" = $2 AND "status" = 'RENDERING'`,
    [renderId, workerId, mp4S3Key, webmS3Key, posterS3Key],
  );
  if (result.rowCount !== 1) {
    throw new Error("Render lease was lost before completion");
  }
}

export async function failRender({
  render,
  workerId,
  code,
  message,
}: {
  render: ClaimedRender;
  workerId: string;
  code: string;
  message: string;
}) {
  const retryable = render.attemptCount < render.maxAttempts;
  const delaySeconds = Math.min(300, 30 * 2 ** (render.attemptCount - 1));
  await pool.query(
    `UPDATE "AnimationRender"
     SET "status" = $3::"AnimationRenderStatus",
         "progress" = 0,
         "nextAttemptAt" = CASE
           WHEN $3 = 'QUEUED' THEN NOW() + ($4 * INTERVAL '1 second')
           ELSE "nextAttemptAt"
         END,
         "leaseOwner" = NULL,
         "leaseExpiresAt" = NULL,
         "errorCode" = $5,
         "errorMessage" = $6,
         "completedAt" = CASE WHEN $3 = 'FAILED' THEN NOW() ELSE NULL END,
         "updatedAt" = NOW()
     WHERE "id" = $1 AND "leaseOwner" = $2`,
    [
      render.id,
      workerId,
      retryable ? "QUEUED" : "FAILED",
      delaySeconds,
      code,
      message,
    ],
  );
}

export async function checkDatabase(client?: PoolClient) {
  const target = client ?? pool;
  await target.query("SELECT 1");
}
