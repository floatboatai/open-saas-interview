import { HttpError } from "wasp/server";
import { isAiGuardError } from "./errors";
import { fingerprintRequest } from "./fingerprint";
import {
  runGuardedAiCall,
  type AiExecutionResult,
  type GuardedAiCallOutcome,
} from "./guard";
import { resolveUsagePolicy } from "./policy";
import { prismaAiUsageStore } from "./prismaStore";

/**
 * Names of the AI operations under guard.
 *
 * Centralised so that the audit log, the admin dashboard and the operations
 * themselves cannot drift apart on spelling.
 */
export const AiOperationName = {
  GenerateGptResponse: "generateGptResponse",
} as const;

export type AiOperationName =
  (typeof AiOperationName)[keyof typeof AiOperationName];

/** The subset of the Wasp auth user the guard needs. */
export interface GuardedUser {
  id: string;
  subscriptionStatus: string | null;
}

/**
 * Runs an AI operation behind the usage guard and translates refusals into the
 * `HttpError`s Wasp sends to the client.
 *
 * This is the only seam an AI feature needs to touch: pass what you are about to
 * do and how to do it, and quota, rate limiting, deduplication, cost accounting
 * and audit logging all come along.
 */
export async function runAiOperation<TArgs, TResult>(params: {
  user: GuardedUser;
  operation: AiOperationName;
  /**
   * The validated operation arguments. Hashed to detect duplicate submissions,
   * so pass the arguments that determine the *result* and nothing else — a
   * timestamp or a fresh nonce in here would defeat deduplication.
   */
  args: TArgs;
  idempotencyKey: string;
  execute: () => Promise<AiExecutionResult<TResult>>;
  /** Parses a cached result. Pass a schema parser to fail loudly on drift. */
  decodeResult: (json: string) => TResult;
}): Promise<GuardedAiCallOutcome<TResult>> {
  try {
    return await runGuardedAiCall<TResult>(
      {
        userId: params.user.id,
        operation: params.operation,
        idempotencyKey: params.idempotencyKey,
        requestFingerprint: fingerprintRequest(params.operation, params.args),
        policy: resolveUsagePolicy(params.user),
        now: new Date(),
      },
      {
        store: prismaAiUsageStore,
        execute: params.execute,
        decodeResult: params.decodeResult,
      },
    );
  } catch (error) {
    rethrowAsHttpError(error);
  }
}

/**
 * Converts a guard refusal into an `HttpError`, leaving every other error alone.
 *
 * The rejection reason and retry delay travel in the error's `data`, so the
 * client can tell "you are out of credits" from "you are going too fast" and
 * show a real countdown rather than a generic failure.
 */
function rethrowAsHttpError(error: unknown): never {
  if (!isAiGuardError(error)) {
    throw error;
  }
  throw new HttpError(error.httpStatusCode, error.message, {
    rejectionReason: error.rejection,
    retryAfterInSeconds: error.retryAfterInSeconds,
  });
}
