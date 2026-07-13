import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptText, encryptText, hashText } from "./crypto";

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const TEST_KEY = Buffer.alloc(32, 9).toString("base64");

describeWithDatabase("Agent Runtime PostgreSQL invariants", () => {
  const prisma = new PrismaClient({
    datasources: {
      db: { url: databaseUrl ?? "postgresql://localhost:5432/disabled" },
    },
  });
  let userId = "";

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `agent-integration-${Date.now()}@example.com` },
    });
    userId = user.id;
  });

  afterAll(async () => {
    await prisma.promptDraft.deleteMany({ where: { userId } });
    await prisma.agentRun.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it("rejects duplicate user idempotency keys", async () => {
    const data = {
      userId,
      threadId: crypto.randomUUID(),
      idempotencyKey: crypto.randomUUID(),
      deadlineAt: new Date(Date.now() + 120_000),
      promptHash: "prompt-hash",
      reservedCostMicros: 1_000,
    };
    await prisma.agentRun.create({ data });
    await expect(prisma.agentRun.create({ data })).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("settles a reservation to the actual signed ledger total", async () => {
    const run = await prisma.agentRun.create({
      data: {
        userId,
        threadId: crypto.randomUUID(),
        idempotencyKey: crypto.randomUUID(),
        deadlineAt: new Date(Date.now() + 120_000),
        promptHash: "ledger-prompt-hash",
        reservedCostMicros: 1_000,
        actualCostMicros: 250,
      },
    });
    const budgetDate = new Date("2026-07-12T00:00:00.000Z");
    await prisma.usageLedger.createMany({
      data: [
        {
          userId,
          runId: run.id,
          type: "RESERVE",
          amountMicros: 1_000,
          budgetDate,
          description: "reserve",
        },
        {
          userId,
          runId: run.id,
          type: "SETTLE",
          amountMicros: 250,
          budgetDate,
          description: "settle",
        },
        {
          userId,
          runId: run.id,
          type: "RELEASE",
          amountMicros: -1_000,
          budgetDate,
          description: "release",
        },
      ],
    });
    const total = await prisma.usageLedger.aggregate({
      where: { runId: run.id },
      _sum: { amountMicros: true },
    });
    expect(total._sum.amountMicros).toBe(run.actualCostMicros);
  });

  it("retains an encrypted child snapshot after the parent artifact is deleted", async () => {
    const threadId = crypto.randomUUID();
    const parent = await prisma.agentRun.create({
      data: {
        userId,
        threadId,
        idempotencyKey: crypto.randomUUID(),
        deadlineAt: new Date(Date.now() + 120_000),
        promptHash: "revision-parent-prompt",
        status: "SUCCEEDED",
        finishedAt: new Date(),
      },
    });
    const base = {
      title: "Parent animation",
      html: "<main>Parent</main>",
      css: "main{color:red}",
      javascript: "",
      explanation: "Parent version.",
      warnings: [] as string[],
    };
    const baseJson = JSON.stringify(base);
    await prisma.animationArtifact.create({
      data: {
        runId: parent.id,
        ...base,
        validationReport: { valid: true, issues: [] },
        contentHash: hashText(baseJson),
      },
    });

    const childId = crypto.randomUUID();
    const encrypted = encryptText(
      baseJson,
      TEST_KEY,
      1,
      `run:${childId}:revision-base`,
    );
    const child = await prisma.agentRun.create({
      data: {
        id: childId,
        userId,
        parentRunId: parent.id,
        threadId,
        mode: "REVISE",
        idempotencyKey: crypto.randomUUID(),
        deadlineAt: new Date(Date.now() + 120_000),
        promptHash: "revision-child-prompt",
        revisionBaseCiphertext: encrypted.ciphertext,
        revisionBaseIv: encrypted.iv,
        revisionBaseAuthTag: encrypted.authTag,
        revisionBaseKeyVersion: encrypted.keyVersion,
        revisionBaseHash: hashText(baseJson),
      },
    });

    await prisma.animationArtifact.delete({ where: { runId: parent.id } });
    const persisted = await prisma.agentRun.findUniqueOrThrow({
      where: { id: child.id },
    });
    expect(persisted.parentRunId).toBe(parent.id);
    expect(persisted.threadId).toBe(parent.threadId);
    expect(
      decryptText(
        {
          ciphertext: persisted.revisionBaseCiphertext!,
          iv: persisted.revisionBaseIv!,
          authTag: persisted.revisionBaseAuthTag!,
          keyVersion: persisted.revisionBaseKeyVersion!,
        },
        TEST_KEY,
        `run:${child.id}:revision-base`,
      ),
    ).toBe(baseJson);
  });

  it("retains an immutable Prompt version lineage and approval pointer", async () => {
    const draftId = crypto.randomUUID();
    const originalId = crypto.randomUUID();
    const optimizedId = crypto.randomUUID();
    const original = "Create a calm loading animation";
    const optimized =
      "Create a calm three-second loading animation with reduced motion.";
    const encryptedOriginal = encryptText(
      original,
      TEST_KEY,
      1,
      `prompt-draft:${draftId}:version:${originalId}`,
    );
    const draft = await prisma.promptDraft.create({
      data: {
        id: draftId,
        userId,
        mode: "GENERATE",
        idempotencyKey: crypto.randomUUID(),
        currentVersionId: originalId,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1_000),
        versions: {
          create: {
            id: originalId,
            sequence: 1,
            source: "ORIGINAL",
            contentCiphertext: encryptedOriginal.ciphertext,
            contentIv: encryptedOriginal.iv,
            contentAuthTag: encryptedOriginal.authTag,
            contentKeyVersion: encryptedOriginal.keyVersion,
            contentHash: hashText(original),
          },
        },
      },
    });
    const encryptedOptimized = encryptText(
      optimized,
      TEST_KEY,
      1,
      `prompt-draft:${draft.id}:version:${optimizedId}`,
    );
    await prisma.promptVersion.create({
      data: {
        id: optimizedId,
        draftId: draft.id,
        parentVersionId: originalId,
        sequence: 2,
        source: "AI_OPTIMIZED",
        contentCiphertext: encryptedOptimized.ciphertext,
        contentIv: encryptedOptimized.iv,
        contentAuthTag: encryptedOptimized.authTag,
        contentKeyVersion: encryptedOptimized.keyVersion,
        contentHash: hashText(optimized),
        score: 91,
      },
    });
    const approved = await prisma.promptDraft.update({
      where: { id: draft.id },
      data: {
        status: "APPROVED",
        currentVersionId: optimizedId,
        approvedVersionId: optimizedId,
        approvedAt: new Date(),
      },
      include: { versions: { orderBy: { sequence: "asc" } } },
    });
    expect(approved.versions.map((version) => version.source)).toEqual([
      "ORIGINAL",
      "AI_OPTIMIZED",
    ]);
    expect(approved.versions[1]?.parentVersionId).toBe(originalId);
    expect(approved.approvedVersionId).toBe(optimizedId);
  });

  it("keeps a video snapshot addressable after its source artifact is deleted", async () => {
    const run = await prisma.agentRun.create({
      data: {
        userId,
        threadId: crypto.randomUUID(),
        idempotencyKey: crypto.randomUUID(),
        deadlineAt: new Date(Date.now() + 120_000),
        promptHash: "video-source-prompt",
        status: "SUCCEEDED",
        finishedAt: new Date(),
      },
    });
    const snapshot = {
      title: "Video source",
      html: "<main>Video</main>",
      css: "main{color:green}",
      javascript: "",
      explanation: "Video source artifact.",
      warnings: [] as string[],
    };
    const snapshotJson = JSON.stringify(snapshot);
    const artifact = await prisma.animationArtifact.create({
      data: {
        runId: run.id,
        ...snapshot,
        validationReport: { valid: true, issues: [] },
        contentHash: hashText(snapshotJson),
      },
    });
    const jobId = crypto.randomUUID();
    const encrypted = encryptText(
      snapshotJson,
      TEST_KEY,
      1,
      `video-job:${jobId}:artifact`,
    );
    await prisma.animationVideoJob.create({
      data: {
        id: jobId,
        userId,
        runId: run.id,
        artifactId: artifact.id,
        durationSeconds: 5,
        resolution: "HD_720",
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000),
        artifactSnapshotCiphertext: encrypted.ciphertext,
        artifactSnapshotIv: encrypted.iv,
        artifactSnapshotAuthTag: encrypted.authTag,
        artifactSnapshotKeyVersion: encrypted.keyVersion,
        artifactSnapshotHash: hashText(snapshotJson),
      },
    });
    await prisma.animationArtifact.delete({ where: { id: artifact.id } });
    const persisted = await prisma.animationVideoJob.findUniqueOrThrow({
      where: { id: jobId },
    });
    expect(persisted.runId).toBe(run.id);
    expect(persisted.artifactId).toBeNull();
    expect(
      decryptText(
        {
          ciphertext: persisted.artifactSnapshotCiphertext!,
          iv: persisted.artifactSnapshotIv!,
          authTag: persisted.artifactSnapshotAuthTag!,
          keyVersion: persisted.artifactSnapshotKeyVersion!,
        },
        TEST_KEY,
        `video-job:${jobId}:artifact`,
      ),
    ).toBe(snapshotJson);
  });
});
