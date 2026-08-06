import type { AiReadiness } from "./config";

export type AiDeploymentReadinessReason =
  | AiReadiness["reason"]
  | "BUILD_SHA_MISSING"
  | "DB_SAFETY_CONTRACT_MISSING"
  | "DB_UNAVAILABLE";

export type AiDeploymentReadiness = {
  ready: boolean;
  reason: AiDeploymentReadinessReason;
  buildSha: string | null;
  aiConfigFingerprint: string | null;
  requestHashKeyId: string;
  aiOperationsEnabled: boolean;
  databaseSafetyContractReady: boolean;
};

export function evaluateAiDeploymentReadiness(input: {
  buildSha: string | undefined;
  configReadiness: AiReadiness;
  databaseSafetyContractReady: boolean | null;
}): AiDeploymentReadiness {
  const buildSha = input.buildSha?.trim() || null;
  let reason: AiDeploymentReadinessReason = "READY";

  if (!buildSha) {
    reason = "BUILD_SHA_MISSING";
  } else if (!input.configReadiness.ready) {
    reason = input.configReadiness.reason;
  } else if (input.databaseSafetyContractReady === null) {
    reason = "DB_UNAVAILABLE";
  } else if (!input.databaseSafetyContractReady) {
    reason = "DB_SAFETY_CONTRACT_MISSING";
  }

  return {
    ready: reason === "READY",
    reason,
    buildSha,
    aiConfigFingerprint: input.configReadiness.aiConfigFingerprint,
    requestHashKeyId: input.configReadiness.requestHashKeyId,
    aiOperationsEnabled: input.configReadiness.aiOperationsEnabled,
    databaseSafetyContractReady: input.databaseSafetyContractReady === true,
  };
}

export async function resolveAiDeploymentReadiness(input: {
  buildSha: string | undefined;
  configReadiness: AiReadiness;
  checkDatabaseSafetyContract: () => Promise<boolean>;
  onDatabaseError?: (error: unknown) => void;
}): Promise<AiDeploymentReadiness> {
  let databaseSafetyContractReady: boolean | null = null;
  try {
    databaseSafetyContractReady = await input.checkDatabaseSafetyContract();
  } catch (error) {
    // A readiness probe must fail closed without exposing database errors.
    input.onDatabaseError?.(error);
  }
  return evaluateAiDeploymentReadiness({
    buildSha: input.buildSha,
    configReadiness: input.configReadiness,
    databaseSafetyContractReady,
  });
}
