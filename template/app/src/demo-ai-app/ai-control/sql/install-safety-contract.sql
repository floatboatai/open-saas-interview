-- Apply after Wasp/Prisma creates the AI-control tables.
-- This file is checked in because template/app/migrations is intentionally ignored.
-- The application readiness check must fail closed until every constraint exists.

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'User_credits_nonnegative'
      AND conrelid = '"User"'::regclass
  ) THEN
    ALTER TABLE "User"
      ADD CONSTRAINT "User_credits_nonnegative" CHECK ("credits" >= 0) NOT VALID;
  END IF;
END
$$;

ALTER TABLE "User" VALIDATE CONSTRAINT "User_credits_nonnegative";

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'AiInvocation_state_shape'
      AND conrelid = '"AiInvocation"'::regclass
  ) THEN
    ALTER TABLE "AiInvocation"
      ADD CONSTRAINT "AiInvocation_state_shape" CHECK (
        (
          "status" = 'RUNNING'
          AND "responseId" IS NULL
          AND "completedAt" IS NULL
          AND "errorCode" IS NULL
        )
        OR (
          "status" = 'SUCCEEDED'
          AND "responseId" IS NOT NULL
          AND "completedAt" IS NOT NULL
          AND "errorCode" IS NULL
        )
        OR (
          "status" = 'FAILED'
          AND "responseId" IS NULL
          AND "completedAt" IS NOT NULL
          AND "errorCode" IN (
            'PROVIDER_REJECTED',
            'PROVIDER_OUTPUT_INVALID',
            'LOCAL_DISPATCH_FAILED'
          )
        )
        OR (
          "status" = 'OUTCOME_UNKNOWN'
          AND "responseId" IS NULL
          AND "completedAt" IS NOT NULL
          AND "errorCode" = 'PROVIDER_OUTCOME_UNKNOWN'
        )
      );
  END IF;
END
$$;

ALTER TABLE "AiInvocation" VALIDATE CONSTRAINT "AiInvocation_state_shape";

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'AiInvocation_credit_shape'
      AND conrelid = '"AiInvocation"'::regclass
  ) THEN
    ALTER TABLE "AiInvocation"
      ADD CONSTRAINT "AiInvocation_credit_shape" CHECK (
        (
          "creditStatus" = 'NOT_REQUIRED'
          AND "creditAmount" = 0
        )
        OR (
          "creditStatus" = 'RESERVED'
          AND "creditAmount" = 1
          AND "status" = 'RUNNING'
        )
        OR (
          "creditStatus" = 'CONSUMED'
          AND "creditAmount" = 1
          AND "status" = 'SUCCEEDED'
        )
        OR (
          "creditStatus" = 'REFUNDED'
          AND "creditAmount" = 1
          AND "status" IN ('FAILED', 'OUTCOME_UNKNOWN')
        )
      );
  END IF;
END
$$;

ALTER TABLE "AiInvocation" VALIDATE CONSTRAINT "AiInvocation_credit_shape";

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'AiInvocation_bounds'
      AND conrelid = '"AiInvocation"'::regclass
  ) THEN
    ALTER TABLE "AiInvocation"
      ADD CONSTRAINT "AiInvocation_bounds" CHECK (
        "hours" BETWEEN 1 AND 24
        AND "operationVersion" >= 1
        AND "idempotencyHashVersion" >= 1
        AND "executionSnapshotHashVersion" >= 1
        AND char_length("requestHashKeyId") BETWEEN 1 AND 64
        AND "taskCount" BETWEEN 1 AND 10
        AND "taskFieldCharacters" BETWEEN 0 AND 5320
        AND "canonicalRequestUtf8Bytes" BETWEEN 1 AND 16384
        AND "maxCompletionTokens" BETWEEN 1 AND 2000
        AND "providerTimeoutMs" > 0
        AND "providerMaxRetries" = 0
        AND "temperature" BETWEEN 0 AND 2
        AND "leaseVersion" >= 1
        AND "leaseExpiresAt" > "providerDispatchStartedAt"
        AND ("inputTokens" IS NULL OR "inputTokens" >= 0)
        AND ("outputTokens" IS NULL OR "outputTokens" >= 0)
        AND ("totalTokens" IS NULL OR "totalTokens" >= 0)
        AND "idempotencyPayloadHash" ~ '^[0-9a-f]{64}$'
        AND "executionSnapshotHash" ~ '^[0-9a-f]{64}$'
        AND "configFingerprint" ~ '^[0-9a-f]{64}$'
      );
  END IF;
END
$$;

ALTER TABLE "AiInvocation" VALIDATE CONSTRAINT "AiInvocation_bounds";

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'AiInvocationAttempt_shape'
      AND conrelid = '"AiInvocationAttempt"'::regclass
  ) THEN
    ALTER TABLE "AiInvocationAttempt"
      ADD CONSTRAINT "AiInvocationAttempt_shape" CHECK (
        "hours" BETWEEN 1 AND 24
        AND "idempotencyHashVersion" >= 1
        AND char_length("requestHashKeyId") BETWEEN 1 AND 64
        AND "idempotencyPayloadHash" ~ '^[0-9a-f]{64}$'
        AND (
          (
            "invocationId" IS NULL
            AND "executionSnapshotHash" IS NULL
            AND "executionSnapshotHashVersion" IS NULL
          )
          OR (
            "invocationId" IS NOT NULL
            AND "executionSnapshotHash" ~ '^[0-9a-f]{64}$'
            AND "executionSnapshotHashVersion" >= 1
          )
        )
        AND (
          ("completedAt" IS NULL AND "httpStatus" IS NULL)
          OR (
            "completedAt" IS NOT NULL
            AND "httpStatus" BETWEEN 100 AND 599
          )
        )
      );
  END IF;
END
$$;

ALTER TABLE "AiInvocationAttempt" VALIDATE CONSTRAINT "AiInvocationAttempt_shape";

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'AiAttemptSuppressionBucket_shape'
      AND conrelid = '"AiAttemptSuppressionBucket"'::regclass
  ) THEN
    ALTER TABLE "AiAttemptSuppressionBucket"
      ADD CONSTRAINT "AiAttemptSuppressionBucket_shape" CHECK (
        "suppressedAttemptCount" >= 1
        AND "firstSuppressedAt" <= "lastSuppressedAt"
        AND "windowStartedAt" = (
          date_trunc('minute', "windowStartedAt" AT TIME ZONE 'UTC')
          AT TIME ZONE 'UTC'
        )
      );
  END IF;
END
$$;

ALTER TABLE "AiAttemptSuppressionBucket"
  VALIDATE CONSTRAINT "AiAttemptSuppressionBucket_shape";

COMMIT;
