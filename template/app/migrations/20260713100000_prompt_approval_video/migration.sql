-- Add human-in-the-loop prompt and bounded video export state.
CREATE TYPE "PromptDraftStatus" AS ENUM ('OPEN', 'APPROVED', 'EXPIRED');
CREATE TYPE "PromptVersionSource" AS ENUM ('ORIGINAL', 'USER_EDIT', 'AI_OPTIMIZED');
CREATE TYPE "PromptOptimizationStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');
CREATE TYPE "AnimationVideoStatus" AS ENUM ('QUEUED', 'CAPTURING', 'TRANSCODING', 'UPLOADING', 'SUCCEEDED', 'FAILED', 'CANCELLED');
CREATE TYPE "AnimationVideoResolution" AS ENUM ('HD_720', 'FULL_HD_1080');
CREATE TYPE "AnimationVideoFormat" AS ENUM ('MP4', 'WEBM');

ALTER TABLE "AgentRun"
  ADD COLUMN "approvedPromptAuthTag" TEXT,
  ADD COLUMN "approvedPromptCiphertext" TEXT,
  ADD COLUMN "approvedPromptHash" TEXT,
  ADD COLUMN "approvedPromptIv" TEXT,
  ADD COLUMN "approvedPromptKeyVersion" INTEGER,
  ADD COLUMN "approvedPromptVersionId" TEXT,
  ADD COLUMN "promptDraftId" TEXT;

ALTER TABLE "AiInvocation"
  ADD COLUMN "promptOptimizationJobId" TEXT,
  ALTER COLUMN "runId" DROP NOT NULL,
  ALTER COLUMN "stepId" DROP NOT NULL;

ALTER TABLE "UsageLedger"
  ADD COLUMN "promptOptimizationJobId" TEXT,
  ALTER COLUMN "runId" DROP NOT NULL;

CREATE TABLE "PromptDraft" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "approvedAt" TIMESTAMP(3),
  "status" "PromptDraftStatus" NOT NULL DEFAULT 'OPEN',
  "mode" "AgentRunMode" NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "sourceRunId" TEXT,
  "currentVersionId" TEXT,
  "approvedVersionId" TEXT,
  "revisionBaseCiphertext" TEXT,
  "revisionBaseIv" TEXT,
  "revisionBaseAuthTag" TEXT,
  "revisionBaseKeyVersion" INTEGER,
  "revisionBaseHash" TEXT,
  "sensitiveContentPurgedAt" TIMESTAMP(3),
  CONSTRAINT "PromptDraft_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PromptVersion" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "draftId" TEXT NOT NULL,
  "parentVersionId" TEXT,
  "sequence" INTEGER NOT NULL,
  "source" "PromptVersionSource" NOT NULL,
  "contentCiphertext" TEXT,
  "contentIv" TEXT,
  "contentAuthTag" TEXT,
  "contentKeyVersion" INTEGER,
  "contentHash" TEXT NOT NULL,
  "score" INTEGER,
  "metadata" JSONB,
  "sensitiveContentPurgedAt" TIMESTAMP(3),
  CONSTRAINT "PromptVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PromptOptimizationJob" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "deadlineAt" TIMESTAMP(3) NOT NULL,
  "heartbeatAt" TIMESTAMP(3),
  "cancelRequestedAt" TIMESTAMP(3),
  "status" "PromptOptimizationStatus" NOT NULL DEFAULT 'QUEUED',
  "idempotencyKey" TEXT NOT NULL,
  "pgBossJobId" TEXT,
  "dispatchAttempts" INTEGER NOT NULL DEFAULT 0,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "lastDispatchError" TEXT,
  "reservedCostMicros" INTEGER NOT NULL DEFAULT 0,
  "actualCostMicros" INTEGER NOT NULL DEFAULT 0,
  "errorCategory" TEXT,
  "errorMessage" TEXT,
  "userId" TEXT NOT NULL,
  "draftId" TEXT NOT NULL,
  "inputVersionId" TEXT NOT NULL,
  "outputVersionId" TEXT,
  CONSTRAINT "PromptOptimizationJob_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AnimationVideoJob" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "heartbeatAt" TIMESTAMP(3),
  "leaseToken" TEXT,
  "leaseExpiresAt" TIMESTAMP(3),
  "cancelRequestedAt" TIMESTAMP(3),
  "deletedAt" TIMESTAMP(3),
  "status" "AnimationVideoStatus" NOT NULL DEFAULT 'QUEUED',
  "progress" INTEGER NOT NULL DEFAULT 0,
  "durationSeconds" INTEGER NOT NULL,
  "actualDurationSeconds" INTEGER NOT NULL DEFAULT 0,
  "resolution" "AnimationVideoResolution" NOT NULL,
  "fps" INTEGER NOT NULL DEFAULT 30,
  "idempotencyKey" TEXT NOT NULL,
  "pgBossJobId" TEXT,
  "dispatchAttempts" INTEGER NOT NULL DEFAULT 0,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "lastDispatchError" TEXT,
  "errorCategory" TEXT,
  "errorMessage" TEXT,
  "artifactSnapshotCiphertext" TEXT,
  "artifactSnapshotIv" TEXT,
  "artifactSnapshotAuthTag" TEXT,
  "artifactSnapshotKeyVersion" INTEGER,
  "artifactSnapshotHash" TEXT,
  "userId" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "artifactId" TEXT,
  "parentJobId" TEXT,
  CONSTRAINT "AnimationVideoJob_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AnimationVideoJob_progress_check" CHECK ("progress" BETWEEN 0 AND 100),
  CONSTRAINT "AnimationVideoJob_duration_check" CHECK ("durationSeconds" IN (3, 5, 10)),
  CONSTRAINT "AnimationVideoJob_fps_check" CHECK ("fps" = 30)
);

CREATE TABLE "AnimationVideoAsset" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "jobId" TEXT NOT NULL,
  "format" "AnimationVideoFormat" NOT NULL,
  "storageKey" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "contentHash" TEXT NOT NULL,
  CONSTRAINT "AnimationVideoAsset_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VideoUsageLedger" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "userId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "type" "UsageLedgerType" NOT NULL,
  "amountSeconds" INTEGER NOT NULL,
  "budgetDate" TIMESTAMP(3) NOT NULL,
  "description" TEXT NOT NULL,
  CONSTRAINT "VideoUsageLedger_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PromptDraft_userId_status_updatedAt_idx" ON "PromptDraft"("userId", "status", "updatedAt");
CREATE INDEX "PromptDraft_status_expiresAt_idx" ON "PromptDraft"("status", "expiresAt");
CREATE UNIQUE INDEX "PromptDraft_userId_idempotencyKey_key" ON "PromptDraft"("userId", "idempotencyKey");
CREATE INDEX "PromptVersion_draftId_createdAt_idx" ON "PromptVersion"("draftId", "createdAt");
CREATE UNIQUE INDEX "PromptVersion_draftId_sequence_key" ON "PromptVersion"("draftId", "sequence");
CREATE INDEX "PromptOptimizationJob_userId_status_createdAt_idx" ON "PromptOptimizationJob"("userId", "status", "createdAt");
CREATE INDEX "PromptOptimizationJob_status_pgBossJobId_createdAt_idx" ON "PromptOptimizationJob"("status", "pgBossJobId", "createdAt");
CREATE UNIQUE INDEX "PromptOptimizationJob_userId_idempotencyKey_key" ON "PromptOptimizationJob"("userId", "idempotencyKey");
CREATE INDEX "AnimationVideoJob_userId_status_createdAt_idx" ON "AnimationVideoJob"("userId", "status", "createdAt");
CREATE INDEX "AnimationVideoJob_status_pgBossJobId_createdAt_idx" ON "AnimationVideoJob"("status", "pgBossJobId", "createdAt");
CREATE INDEX "AnimationVideoJob_expiresAt_deletedAt_idx" ON "AnimationVideoJob"("expiresAt", "deletedAt");
CREATE UNIQUE INDEX "AnimationVideoJob_userId_idempotencyKey_key" ON "AnimationVideoJob"("userId", "idempotencyKey");
CREATE INDEX "AnimationVideoJob_runId_createdAt_idx" ON "AnimationVideoJob"("runId", "createdAt");
CREATE UNIQUE INDEX "AnimationVideoAsset_jobId_format_key" ON "AnimationVideoAsset"("jobId", "format");
CREATE INDEX "VideoUsageLedger_userId_budgetDate_idx" ON "VideoUsageLedger"("userId", "budgetDate");
CREATE UNIQUE INDEX "VideoUsageLedger_jobId_type_key" ON "VideoUsageLedger"("jobId", "type");
CREATE UNIQUE INDEX "AiInvocation_promptOptimizationJobId_attempt_key" ON "AiInvocation"("promptOptimizationJobId", "attempt");
CREATE UNIQUE INDEX "UsageLedger_promptOptimizationJobId_type_key" ON "UsageLedger"("promptOptimizationJobId", "type");

ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_promptDraftId_fkey" FOREIGN KEY ("promptDraftId") REFERENCES "PromptDraft"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_approvedPromptVersionId_fkey" FOREIGN KEY ("approvedPromptVersionId") REFERENCES "PromptVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PromptDraft" ADD CONSTRAINT "PromptDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromptDraft" ADD CONSTRAINT "PromptDraft_sourceRunId_fkey" FOREIGN KEY ("sourceRunId") REFERENCES "AgentRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PromptVersion" ADD CONSTRAINT "PromptVersion_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "PromptDraft"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromptVersion" ADD CONSTRAINT "PromptVersion_parentVersionId_fkey" FOREIGN KEY ("parentVersionId") REFERENCES "PromptVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PromptOptimizationJob" ADD CONSTRAINT "PromptOptimizationJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromptOptimizationJob" ADD CONSTRAINT "PromptOptimizationJob_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "PromptDraft"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromptOptimizationJob" ADD CONSTRAINT "PromptOptimizationJob_inputVersionId_fkey" FOREIGN KEY ("inputVersionId") REFERENCES "PromptVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromptOptimizationJob" ADD CONSTRAINT "PromptOptimizationJob_outputVersionId_fkey" FOREIGN KEY ("outputVersionId") REFERENCES "PromptVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AiInvocation" ADD CONSTRAINT "AiInvocation_promptOptimizationJobId_fkey" FOREIGN KEY ("promptOptimizationJobId") REFERENCES "PromptOptimizationJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UsageLedger" ADD CONSTRAINT "UsageLedger_promptOptimizationJobId_fkey" FOREIGN KEY ("promptOptimizationJobId") REFERENCES "PromptOptimizationJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AnimationVideoJob" ADD CONSTRAINT "AnimationVideoJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AnimationVideoJob" ADD CONSTRAINT "AnimationVideoJob_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AnimationVideoJob" ADD CONSTRAINT "AnimationVideoJob_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "AnimationArtifact"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AnimationVideoJob" ADD CONSTRAINT "AnimationVideoJob_parentJobId_fkey" FOREIGN KEY ("parentJobId") REFERENCES "AnimationVideoJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AnimationVideoAsset" ADD CONSTRAINT "AnimationVideoAsset_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "AnimationVideoJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VideoUsageLedger" ADD CONSTRAINT "VideoUsageLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "VideoUsageLedger" ADD CONSTRAINT "VideoUsageLedger_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "AnimationVideoJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Enforce exactly one owner for every AI invocation and cost ledger entry.
ALTER TABLE "AiInvocation" ADD CONSTRAINT "AiInvocation_owner_check" CHECK (
  ("runId" IS NOT NULL AND "stepId" IS NOT NULL AND "promptOptimizationJobId" IS NULL)
  OR ("runId" IS NULL AND "stepId" IS NULL AND "promptOptimizationJobId" IS NOT NULL)
);
ALTER TABLE "UsageLedger" ADD CONSTRAINT "UsageLedger_owner_check" CHECK (
  ("runId" IS NOT NULL AND "promptOptimizationJobId" IS NULL)
  OR ("runId" IS NULL AND "promptOptimizationJobId" IS NOT NULL)
);
