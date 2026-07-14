-- CreateEnum
CREATE TYPE "AnimationGenerationStatus" AS ENUM ('GENERATING', 'PREVIEW_READY', 'GENERATION_FAILED');

-- CreateEnum
CREATE TYPE "AnimationRenderStatus" AS ENUM ('QUEUED', 'RENDERING', 'SUCCEEDED', 'FAILED', 'DELETING');

-- CreateTable
CREATE TABLE "Animation" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "systemPromptVersion" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "html" TEXT,
    "durationMs" INTEGER NOT NULL,
    "width" INTEGER NOT NULL DEFAULT 1920,
    "height" INTEGER NOT NULL DEFAULT 1080,
    "generationStatus" "AnimationGenerationStatus" NOT NULL DEFAULT 'GENERATING',
    "generationErrorCode" TEXT,
    "generationErrorMessage" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "creditReserved" BOOLEAN NOT NULL DEFAULT false,
    "creditRefunded" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Animation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimationRender" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "animationId" TEXT NOT NULL,
    "status" "AnimationRenderStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseOwner" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "mp4S3Key" TEXT,
    "webmS3Key" TEXT,
    "posterS3Key" TEXT,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "AnimationRender_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Animation_userId_idempotencyKey_key" ON "Animation"("userId", "idempotencyKey");
CREATE INDEX "Animation_userId_createdAt_idx" ON "Animation"("userId", "createdAt");
CREATE INDEX "Animation_generationStatus_createdAt_idx" ON "Animation"("generationStatus", "createdAt");
CREATE UNIQUE INDEX "AnimationRender_animationId_key" ON "AnimationRender"("animationId");
CREATE INDEX "AnimationRender_status_nextAttemptAt_idx" ON "AnimationRender"("status", "nextAttemptAt");
CREATE INDEX "AnimationRender_leaseExpiresAt_idx" ON "AnimationRender"("leaseExpiresAt");

-- AddForeignKey
ALTER TABLE "Animation" ADD CONSTRAINT "Animation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AnimationRender" ADD CONSTRAINT "AnimationRender_animationId_fkey" FOREIGN KEY ("animationId") REFERENCES "Animation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
