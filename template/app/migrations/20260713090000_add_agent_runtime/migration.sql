-- Create Agent Runtime enums used by durable workflow state.
CREATE TYPE "AgentRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'VALIDATING', 'REPAIRING', 'SUCCEEDED', 'FAILED', 'CANCELLED');
CREATE TYPE "AgentRunMode" AS ENUM ('GENERATE', 'REVISE');
CREATE TYPE "AgentStepKind" AS ENUM ('OPTIMIZE', 'GENERATE', 'VALIDATE', 'REPAIR', 'FINALIZE');
CREATE TYPE "AgentStepStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'CANCELLED');
CREATE TYPE "UsageLedgerType" AS ENUM ('RESERVE', 'SETTLE', 'RELEASE');
CREATE TYPE "AlertSeverity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

-- Store durable runs, encrypted prompts, and revision snapshots.
CREATE TABLE "AgentRun" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "deadlineAt" TIMESTAMP(3) NOT NULL,
    "heartbeatAt" TIMESTAMP(3),
    "leaseToken" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "cancelRequestedAt" TIMESTAMP(3),
    "userId" TEXT NOT NULL,
    "parentRunId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "mode" "AgentRunMode" NOT NULL DEFAULT 'GENERATE',
    "threadId" TEXT NOT NULL,
    "status" "AgentRunStatus" NOT NULL DEFAULT 'QUEUED',
    "currentStep" "AgentStepKind",
    "optimizePrompt" BOOLEAN NOT NULL DEFAULT true,
    "pgBossJobId" TEXT,
    "dispatchAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastDispatchError" TEXT,
    "reservedCostMicros" INTEGER NOT NULL DEFAULT 0,
    "actualCostMicros" INTEGER NOT NULL DEFAULT 0,
    "errorCategory" TEXT,
    "errorMessage" TEXT,
    "promptCiphertext" TEXT,
    "promptIv" TEXT,
    "promptAuthTag" TEXT,
    "promptKeyVersion" INTEGER,
    "promptHash" TEXT NOT NULL,
    "optimizedPromptCiphertext" TEXT,
    "optimizedPromptIv" TEXT,
    "optimizedPromptAuthTag" TEXT,
    "optimizedPromptKeyVersion" INTEGER,
    "optimizedPromptScore" INTEGER,
    "optimizedPromptMetadata" JSONB,
    "revisionBaseCiphertext" TEXT,
    "revisionBaseIv" TEXT,
    "revisionBaseAuthTag" TEXT,
    "revisionBaseKeyVersion" INTEGER,
    "revisionBaseHash" TEXT,
    "sensitiveContentPurgedAt" TIMESTAMP(3),

    CONSTRAINT "AgentRun_pkey" PRIMARY KEY ("id")
);

-- Store resumable step checkpoints for at-least-once execution.
CREATE TABLE "AgentStep" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "runId" TEXT NOT NULL,
    "kind" "AgentStepKind" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "status" "AgentStepStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "errorCategory" TEXT,
    "errorMessage" TEXT,
    "checkpointCiphertext" TEXT,
    "checkpointIv" TEXT,
    "checkpointAuthTag" TEXT,
    "checkpointKeyVersion" INTEGER,
    "checkpointHash" TEXT,

    CONSTRAINT "AgentStep_pkey" PRIMARY KEY ("id")
);

-- Store provider attempts, usage, cost, and encrypted raw responses.
CREATE TABLE "AiInvocation" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "runId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "providerRequestId" TEXT,
    "durationMs" INTEGER,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "costMicros" INTEGER NOT NULL DEFAULT 0,
    "schemaValid" BOOLEAN,
    "errorCategory" TEXT,
    "errorCode" TEXT,
    "responseCiphertext" TEXT,
    "responseIv" TEXT,
    "responseAuthTag" TEXT,
    "responseKeyVersion" INTEGER,
    "responseHash" TEXT,
    "sensitiveContentPurgedAt" TIMESTAMP(3),

    CONSTRAINT "AiInvocation_pkey" PRIMARY KEY ("id")
);

-- Store only animation code that passed deterministic validation.
CREATE TABLE "AnimationArtifact" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "runId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "css" TEXT NOT NULL,
    "javascript" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "warnings" JSONB NOT NULL,
    "validationReport" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,

    CONSTRAINT "AnimationArtifact_pkey" PRIMARY KEY ("id")
);

-- Store immutable reservation, settlement, and release entries.
CREATE TABLE "UsageLedger" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "type" "UsageLedgerType" NOT NULL,
    "amountMicros" INTEGER NOT NULL,
    "budgetDate" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "UsageLedger_pkey" PRIMARY KEY ("id")
);

-- Store deduplicated operational findings for administrators.
CREATE TABLE "Alert" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMP(3),
    "dedupeKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" "AlertSeverity" NOT NULL,
    "title" TEXT NOT NULL,
    "details" JSONB,
    "occurrenceCount" INTEGER NOT NULL DEFAULT 1,
    "runId" TEXT,
    "invocationId" TEXT,
    "acknowledgedById" TEXT,

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- Store immutable administrator access and state-change audits.
CREATE TABLE "AdminAuditLog" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "metadata" JSONB,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

-- Add uniqueness and read-path indexes.
CREATE INDEX "AgentRun_userId_status_createdAt_idx" ON "AgentRun"("userId", "status", "createdAt");
CREATE INDEX "AgentRun_userId_threadId_createdAt_idx" ON "AgentRun"("userId", "threadId", "createdAt");
CREATE INDEX "AgentRun_status_pgBossJobId_createdAt_idx" ON "AgentRun"("status", "pgBossJobId", "createdAt");
CREATE UNIQUE INDEX "AgentRun_userId_idempotencyKey_key" ON "AgentRun"("userId", "idempotencyKey");
CREATE INDEX "AgentStep_runId_sequence_idx" ON "AgentStep"("runId", "sequence");
CREATE UNIQUE INDEX "AgentStep_runId_kind_key" ON "AgentStep"("runId", "kind");
CREATE INDEX "AiInvocation_runId_createdAt_idx" ON "AiInvocation"("runId", "createdAt");
CREATE INDEX "AiInvocation_errorCategory_createdAt_idx" ON "AiInvocation"("errorCategory", "createdAt");
CREATE UNIQUE INDEX "AiInvocation_stepId_attempt_key" ON "AiInvocation"("stepId", "attempt");
CREATE UNIQUE INDEX "AnimationArtifact_runId_key" ON "AnimationArtifact"("runId");
CREATE INDEX "UsageLedger_userId_budgetDate_idx" ON "UsageLedger"("userId", "budgetDate");
CREATE UNIQUE INDEX "UsageLedger_runId_type_key" ON "UsageLedger"("runId", "type");
CREATE UNIQUE INDEX "Alert_dedupeKey_key" ON "Alert"("dedupeKey");
CREATE INDEX "Alert_acknowledgedAt_severity_lastSeenAt_idx" ON "Alert"("acknowledgedAt", "severity", "lastSeenAt");
CREATE INDEX "AdminAuditLog_actorId_createdAt_idx" ON "AdminAuditLog"("actorId", "createdAt");
CREATE INDEX "AdminAuditLog_targetType_targetId_createdAt_idx" ON "AdminAuditLog"("targetType", "targetId", "createdAt");

-- Preserve run history while cascading owned execution details.
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_parentRunId_fkey" FOREIGN KEY ("parentRunId") REFERENCES "AgentRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AgentStep" ADD CONSTRAINT "AgentStep_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiInvocation" ADD CONSTRAINT "AiInvocation_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiInvocation" ADD CONSTRAINT "AiInvocation_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "AgentStep"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AnimationArtifact" ADD CONSTRAINT "AnimationArtifact_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UsageLedger" ADD CONSTRAINT "UsageLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageLedger" ADD CONSTRAINT "UsageLedger_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_invocationId_fkey" FOREIGN KEY ("invocationId") REFERENCES "AiInvocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AdminAuditLog" ADD CONSTRAINT "AdminAuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
