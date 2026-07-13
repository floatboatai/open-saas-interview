import type { AgentStep, AgentStepKind } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "wasp/server";
import * as z from "zod";
import { upsertAlert } from "./alerts";
import { settleRunBudget } from "./budget";
import { registerRunController, unregisterRunController } from "./cancellation";
import { getAgentRuntimeConfig } from "./config";
import { calculateInvocationCostMicros } from "./cost";
import { decryptText, encryptText, hashText } from "./crypto";
import {
  GENERATOR_SYSTEM_PROMPT,
  OPTIMIZER_SYSTEM_PROMPT,
  REVISION_OPTIMIZER_SYSTEM_PROMPT,
  buildRepairPrompt,
  buildRevisionPrompt,
} from "./prompts";
import { type AiProvider, type AiProviderResult } from "./provider";
import { createConfiguredAiProvider } from "./provider-factory";
import { withRetry } from "./retry";
import {
  AgentRuntimeError,
  animationDraftSchema,
  animationValidationReportSchema,
  promptOptimizationSchema,
  type AnimationDraft,
  type AnimationValidationReport,
} from "./types";
import { validateAnimationDraft } from "./validation";

const TERMINAL_STATUSES = ["SUCCEEDED", "FAILED", "CANCELLED"] as const;

/** Executes one durable Agent Run and resumes from successful checkpoints. */
export async function executeAnimationAgentRun(
  runId: string,
  provider: AiProvider = createConfiguredAiProvider(),
): Promise<void> {
  const config = getAgentRuntimeConfig();
  const leaseToken = randomUUID();
  const leaseDurationMs = Math.max(config.providerTimeoutMs + 15_000, 60_000);
  const acquired = await acquireRunLease(runId, leaseToken, leaseDurationMs);
  if (!acquired) return;

  const controller = new AbortController();
  registerRunController(runId, controller);
  const heartbeat = setInterval(() => {
    void refreshRunLease(runId, leaseToken, leaseDurationMs);
  }, 10_000);

  try {
    const run = await prisma.agentRun.findUniqueOrThrow({
      where: { id: runId },
      include: { steps: { orderBy: { sequence: "asc" } } },
    });
    await assertRunCanContinue(runId, run.deadlineAt);
    const prompt = decryptRunPrompt(run);

    let effectivePrompt = decryptApprovedPrompt(run) ?? prompt;
    if (!run.approvedPromptCiphertext && run.optimizePrompt) {
      const optimization = await executeStructuredStep({
        runId,
        step: getStep(run.steps, "OPTIMIZE"),
        model: config.optimizerModel,
        schemaName: "prompt_optimization",
        schema: promptOptimizationSchema,
        systemPrompt:
          run.mode === "REVISE"
            ? REVISION_OPTIMIZER_SYSTEM_PROMPT
            : OPTIMIZER_SYSTEM_PROMPT,
        userPrompt: prompt,
        provider,
        signal: controller.signal,
        deadlineAt: run.deadlineAt,
      });
      effectivePrompt = optimization.rewrittenPrompt;
      const encrypted = encryptText(
        effectivePrompt,
        config.encryptionKey,
        config.encryptionKeyVersion,
        `run:${runId}:optimized-prompt`,
      );
      await prisma.agentRun.update({
        where: { id: runId },
        data: {
          optimizedPromptCiphertext: encrypted.ciphertext,
          optimizedPromptIv: encrypted.iv,
          optimizedPromptAuthTag: encrypted.authTag,
          optimizedPromptKeyVersion: encrypted.keyVersion,
          optimizedPromptScore: optimization.score,
          optimizedPromptMetadata: {
            missingConstraints: optimization.missingConstraints,
            rationale: optimization.rationale,
          },
        },
      });
    }

    const generationPrompt =
      run.mode === "REVISE"
        ? buildRevisionPrompt(effectivePrompt, decryptRevisionBase(run))
        : effectivePrompt;
    let draft = await executeStructuredStep({
      runId,
      step: getStep(run.steps, "GENERATE"),
      model: config.generatorModel,
      schemaName:
        run.mode === "REVISE" ? "animation_revision" : "animation_draft",
      schema: animationDraftSchema,
      systemPrompt: GENERATOR_SYSTEM_PROMPT,
      userPrompt: generationPrompt,
      provider,
      signal: controller.signal,
      deadlineAt: run.deadlineAt,
    });

    let report = await executeValidationStep(
      runId,
      getStep(run.steps, "VALIDATE"),
      draft,
    );
    if (!report.valid) {
      draft = await executeStructuredStep({
        runId,
        step: getStep(run.steps, "REPAIR"),
        model: config.generatorModel,
        schemaName: "repaired_animation_draft",
        schema: animationDraftSchema,
        systemPrompt: GENERATOR_SYSTEM_PROMPT,
        userPrompt: buildRepairPrompt(generationPrompt, draft, report.issues),
        provider,
        signal: controller.signal,
        deadlineAt: run.deadlineAt,
        runStatus: "REPAIRING",
      });
      report = validateAnimationDraft(draft);
      if (!report.valid) {
        await prisma.agentStep.update({
          where: { id: getStep(run.steps, "REPAIR").id },
          data: {
            status: "FAILED",
            finishedAt: new Date(),
            errorCategory: "SECURITY",
            errorMessage: report.issues
              .map((issue) => issue.message)
              .join("; "),
          },
        });
        throw new AgentRuntimeError(
          "The repaired animation still violates the safety policy",
          "SECURITY",
          false,
          "REPAIR_VALIDATION_FAILED",
        );
      }
    } else {
      await prisma.agentStep.update({
        where: { id: getStep(run.steps, "REPAIR").id },
        data: { status: "SKIPPED", finishedAt: new Date() },
      });
    }

    await finalizeArtifact(
      runId,
      getStep(run.steps, "FINALIZE"),
      draft,
      report,
    );
    await completeRun(runId, leaseToken, "SUCCEEDED");
  } catch (error) {
    await failRun(runId, leaseToken, error);
  } finally {
    clearInterval(heartbeat);
    unregisterRunController(runId);
    await prisma.agentRun.updateMany({
      where: { id: runId, leaseToken },
      data: { leaseToken: null, leaseExpiresAt: null },
    });
  }
}

type StructuredStepInput<T> = {
  runId: string;
  step: AgentStep;
  model: string;
  schemaName: string;
  schema: z.ZodType<T>;
  systemPrompt: string;
  userPrompt: string;
  provider: AiProvider;
  signal: AbortSignal;
  deadlineAt: Date;
  runStatus?: "RUNNING" | "REPAIRING";
};

/** Executes or restores one model-backed step with encrypted checkpointing. */
async function executeStructuredStep<T>(
  input: StructuredStepInput<T>,
): Promise<T> {
  const config = getAgentRuntimeConfig();
  const checkpoint = readStepCheckpoint(input.step, input.schema);
  if (checkpoint) return checkpoint;
  await assertRunCanContinue(input.runId, input.deadlineAt);
  await Promise.all([
    prisma.agentStep.update({
      where: { id: input.step.id },
      data: {
        status: "RUNNING",
        startedAt: input.step.startedAt ?? new Date(),
        errorCategory: null,
        errorMessage: null,
      },
    }),
    prisma.agentRun.update({
      where: { id: input.runId },
      data: {
        status: input.runStatus ?? "RUNNING",
        currentStep: input.step.kind,
        heartbeatAt: new Date(),
      },
    }),
  ]);

  try {
    const previousAttempts = await prisma.aiInvocation.count({
      where: { stepId: input.step.id },
    });
    const result = await withRetry(
      async (localAttempt) => {
        await assertRunCanContinue(input.runId, input.deadlineAt);
        return invokeAndTrack({
          ...input,
          attempt: previousAttempts + localAttempt,
        });
      },
      { maxRetries: config.retryLimit, baseDelayMs: 500, maxDelayMs: 5_000 },
    );
    const checkpointJson = JSON.stringify(result.data);
    const encrypted = encryptText(
      checkpointJson,
      config.encryptionKey,
      config.encryptionKeyVersion,
      `step:${input.step.id}:checkpoint`,
    );
    await prisma.agentStep.update({
      where: { id: input.step.id },
      data: {
        status: "SUCCEEDED",
        finishedAt: new Date(),
        checkpointCiphertext: encrypted.ciphertext,
        checkpointIv: encrypted.iv,
        checkpointAuthTag: encrypted.authTag,
        checkpointKeyVersion: encrypted.keyVersion,
        checkpointHash: hashText(checkpointJson),
      },
    });
    return result.data;
  } catch (error) {
    const runtimeError = normalizeRuntimeError(error);
    await prisma.agentStep.update({
      where: { id: input.step.id },
      data: {
        status: runtimeError.category === "CANCELLED" ? "CANCELLED" : "FAILED",
        finishedAt: new Date(),
        errorCategory: runtimeError.category,
        errorMessage: runtimeError.message.slice(0, 2_000),
      },
    });
    throw runtimeError;
  }
}

/** Persists one provider attempt, usage, raw response, and categorized failure. */
async function invokeAndTrack<T>(
  input: StructuredStepInput<T> & { attempt: number },
): Promise<AiProviderResult<T>> {
  const config = getAgentRuntimeConfig();
  const invocationId = randomUUID();
  const startedAt = Date.now();
  await Promise.all([
    prisma.aiInvocation.create({
      data: {
        id: invocationId,
        runId: input.runId,
        stepId: input.step.id,
        provider: "openai",
        model: input.model,
        attempt: input.attempt,
      },
    }),
    prisma.agentStep.update({
      where: { id: input.step.id },
      data: { attemptCount: { increment: 1 } },
    }),
  ]);
  try {
    const remainingMs = Math.max(1, input.deadlineAt.getTime() - Date.now());
    const result = await input.provider.invokeStructured({
      model: input.model,
      schemaName: input.schemaName,
      schema: input.schema,
      systemPrompt: input.systemPrompt,
      userPrompt: input.userPrompt,
      timeoutMs: Math.min(config.providerTimeoutMs, remainingMs),
      signal: input.signal,
    });
    const costMicros = calculateInvocationCostMicros(result.usage, {
      inputMicrosPerMillionTokens: config.inputMicrosPerMillionTokens,
      outputMicrosPerMillionTokens: config.outputMicrosPerMillionTokens,
    });
    const encrypted = encryptText(
      result.rawResponse,
      config.encryptionKey,
      config.encryptionKeyVersion,
      `invocation:${invocationId}:response`,
    );
    await prisma.$transaction([
      prisma.aiInvocation.update({
        where: { id: invocationId },
        data: {
          finishedAt: new Date(),
          providerRequestId: result.providerRequestId,
          durationMs: Date.now() - startedAt,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          costMicros,
          schemaValid: true,
          responseCiphertext: encrypted.ciphertext,
          responseIv: encrypted.iv,
          responseAuthTag: encrypted.authTag,
          responseKeyVersion: encrypted.keyVersion,
          responseHash: hashText(result.rawResponse),
        },
      }),
      prisma.agentRun.update({
        where: { id: input.runId },
        data: {
          actualCostMicros: { increment: costMicros },
          heartbeatAt: new Date(),
        },
      }),
    ]);
    return result;
  } catch (error) {
    const runtimeError = normalizeRuntimeError(error);
    await prisma.aiInvocation.update({
      where: { id: invocationId },
      data: {
        finishedAt: new Date(),
        durationMs: Date.now() - startedAt,
        schemaValid: runtimeError.category === "STRUCTURE" ? false : null,
        errorCategory: runtimeError.category,
        errorCode: runtimeError.code,
      },
    });
    throw runtimeError;
  }
}

/** Executes or restores the deterministic validation checkpoint. */
async function executeValidationStep(
  runId: string,
  step: AgentStep,
  draft: AnimationDraft,
): Promise<AnimationValidationReport> {
  const checkpoint = readStepCheckpoint(step, animationValidationReportSchema);
  if (checkpoint) return checkpoint;
  await Promise.all([
    prisma.agentRun.update({
      where: { id: runId },
      data: {
        status: "VALIDATING",
        currentStep: "VALIDATE",
        heartbeatAt: new Date(),
      },
    }),
    prisma.agentStep.update({
      where: { id: step.id },
      data: {
        status: "RUNNING",
        startedAt: step.startedAt ?? new Date(),
        attemptCount: { increment: 1 },
      },
    }),
  ]);
  const report = validateAnimationDraft(draft);
  await writeStepCheckpoint(
    step.id,
    report,
    report.valid ? undefined : "SECURITY",
  );
  return report;
}

/** Stores the final validated artifact and its deterministic checkpoint. */
async function finalizeArtifact(
  runId: string,
  step: AgentStep,
  draft: AnimationDraft,
  report: AnimationValidationReport,
): Promise<void> {
  if (step.status === "SUCCEEDED") return;
  await Promise.all([
    prisma.agentRun.update({
      where: { id: runId },
      data: { currentStep: "FINALIZE", heartbeatAt: new Date() },
    }),
    prisma.agentStep.update({
      where: { id: step.id },
      data: {
        status: "RUNNING",
        startedAt: step.startedAt ?? new Date(),
        attemptCount: { increment: 1 },
      },
    }),
  ]);
  const contentHash = hashText(JSON.stringify(draft));
  await prisma.animationArtifact.upsert({
    where: { runId },
    create: {
      runId,
      ...draft,
      warnings: draft.warnings,
      validationReport: report,
      contentHash,
    },
    update: {
      ...draft,
      warnings: draft.warnings,
      validationReport: report,
      contentHash,
    },
  });
  await writeStepCheckpoint(step.id, { contentHash });
}

/** Writes an encrypted deterministic checkpoint and terminal step state. */
async function writeStepCheckpoint(
  stepId: string,
  value: unknown,
  errorCategory?: string,
): Promise<void> {
  const config = getAgentRuntimeConfig();
  const checkpointJson = JSON.stringify(value);
  const encrypted = encryptText(
    checkpointJson,
    config.encryptionKey,
    config.encryptionKeyVersion,
    `step:${stepId}:checkpoint`,
  );
  await prisma.agentStep.update({
    where: { id: stepId },
    data: {
      status: "SUCCEEDED",
      finishedAt: new Date(),
      errorCategory,
      checkpointCiphertext: encrypted.ciphertext,
      checkpointIv: encrypted.iv,
      checkpointAuthTag: encrypted.authTag,
      checkpointKeyVersion: encrypted.keyVersion,
      checkpointHash: hashText(checkpointJson),
    },
  });
}

/** Reads and validates an encrypted checkpoint when one has completed. */
function readStepCheckpoint<T>(
  step: AgentStep,
  schema: z.ZodType<T>,
): T | null {
  if (
    step.status !== "SUCCEEDED" ||
    !step.checkpointCiphertext ||
    !step.checkpointIv ||
    !step.checkpointAuthTag ||
    !step.checkpointKeyVersion
  ) {
    return null;
  }
  const config = getAgentRuntimeConfig();
  const json = decryptText(
    {
      ciphertext: step.checkpointCiphertext,
      iv: step.checkpointIv,
      authTag: step.checkpointAuthTag,
      keyVersion: step.checkpointKeyVersion,
    },
    config.encryptionKey,
    `step:${step.id}:checkpoint`,
  );
  if (step.checkpointHash !== hashText(json)) {
    throw new AgentRuntimeError(
      "The persisted step checkpoint hash does not match",
      "INFRASTRUCTURE",
      false,
      "CHECKPOINT_HASH_MISMATCH",
    );
  }
  return schema.parse(JSON.parse(json));
}

/** Acquires an application lease before executing an at-least-once delivery. */
async function acquireRunLease(
  runId: string,
  leaseToken: string,
  leaseDurationMs: number,
): Promise<boolean> {
  const now = new Date();
  const result = await prisma.agentRun.updateMany({
    where: {
      id: runId,
      status: { notIn: [...TERMINAL_STATUSES] },
      OR: [
        { leaseToken: null },
        { leaseExpiresAt: null },
        { leaseExpiresAt: { lt: now } },
      ],
    },
    data: {
      leaseToken,
      leaseExpiresAt: new Date(now.getTime() + leaseDurationMs),
      heartbeatAt: now,
      status: "RUNNING",
    },
  });
  if (result.count === 1) {
    await prisma.agentRun.updateMany({
      where: { id: runId, startedAt: null },
      data: { startedAt: now },
    });
  }
  return result.count === 1;
}

/** Extends the application lease while a worker is healthy. */
async function refreshRunLease(
  runId: string,
  leaseToken: string,
  leaseDurationMs: number,
): Promise<void> {
  const now = new Date();
  await prisma.agentRun.updateMany({
    where: { id: runId, leaseToken },
    data: {
      heartbeatAt: now,
      leaseExpiresAt: new Date(now.getTime() + leaseDurationMs),
    },
  });
}

/** Stops work when the persisted cancel flag or run deadline is reached. */
async function assertRunCanContinue(
  runId: string,
  deadlineAt: Date,
): Promise<void> {
  const run = await prisma.agentRun.findUniqueOrThrow({
    where: { id: runId },
    select: { cancelRequestedAt: true },
  });
  if (run.cancelRequestedAt) {
    throw new AgentRuntimeError(
      "The Agent Run was cancelled",
      "CANCELLED",
      false,
    );
  }
  if (Date.now() >= deadlineAt.getTime()) {
    throw new AgentRuntimeError(
      "The Agent Run exceeded its deadline",
      "TIMEOUT",
      false,
      "RUN_DEADLINE_EXCEEDED",
    );
  }
}

/** Finalizes a successful run and settles its reserved budget. */
async function completeRun(
  runId: string,
  leaseToken: string,
  status: "SUCCEEDED",
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const run = await tx.agentRun.update({
      where: { id: runId },
      data: {
        status,
        currentStep: "FINALIZE",
        finishedAt: new Date(),
        leaseToken: null,
        leaseExpiresAt: null,
        errorCategory: null,
        errorMessage: null,
      },
    });
    await settleRunBudget(tx, run, new Date());
  });
}

/** Moves a failed or cancelled run to a terminal state and emits an alert. */
async function failRun(
  runId: string,
  leaseToken: string,
  error: unknown,
): Promise<void> {
  const runtimeError = normalizeRuntimeError(error);
  const status = runtimeError.category === "CANCELLED" ? "CANCELLED" : "FAILED";
  await prisma.$transaction(async (tx) => {
    const run = await tx.agentRun.update({
      where: { id: runId },
      data: {
        status,
        finishedAt: new Date(),
        leaseToken: null,
        leaseExpiresAt: null,
        errorCategory: runtimeError.category,
        errorMessage: runtimeError.message.slice(0, 2_000),
      },
    });
    await settleRunBudget(tx, run, new Date());
  });
  if (status === "FAILED") {
    await upsertAlert(prisma, {
      dedupeKey: `run-failed:${runId}`,
      type: "AGENT_RUN_FAILED",
      severity: runtimeError.category === "SECURITY" ? "CRITICAL" : "WARNING",
      title: "Agent Run reached a failed terminal state",
      details: { category: runtimeError.category, code: runtimeError.code },
      runId,
    });
  }
  await prisma.agentRun.updateMany({
    where: { id: runId, leaseToken },
    data: { leaseToken: null, leaseExpiresAt: null },
  });
}

/** Returns a required step from the fixed workflow definition. */
function getStep(steps: AgentStep[], kind: AgentStepKind): AgentStep {
  const step = steps.find((candidate) => candidate.kind === kind);
  if (!step) {
    throw new AgentRuntimeError(
      `The ${kind} step is missing from the run`,
      "INFRASTRUCTURE",
      false,
      "STEP_MISSING",
    );
  }
  return step;
}

/** Decrypts the original prompt required by the workflow. */
function decryptRunPrompt(run: {
  id: string;
  promptCiphertext: string | null;
  promptIv: string | null;
  promptAuthTag: string | null;
  promptKeyVersion: number | null;
}): string {
  if (
    !run.promptCiphertext ||
    !run.promptIv ||
    !run.promptAuthTag ||
    !run.promptKeyVersion
  ) {
    throw new AgentRuntimeError(
      "The original prompt is no longer available",
      "INFRASTRUCTURE",
      false,
      "PROMPT_UNAVAILABLE",
    );
  }
  return decryptText(
    {
      ciphertext: run.promptCiphertext,
      iv: run.promptIv,
      authTag: run.promptAuthTag,
      keyVersion: run.promptKeyVersion,
    },
    getAgentRuntimeConfig().encryptionKey,
    `run:${run.id}:prompt`,
  );
}

/** Decrypts a user-approved preflight prompt when the run has one. */
function decryptApprovedPrompt(run: {
  id: string;
  approvedPromptCiphertext: string | null;
  approvedPromptIv: string | null;
  approvedPromptAuthTag: string | null;
  approvedPromptKeyVersion: number | null;
  approvedPromptHash: string | null;
}): string | null {
  if (!run.approvedPromptCiphertext) return null;
  if (
    !run.approvedPromptIv ||
    !run.approvedPromptAuthTag ||
    !run.approvedPromptKeyVersion ||
    !run.approvedPromptHash
  ) {
    throw new AgentRuntimeError(
      "The approved prompt is incomplete",
      "INFRASTRUCTURE",
      false,
      "APPROVED_PROMPT_INCOMPLETE",
    );
  }
  const value = decryptText(
    {
      ciphertext: run.approvedPromptCiphertext,
      iv: run.approvedPromptIv,
      authTag: run.approvedPromptAuthTag,
      keyVersion: run.approvedPromptKeyVersion,
    },
    getAgentRuntimeConfig().encryptionKey,
    `run:${run.id}:approved-prompt`,
  );
  if (hashText(value) !== run.approvedPromptHash) {
    throw new AgentRuntimeError(
      "The approved prompt hash does not match",
      "INFRASTRUCTURE",
      false,
      "APPROVED_PROMPT_HASH_MISMATCH",
    );
  }
  return value;
}

/** Decrypts and verifies the safe artifact snapshot used by a revision run. */
function decryptRevisionBase(run: {
  id: string;
  revisionBaseCiphertext: string | null;
  revisionBaseIv: string | null;
  revisionBaseAuthTag: string | null;
  revisionBaseKeyVersion: number | null;
  revisionBaseHash: string | null;
}): AnimationDraft {
  if (
    !run.revisionBaseCiphertext ||
    !run.revisionBaseIv ||
    !run.revisionBaseAuthTag ||
    !run.revisionBaseKeyVersion ||
    !run.revisionBaseHash
  ) {
    throw new AgentRuntimeError(
      "The revision base is no longer available",
      "INFRASTRUCTURE",
      false,
      "REVISION_BASE_UNAVAILABLE",
    );
  }
  let json: string;
  try {
    json = decryptText(
      {
        ciphertext: run.revisionBaseCiphertext,
        iv: run.revisionBaseIv,
        authTag: run.revisionBaseAuthTag,
        keyVersion: run.revisionBaseKeyVersion,
      },
      getAgentRuntimeConfig().encryptionKey,
      `run:${run.id}:revision-base`,
    );
  } catch {
    throw new AgentRuntimeError(
      "The revision base could not be decrypted",
      "INFRASTRUCTURE",
      false,
      "REVISION_BASE_DECRYPTION_FAILED",
    );
  }
  if (hashText(json) !== run.revisionBaseHash) {
    throw new AgentRuntimeError(
      "The revision base hash does not match",
      "INFRASTRUCTURE",
      false,
      "REVISION_BASE_HASH_MISMATCH",
    );
  }
  try {
    return animationDraftSchema.parse(JSON.parse(json));
  } catch {
    throw new AgentRuntimeError(
      "The revision base has an invalid structure",
      "INFRASTRUCTURE",
      false,
      "REVISION_BASE_INVALID",
    );
  }
}

/** Normalizes unexpected errors before persistence or retry decisions. */
function normalizeRuntimeError(error: unknown): AgentRuntimeError {
  if (error instanceof AgentRuntimeError) return error;
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return new AgentRuntimeError(
      error.message,
      "STRUCTURE",
      false,
      "CHECKPOINT_OR_RESPONSE_INVALID",
    );
  }
  return new AgentRuntimeError(
    error instanceof Error ? error.message : "Unknown Agent Runtime failure",
    "UNKNOWN",
    false,
  );
}
