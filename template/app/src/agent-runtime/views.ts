import type {
  AgentRun,
  AgentStep,
  AiInvocation,
  AnimationArtifact,
} from "wasp/entities";
import type {
  AgentRunDetail,
  AgentRunSummary,
  AnimationArtifactView,
  SerializableJson,
} from "./contracts";
import { decryptText } from "./crypto";

type RunWithArtifact = AgentRun & { artifact?: AnimationArtifact | null };

/** Maps an internal run to the non-sensitive list representation. */
export function toAgentRunSummary(run: RunWithArtifact): AgentRunSummary {
  return {
    id: run.id,
    parentRunId: run.parentRunId,
    mode: run.mode,
    threadId: run.threadId,
    status: run.status,
    currentStep: run.currentStep,
    optimizePrompt: run.optimizePrompt,
    optimizedPromptScore: run.optimizedPromptScore,
    reservedCostMicros: run.reservedCostMicros,
    actualCostMicros: run.actualCostMicros,
    errorCategory: run.errorCategory,
    errorMessage: run.errorMessage,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    cancelRequestedAt: run.cancelRequestedAt,
    hasArtifact: Boolean(run.artifact),
  };
}

/** Maps a validated artifact to a client-safe representation. */
export function toAnimationArtifactView(
  artifact: AnimationArtifact | null,
): AnimationArtifactView | null {
  if (!artifact) return null;
  return {
    id: artifact.id,
    title: artifact.title,
    html: artifact.html,
    css: artifact.css,
    javascript: artifact.javascript,
    explanation: artifact.explanation,
    warnings: Array.isArray(artifact.warnings)
      ? artifact.warnings.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
    validationReport: artifact.validationReport as SerializableJson,
    createdAt: artifact.createdAt,
  };
}

/** Builds a run detail while decrypting content only for an authorized owner. */
export function toAgentRunDetail(
  run: AgentRun & {
    steps: AgentStep[];
    invocations: AiInvocation[];
    artifact: AnimationArtifact | null;
  },
  encryptionKey: string,
  includeSensitiveContent: boolean,
): AgentRunDetail {
  return {
    ...toAgentRunSummary(run),
    originalPrompt: includeSensitiveContent
      ? decryptRunField(
          run.promptCiphertext,
          run.promptIv,
          run.promptAuthTag,
          run.promptKeyVersion,
          encryptionKey,
          `run:${run.id}:prompt`,
        )
      : null,
    approvedPrompt: includeSensitiveContent
      ? decryptRunField(
          run.approvedPromptCiphertext,
          run.approvedPromptIv,
          run.approvedPromptAuthTag,
          run.approvedPromptKeyVersion,
          encryptionKey,
          `run:${run.id}:approved-prompt`,
        )
      : null,
    optimizedPrompt: includeSensitiveContent
      ? decryptRunField(
          run.optimizedPromptCiphertext,
          run.optimizedPromptIv,
          run.optimizedPromptAuthTag,
          run.optimizedPromptKeyVersion,
          encryptionKey,
          `run:${run.id}:optimized-prompt`,
        )
      : null,
    optimizedPromptMetadata:
      run.optimizedPromptMetadata as SerializableJson | null,
    steps: run.steps.map((step) => ({
      id: step.id,
      kind: step.kind,
      sequence: step.sequence,
      status: step.status,
      attemptCount: step.attemptCount,
      errorCategory: step.errorCategory,
      errorMessage: step.errorMessage,
      startedAt: step.startedAt,
      finishedAt: step.finishedAt,
    })),
    invocations: run.invocations.map((invocation) => ({
      id: invocation.id,
      stepId: invocation.stepId,
      promptOptimizationJobId: invocation.promptOptimizationJobId,
      provider: invocation.provider,
      model: invocation.model,
      attempt: invocation.attempt,
      durationMs: invocation.durationMs,
      inputTokens: invocation.inputTokens,
      outputTokens: invocation.outputTokens,
      costMicros: invocation.costMicros,
      schemaValid: invocation.schemaValid,
      errorCategory: invocation.errorCategory,
      errorCode: invocation.errorCode,
      createdAt: invocation.createdAt,
      finishedAt: invocation.finishedAt,
    })),
    artifact: toAnimationArtifactView(run.artifact),
  };
}

/** Decrypts one nullable run field after retention cleanup. */
function decryptRunField(
  ciphertext: string | null,
  iv: string | null,
  authTag: string | null,
  keyVersion: number | null,
  encryptionKey: string,
  additionalData: string,
): string | null {
  if (!ciphertext || !iv || !authTag || !keyVersion) return null;
  return decryptText(
    { ciphertext, iv, authTag, keyVersion },
    encryptionKey,
    additionalData,
  );
}
