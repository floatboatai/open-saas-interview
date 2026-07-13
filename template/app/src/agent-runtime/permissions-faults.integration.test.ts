import { PrismaClient, type User } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encryptText, hashText } from "./crypto";
import { FakeAiProvider } from "./provider";
import { AgentRuntimeError } from "./types";

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const TEST_KEY = Buffer.alloc(32, 11).toString("base64");

/** Configures every validated server variable before importing Wasp operations. */
function configureServerTestEnvironment(): void {
  if (!databaseUrl) return;
  Object.assign(process.env, {
    DATABASE_URL: databaseUrl,
    NODE_ENV: "development",
    AI_AGENT_PROVIDER_MODE: "fake",
    AI_AGENT_ENCRYPTION_KEY: TEST_KEY,
    AI_AGENT_ENCRYPTION_KEY_VERSION: "1",
    AI_AGENT_OPTIMIZER_MODEL: "fake-optimizer",
    AI_AGENT_GENERATOR_MODEL: "fake-generator",
    AI_AGENT_DAILY_BUDGET_MICROS: "500000",
    AI_AGENT_MAX_RUN_COST_MICROS: "100000",
    AI_AGENT_INPUT_MICROS_PER_MILLION_TOKENS: "150000",
    AI_AGENT_OUTPUT_MICROS_PER_MILLION_TOKENS: "600000",
    AI_AGENT_PROVIDER_TIMEOUT_MS: "1000",
    AI_AGENT_RUN_TIMEOUT_MS: "120000",
    AI_AGENT_RETRY_LIMIT: "0",
    AI_AGENT_QUEUE_ALERT_SECONDS: "30",
    AI_AGENT_HEARTBEAT_ALERT_SECONDS: "30",
    AI_AGENT_FAILURE_RATE_PERCENT: "25",
    AI_AGENT_FAILURE_RATE_MIN_RUNS: "10",
    AI_AGENT_RETENTION_DAYS: "30",
    AI_VIDEO_RENDERER_MODE: "fake",
    AI_VIDEO_STORAGE_MODE: "local",
    AI_VIDEO_LOCAL_STORAGE_DIR: "/tmp/open-saas-agent-video-tests",
    AI_VIDEO_DAILY_SECONDS: "30",
    AI_VIDEO_GLOBAL_CONCURRENCY: "1",
    AI_VIDEO_RETENTION_DAYS: "7",
    AI_VIDEO_MAX_OUTPUT_BYTES: "104857600",
    AI_VIDEO_JOB_TIMEOUT_MS: "300000",
    STRIPE_API_KEY: "test",
    STRIPE_WEBHOOK_SECRET: "test",
    LEMONSQUEEZY_API_KEY: "test",
    LEMONSQUEEZY_WEBHOOK_SECRET: "test",
    LEMONSQUEEZY_STORE_ID: "test",
    POLAR_ORGANIZATION_ACCESS_TOKEN: "test",
    POLAR_SANDBOX_MODE: "true",
    POLAR_WEBHOOK_SECRET: "test",
    PAYMENTS_HOBBY_SUBSCRIPTION_PLAN_ID: "test",
    PAYMENTS_PRO_SUBSCRIPTION_PLAN_ID: "test",
    PAYMENTS_CREDITS_10_PLAN_ID: "test",
    OPENAI_API_KEY: "test",
    AWS_S3_REGION: "test",
    AWS_S3_IAM_ACCESS_KEY: "test",
    AWS_S3_IAM_SECRET_KEY: "test",
    AWS_S3_FILES_BUCKET: "test",
    PLAUSIBLE_API_KEY: "test",
    PLAUSIBLE_SITE_ID: "test",
    PLAUSIBLE_BASE_URL: "https://example.com",
    GOOGLE_ANALYTICS_CLIENT_EMAIL: "test@example.com",
    GOOGLE_ANALYTICS_PRIVATE_KEY: "test",
    GOOGLE_ANALYTICS_PROPERTY_ID: "test",
  });
}

configureServerTestEnvironment();

describeWithDatabase("Agent Runtime permissions and worker faults", () => {
  const prisma = new PrismaClient({
    datasources: {
      db: { url: databaseUrl ?? "postgresql://localhost:5432/disabled" },
    },
  });
  let operations: typeof import("./operations");
  let promptRuntime: typeof import("./prompt-runtime");
  let videoRuntime: typeof import("./video-runtime");
  let workflow: typeof import("./workflow");
  let owner: User;
  let outsider: User;
  let admin: User;

  beforeAll(async () => {
    [operations, promptRuntime, videoRuntime, workflow] = await Promise.all([
      import("./operations"),
      import("./prompt-runtime"),
      import("./video-runtime"),
      import("./workflow"),
    ]);
    [owner, outsider, admin] = await Promise.all([
      prisma.user.create({
        data: { email: `agent-owner-${Date.now()}@example.com` },
      }),
      prisma.user.create({
        data: { email: `agent-outsider-${Date.now()}@example.com` },
      }),
      prisma.user.create({
        data: { email: `agent-admin-${Date.now()}@example.com`, isAdmin: true },
      }),
    ]);
  });

  afterAll(async () => {
    const userIds = [owner?.id, outsider?.id, admin?.id].filter(Boolean);
    await prisma.adminAuditLog.deleteMany({
      where: { actorId: { in: userIds } },
    });
    await prisma.promptDraft.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.agentRun.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it("enforces Prompt Draft ownership and audits administrator reveal", async () => {
    const draft = await promptRuntime.createAnimationPromptDraft(
      {
        prompt: "Create an accessible orbit animation",
        idempotencyKey: crypto.randomUUID(),
      },
      createContext(owner),
    );
    await expect(
      promptRuntime.getAnimationPromptDraft(
        { draftId: draft.id },
        createContext(outsider),
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    const revealed = await operations.revealPromptDraftSensitiveContent(
      {
        draftId: draft.id,
        reason: "Investigate optimizer output quality",
        requestId: crypto.randomUUID(),
      },
      createContext(admin),
    );
    expect(revealed.versions[0]?.content).toBe(
      "Create an accessible orbit animation",
    );
    await expect(
      prisma.adminAuditLog.count({
        where: {
          actorId: admin.id,
          targetType: "PromptDraft",
          targetId: draft.id,
          action: "REVEAL_PROMPT_DRAFT_CONTENT",
        },
      }),
    ).resolves.toBe(1);
  });

  it("prevents another user from viewing or cancelling a video job", async () => {
    const run = await createRun({
      userId: owner.id,
      status: "SUCCEEDED",
      artifact: true,
    });
    const snapshotJson = JSON.stringify({
      title: "Permission artifact",
      html: "<main>Safe</main>",
      css: "main{color:blue}",
      javascript: "",
      explanation: "A safe test artifact.",
      warnings: [],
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
        userId: owner.id,
        runId: run.id,
        artifactId: (
          await prisma.animationArtifact.findUniqueOrThrow({
            where: { runId: run.id },
          })
        ).id,
        durationSeconds: 3,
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
    await expect(
      videoRuntime.getAnimationVideoJobs(
        { runId: run.id },
        createContext(outsider),
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      videoRuntime.cancelAnimationVideo({ jobId }, createContext(outsider)),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("publishes both video formats and settles seconds through the real worker", async () => {
    const run = await createRun({
      userId: owner.id,
      status: "SUCCEEDED",
      artifact: true,
    });
    const artifact = await prisma.animationArtifact.findUniqueOrThrow({
      where: { runId: run.id },
    });
    const snapshotJson = JSON.stringify({
      title: artifact.title,
      html: artifact.html,
      css: artifact.css,
      javascript: artifact.javascript,
      explanation: artifact.explanation,
      warnings: artifact.warnings,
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
        userId: owner.id,
        runId: run.id,
        artifactId: artifact.id,
        durationSeconds: 3,
        resolution: "HD_720",
        idempotencyKey: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000),
        artifactSnapshotCiphertext: encrypted.ciphertext,
        artifactSnapshotIv: encrypted.iv,
        artifactSnapshotAuthTag: encrypted.authTag,
        artifactSnapshotKeyVersion: encrypted.keyVersion,
        artifactSnapshotHash: hashText(snapshotJson),
        usageEntries: {
          create: {
            userId: owner.id,
            type: "RESERVE",
            amountSeconds: 3,
            budgetDate: new Date(new Date().toISOString().slice(0, 10)),
            description: "test reserve",
          },
        },
      },
    });
    await videoRuntime.executeAnimationVideo(jobId);
    const completed = await prisma.animationVideoJob.findUniqueOrThrow({
      where: { id: jobId },
      include: { assets: true, usageEntries: true },
    });
    expect(completed.status).toBe("SUCCEEDED");
    expect(completed.progress).toBe(100);
    expect(completed.assets.map((asset) => asset.format).sort()).toEqual([
      "MP4",
      "WEBM",
    ]);
    expect(
      completed.usageEntries.reduce(
        (total, entry) => total + entry.amountSeconds,
        0,
      ),
    ).toBe(completed.actualDurationSeconds);
    await videoRuntime.deleteAnimationVideo({ jobId }, createContext(owner));
  });

  /** Builds an authenticated Wasp operation context from real Prisma delegates. */
  function createContext(user: User) {
    return {
      user,
      entities: {
        User: prisma.user,
        AgentRun: prisma.agentRun,
        AgentStep: prisma.agentStep,
        AiInvocation: prisma.aiInvocation,
        AnimationArtifact: prisma.animationArtifact,
        UsageLedger: prisma.usageLedger,
        Alert: prisma.alert,
        AdminAuditLog: prisma.adminAuditLog,
      },
    };
  }

  /** Creates a run with an encrypted prompt and optional validated artifact. */
  async function createRun(input: {
    userId: string;
    status?: "QUEUED" | "SUCCEEDED";
    artifact?: boolean;
  }) {
    const runId = crypto.randomUUID();
    const prompt = "Create a permission test animation";
    const encrypted = encryptText(prompt, TEST_KEY, 1, `run:${runId}:prompt`);
    return prisma.agentRun.create({
      data: {
        id: runId,
        userId: input.userId,
        threadId: runId,
        idempotencyKey: crypto.randomUUID(),
        deadlineAt: new Date(Date.now() + 120_000),
        status: input.status ?? "QUEUED",
        finishedAt: input.status === "SUCCEEDED" ? new Date() : null,
        promptHash: hashText(prompt),
        promptCiphertext: encrypted.ciphertext,
        promptIv: encrypted.iv,
        promptAuthTag: encrypted.authTag,
        promptKeyVersion: encrypted.keyVersion,
        ...(input.artifact
          ? {
              artifact: {
                create: {
                  title: "Permission artifact",
                  html: "<main>Safe</main>",
                  css: "main{color:blue}",
                  javascript: "",
                  explanation: "A safe test artifact.",
                  warnings: [],
                  validationReport: { valid: true, issues: [] },
                  contentHash: hashText(
                    JSON.stringify({
                      title: "Permission artifact",
                      html: "<main>Safe</main>",
                      css: "main{color:blue}",
                      javascript: "",
                      explanation: "A safe test artifact.",
                      warnings: [],
                    }),
                  ),
                },
              },
            }
          : {}),
      },
    });
  }

  /** Creates a revision run that can be executed through the real worker. */
  async function createFaultRun(input: {
    cancelRequested?: boolean;
    revisionBaseHash?: string | null;
    includeRevisionBase?: boolean;
  }) {
    const runId = crypto.randomUUID();
    const prompt = "Make the animation blue";
    const encryptedPrompt = encryptText(
      prompt,
      TEST_KEY,
      1,
      `run:${runId}:prompt`,
    );
    const baseJson = JSON.stringify({
      title: "Base",
      html: "<main>Base</main>",
      css: "main{color:red}",
      javascript: "",
      explanation: "Base animation.",
      warnings: [],
    });
    const encryptedBase = encryptText(
      baseJson,
      TEST_KEY,
      1,
      `run:${runId}:revision-base`,
    );
    const run = await prisma.agentRun.create({
      data: {
        id: runId,
        userId: owner.id,
        mode: "REVISE",
        threadId: runId,
        idempotencyKey: crypto.randomUUID(),
        deadlineAt: new Date(Date.now() + 120_000),
        cancelRequestedAt: input.cancelRequested ? new Date() : null,
        optimizePrompt: false,
        reservedCostMicros: 1_000,
        promptHash: hashText(prompt),
        promptCiphertext: encryptedPrompt.ciphertext,
        promptIv: encryptedPrompt.iv,
        promptAuthTag: encryptedPrompt.authTag,
        promptKeyVersion: encryptedPrompt.keyVersion,
        ...(input.includeRevisionBase
          ? {
              revisionBaseCiphertext: encryptedBase.ciphertext,
              revisionBaseIv: encryptedBase.iv,
              revisionBaseAuthTag: encryptedBase.authTag,
              revisionBaseKeyVersion: encryptedBase.keyVersion,
              revisionBaseHash:
                input.revisionBaseHash === undefined
                  ? hashText(baseJson)
                  : input.revisionBaseHash,
            }
          : {}),
        steps: {
          create: [
            { kind: "OPTIMIZE", sequence: 1, status: "SKIPPED" },
            { kind: "GENERATE", sequence: 2 },
            { kind: "VALIDATE", sequence: 3 },
            { kind: "REPAIR", sequence: 4 },
            { kind: "FINALIZE", sequence: 5 },
          ],
        },
        usageEntries: {
          create: {
            userId: owner.id,
            type: "RESERVE",
            amountMicros: 1_000,
            budgetDate: new Date(
              Date.UTC(
                new Date().getUTCFullYear(),
                new Date().getUTCMonth(),
                new Date().getUTCDate(),
              ),
            ),
            description: "Fault test reservation",
          },
        },
      },
    });
    return run;
  }

  it("limits user list, detail, thread, cancellation, and revision access", async () => {
    const ownerRun = await createRun({
      userId: owner.id,
      status: "SUCCEEDED",
      artifact: true,
    });
    const outsiderRun = await createRun({ userId: outsider.id });
    const ownerContext = createContext(owner);
    const outsiderContext = createContext(outsider);

    const ownerRuns = await operations.getMyAgentRuns(
      undefined,
      ownerContext as Parameters<typeof operations.getMyAgentRuns>[1],
    );
    expect(ownerRuns.map((run) => run.id)).toContain(ownerRun.id);
    expect(ownerRuns.map((run) => run.id)).not.toContain(outsiderRun.id);
    await expect(
      operations.getAgentRun(
        { runId: ownerRun.id },
        outsiderContext as Parameters<typeof operations.getAgentRun>[1],
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      operations.getAgentRunThread(
        { runId: ownerRun.id, take: 20 },
        outsiderContext as Parameters<typeof operations.getAgentRunThread>[1],
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      operations.cancelAgentRun(
        { runId: ownerRun.id },
        outsiderContext as Parameters<typeof operations.cancelAgentRun>[1],
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      operations.reviseAgentRun(
        {
          runId: ownerRun.id,
          instruction: "Make it slower",
          optimizePrompt: true,
          idempotencyKey: crypto.randomUUID(),
        },
        outsiderContext as Parameters<typeof operations.reviseAgentRun>[1],
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("rejects revision sources that are not successful or lack artifacts", async () => {
    const queued = await createRun({ userId: owner.id });
    const withoutArtifact = await createRun({
      userId: owner.id,
      status: "SUCCEEDED",
    });
    const context = createContext(owner);
    const revise = (runId: string) =>
      operations.reviseAgentRun(
        {
          runId,
          instruction: "Make it slower",
          optimizePrompt: true,
          idempotencyKey: crypto.randomUUID(),
        },
        context as Parameters<typeof operations.reviseAgentRun>[1],
      );

    await expect(revise(queued.id)).rejects.toMatchObject({ statusCode: 409 });
    await expect(revise(withoutArtifact.id)).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it("denies admin operations to users and audits administrator reveal", async () => {
    const run = await createRun({ userId: owner.id, status: "SUCCEEDED" });
    const ownerContext = createContext(owner);
    const adminContext = createContext(admin);
    await expect(
      operations.getAdminAgentRuns(
        { take: 20 },
        ownerContext as Parameters<typeof operations.getAdminAgentRuns>[1],
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      operations.revealAgentRunSensitiveContent(
        {
          runId: run.id,
          reason: "Unauthorized inspection attempt",
          requestId: crypto.randomUUID(),
        },
        ownerContext as Parameters<
          typeof operations.revealAgentRunSensitiveContent
        >[1],
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const requestId = crypto.randomUUID();
    const revealed = await operations.revealAgentRunSensitiveContent(
      {
        runId: run.id,
        reason: "Investigating a reported generation failure",
        requestId,
      },
      adminContext as Parameters<
        typeof operations.revealAgentRunSensitiveContent
      >[1],
    );
    expect(revealed.originalPrompt).toBe("Create a permission test animation");
    await expect(
      prisma.adminAuditLog.findFirstOrThrow({ where: { requestId } }),
    ).resolves.toMatchObject({
      actorId: admin.id,
      action: "REVEAL_AGENT_CONTENT",
      targetId: run.id,
    });
  });

  it("fails and settles a revision whose base snapshot is missing", async () => {
    const run = await createFaultRun({ includeRevisionBase: false });
    const provider = new FakeAiProvider(async () => {
      throw new Error("Provider must not be called without a revision base");
    });

    await workflow.executeAnimationAgentRun(run.id, provider);
    await expect(
      prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } }),
    ).resolves.toMatchObject({
      status: "FAILED",
      errorCategory: "INFRASTRUCTURE",
      errorMessage: "The revision base is no longer available",
    });
    await expect(
      prisma.alert.findUnique({ where: { dedupeKey: `run-failed:${run.id}` } }),
    ).resolves.toMatchObject({ type: "AGENT_RUN_FAILED" });
    const ledger = await prisma.usageLedger.aggregate({
      where: { runId: run.id },
      _sum: { amountMicros: true },
    });
    expect(ledger._sum.amountMicros).toBe(0);
  });

  it("detects a corrupted revision base hash before provider invocation", async () => {
    const run = await createFaultRun({
      includeRevisionBase: true,
      revisionBaseHash: "corrupted-hash",
    });
    const provider = new FakeAiProvider(async () => {
      throw new Error("Provider must not be called with a corrupted base");
    });

    await workflow.executeAnimationAgentRun(run.id, provider);
    await expect(
      prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } }),
    ).resolves.toMatchObject({
      status: "FAILED",
      errorCategory: "INFRASTRUCTURE",
      errorMessage: "The revision base hash does not match",
    });
  });

  it("settles a pre-cancelled run without invoking the provider", async () => {
    const run = await createFaultRun({
      cancelRequested: true,
      includeRevisionBase: true,
    });
    const provider = new FakeAiProvider(async () => {
      throw new Error("Provider must not be called after cancellation");
    });

    await workflow.executeAnimationAgentRun(run.id, provider);
    await expect(
      prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } }),
    ).resolves.toMatchObject({
      status: "CANCELLED",
      errorCategory: "CANCELLED",
    });
    const ledger = await prisma.usageLedger.aggregate({
      where: { runId: run.id },
      _sum: { amountMicros: true },
    });
    expect(ledger._sum.amountMicros).toBe(0);
  });

  it("records and settles a provider timeout", async () => {
    const run = await createFaultRun({ includeRevisionBase: true });
    const provider = new FakeAiProvider(async () => {
      throw new AgentRuntimeError(
        "The provider timed out",
        "TIMEOUT",
        true,
        "PROVIDER_TIMEOUT",
      );
    });

    await workflow.executeAnimationAgentRun(run.id, provider);
    await expect(
      prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } }),
    ).resolves.toMatchObject({
      status: "FAILED",
      errorCategory: "TIMEOUT",
    });
    await expect(
      prisma.aiInvocation.findFirstOrThrow({ where: { runId: run.id } }),
    ).resolves.toMatchObject({
      attempt: 1,
      errorCategory: "TIMEOUT",
      errorCode: "PROVIDER_TIMEOUT",
    });
    const ledger = await prisma.usageLedger.aggregate({
      where: { runId: run.id },
      _sum: { amountMicros: true },
    });
    expect(ledger._sum.amountMicros).toBe(0);
  });

  it("fails securely when generation and repair both remain unsafe", async () => {
    const run = await createFaultRun({ includeRevisionBase: true });
    const unsafeDraft = {
      title: "Unsafe external script",
      html: '<main><script src="https://evil.example/payload.js"></script></main>',
      css: "main{color:red}",
      javascript: "",
      explanation: "An intentionally unsafe integration fixture.",
      warnings: [],
    };
    const provider = new FakeAiProvider(async (request, invocation) => {
      const data = request.schema.parse(unsafeDraft);
      return {
        data,
        rawResponse: JSON.stringify(data),
        providerRequestId: `unsafe-${invocation}`,
        usage: { inputTokens: 10, outputTokens: 10 },
      };
    });

    await workflow.executeAnimationAgentRun(run.id, provider);
    await expect(
      prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } }),
    ).resolves.toMatchObject({
      status: "FAILED",
      errorCategory: "SECURITY",
    });
    await expect(
      prisma.agentStep.findUniqueOrThrow({
        where: { runId_kind: { runId: run.id, kind: "REPAIR" } },
      }),
    ).resolves.toMatchObject({ status: "FAILED", errorCategory: "SECURITY" });
    expect(await prisma.aiInvocation.count({ where: { runId: run.id } })).toBe(
      2,
    );
    await expect(
      prisma.alert.findUniqueOrThrow({
        where: { dedupeKey: `run-failed:${run.id}` },
      }),
    ).resolves.toMatchObject({ severity: "CRITICAL" });
  });
});
