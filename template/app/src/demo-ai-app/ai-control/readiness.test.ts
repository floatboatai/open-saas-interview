import { describe, expect, it, vi } from "vitest";
import {
  evaluateAiDeploymentReadiness,
  resolveAiDeploymentReadiness,
} from "./readiness";

const configReady = {
  ready: true as const,
  reason: "READY" as const,
  aiConfigFingerprint: "a".repeat(64),
  requestHashKeyId: "ai-request-hmac-v1",
  aiOperationsEnabled: false,
};

describe("AI deployment readiness", () => {
  it("returns deployment evidence only when config, build and DB safety agree", () => {
    expect(
      evaluateAiDeploymentReadiness({
        buildSha: "22c2013197475e483b282c26a07c100187a52575",
        configReadiness: configReady,
        databaseSafetyContractReady: true,
      }),
    ).toEqual({
      ready: true,
      reason: "READY",
      buildSha: "22c2013197475e483b282c26a07c100187a52575",
      aiConfigFingerprint: "a".repeat(64),
      requestHashKeyId: "ai-request-hmac-v1",
      aiOperationsEnabled: false,
      databaseSafetyContractReady: true,
    });
  });

  it("fails closed when build evidence is missing", () => {
    expect(
      evaluateAiDeploymentReadiness({
        buildSha: " ",
        configReadiness: configReady,
        databaseSafetyContractReady: true,
      }),
    ).toMatchObject({
      ready: false,
      reason: "BUILD_SHA_MISSING",
      buildSha: null,
    });
  });

  it("fails closed on fingerprint drift or an absent DB safety contract", () => {
    expect(
      evaluateAiDeploymentReadiness({
        buildSha: "build-1",
        configReadiness: {
          ...configReady,
          ready: false,
          reason: "CONFIG_FINGERPRINT_MISMATCH",
        },
        databaseSafetyContractReady: true,
      }),
    ).toMatchObject({ ready: false, reason: "CONFIG_FINGERPRINT_MISMATCH" });

    expect(
      evaluateAiDeploymentReadiness({
        buildSha: "build-1",
        configReadiness: configReady,
        databaseSafetyContractReady: false,
      }),
    ).toMatchObject({ ready: false, reason: "DB_SAFETY_CONTRACT_MISSING" });
  });

  it("distinguishes an unavailable database from a missing contract", () => {
    expect(
      evaluateAiDeploymentReadiness({
        buildSha: "build-1",
        configReadiness: configReady,
        databaseSafetyContractReady: null,
      }),
    ).toMatchObject({ ready: false, reason: "DB_UNAVAILABLE" });
  });

  it("maps a failed bounded DB probe to fail-closed readiness", async () => {
    const onDatabaseError = vi.fn();
    await expect(
      resolveAiDeploymentReadiness({
        buildSha: "build-1",
        configReadiness: configReady,
        checkDatabaseSafetyContract: async () => {
          throw new Error("database unavailable");
        },
        onDatabaseError,
      }),
    ).resolves.toMatchObject({ ready: false, reason: "DB_UNAVAILABLE" });
    expect(onDatabaseError).toHaveBeenCalledOnce();
  });
});
