import { randomUUID } from "node:crypto";
import type { GeneratedSchedule } from "../schedule";
import { canonicalJson } from "./canonical";
import {
  buildAiReadiness,
  buildConfigFingerprint,
  parseRequestHashSecret,
  type AiRuntimeConfig,
} from "./config";
import {
  buildExecutionSnapshotHash,
  buildIdempotencyPayloadHash,
  type ExecutionTask,
} from "./hashing";
import {
  decideExistingInvocation,
  type AiInvocationStatus,
} from "./idempotency";
import {
  AiInputLimitError,
  assertExecutionInputWithinLimits,
  codePointLength,
  generateGptResponseInputSchema,
} from "./limits";
import type { ProviderOutcome, ScheduleProvider } from "./provider";

export type AiInvocationErrorCode =
  | "PROVIDER_REJECTED"
  | "PROVIDER_OUTPUT_INVALID"
  | "PROVIDER_OUTCOME_UNKNOWN"
  | "LOCAL_DISPATCH_FAILED";

export type AiRequestErrorCode =
  | "INVALID_INPUT"
  | "AI_ATTEMPT_RATE_LIMITED"
  | "AI_INPUT_LIMIT_EXCEEDED"
  | "AI_CREDIT_REQUIRED"
  | "AI_REQUEST_IN_PROGRESS"
  | "IDEMPOTENCY_KEY_REUSED"
  | "AI_CONCURRENCY_LIMITED"
  | "AI_DISPATCH_RATE_LIMITED"
  | "AI_ADMISSION_BUSY"
  | "AI_OPERATION_DISABLED"
  | "AI_STORED_RESPONSE_INVALID"
  | AiInvocationErrorCode;

export class AiControlError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: AiRequestErrorCode,
    readonly data: {
      invocationId?: string;
      idempotencyKey?: string;
      status?: AiInvocationStatus;
      retryAfterMs?: number;
    } = {},
  ) {
    super(code);
    this.name = "AiControlError";
  }
}

export type AiInvocationRecord = {
  id: string;
  idempotencyKey: string;
  idempotencyPayloadHash: string;
  status: AiInvocationStatus;
  errorCode: AiInvocationErrorCode | null;
  responseId: string | null;
  result: GeneratedSchedule | null;
  leaseOwner: string;
  leaseVersion: number;
};

export type InvocationAdmissionCommand = {
  attemptId: string;
  userId: string;
  operation: "generateGptResponse";
  hours: number;
  idempotencyKey: string;
  idempotencyPayloadHash: string;
  idempotencyHashVersion: 1;
  requestHashKeyId: string;
  executionSnapshotHash: string;
  executionSnapshotHashVersion: 1;
  configFingerprint: string;
  leaseOwner: string;
  tasks: readonly ExecutionTask[];
  taskFieldCharacters: number;
  canonicalRequestUtf8Bytes: number;
  config: AiRuntimeConfig;
};

export type FinalizeCommand = {
  invocationId: string;
  leaseOwner: string;
  leaseVersion: number;
  responseId: string;
  outcome: ProviderOutcome;
};

export interface AiControlRepository {
  admitAttempt(input: {
    userId: string;
    operation: "generateGptResponse";
    hours: number;
    idempotencyKey: string;
    idempotencyPayloadHash: string;
    idempotencyHashVersion: 1;
    requestHashKeyId: string;
    maxAttemptsPerMinutePerUser: number;
  }): Promise<
    | { kind: "ACCEPTED"; attemptId: string }
    | {
        kind: "REJECTED";
        code: "AI_ATTEMPT_RATE_LIMITED" | "AI_ADMISSION_BUSY";
        retryAfterMs: number;
      }
  >;

  findInvocationByKey(input: {
    userId: string;
    operation: "generateGptResponse";
    idempotencyKey: string;
    attemptId?: string;
    idempotencyPayloadHash?: string;
  }): Promise<AiInvocationRecord | null>;

  readExecutionSnapshot(input: {
    userId: string;
    config: AiRuntimeConfig;
  }): Promise<ExecutionTask[]>;

  admitInvocation(command: InvocationAdmissionCommand): Promise<
    | { kind: "ACCEPTED"; invocation: AiInvocationRecord }
    | { kind: "EXISTING"; invocation: AiInvocationRecord }
    | {
        kind: "REJECTED";
        code:
          | "AI_CREDIT_REQUIRED"
          | "AI_CONCURRENCY_LIMITED"
          | "AI_DISPATCH_RATE_LIMITED"
          | "AI_ADMISSION_BUSY"
          | "AI_OPERATION_DISABLED";
        retryAfterMs: number | null;
      }
  >;

  finalize(command: FinalizeCommand): Promise<AiInvocationRecord>;

  completeAttemptRejection?(input: {
    attemptId: string;
    code: AiRequestErrorCode;
    httpStatus: number;
  }): Promise<void>;
}

export type GenerateGptResponseSuccess = {
  invocationId: string;
  idempotencyKey: string;
  status: "SUCCEEDED";
  replayed: boolean;
  responseId: string;
  result: GeneratedSchedule;
};

export class AiGenerationService {
  constructor(
    private readonly repository: AiControlRepository,
    private readonly provider: ScheduleProvider,
    private readonly config: AiRuntimeConfig,
  ) {}

  async generate(
    userId: string,
    rawInput: unknown,
  ): Promise<GenerateGptResponseSuccess> {
    const parsed = generateGptResponseInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AiControlError(400, "INVALID_INPUT");
    }
    const input = parsed.data;
    const readiness = buildAiReadiness(this.config);
    if (!readiness.ready || !this.config.operationsEnabled) {
      throw new AiControlError(503, "AI_OPERATION_DISABLED");
    }
    const secret = parseRequestHashSecret(this.config.requestHashSecretBase64);
    const payloadHash = buildIdempotencyPayloadHash({
      operation: "generateGptResponse",
      hours: input.hours,
      secret,
    });

    const attempt = await this.repository.admitAttempt({
      userId,
      operation: "generateGptResponse",
      hours: input.hours,
      idempotencyKey: input.idempotencyKey,
      idempotencyPayloadHash: payloadHash,
      idempotencyHashVersion: 1,
      requestHashKeyId: this.config.requestHashKeyId,
      maxAttemptsPerMinutePerUser: this.config.maxAttemptsPerMinutePerUser,
    });
    if (attempt.kind === "REJECTED") {
      throw new AiControlError(
        attempt.code === "AI_ATTEMPT_RATE_LIMITED" ? 429 : 503,
        attempt.code,
        { retryAfterMs: attempt.retryAfterMs },
      );
    }

    const existing = await this.repository.findInvocationByKey({
      userId,
      operation: "generateGptResponse",
      idempotencyKey: input.idempotencyKey,
      attemptId: attempt.attemptId,
      idempotencyPayloadHash: payloadHash,
    });
    if (existing) {
      return this.handleExisting(existing, payloadHash);
    }

    let tasks: ExecutionTask[];
    try {
      tasks = await this.repository.readExecutionSnapshot({
        userId,
        config: this.config,
      });
      assertExecutionInputWithinLimits({
        hours: input.hours,
        tasks,
        config: this.config,
      });
    } catch (error) {
      if (error instanceof AiInputLimitError) {
        await this.completeAttemptRejection(
          attempt.attemptId,
          "AI_INPUT_LIMIT_EXCEEDED",
          422,
        );
        throw new AiControlError(422, "AI_INPUT_LIMIT_EXCEEDED");
      }
      throw error;
    }

    const executionSnapshotHash = buildExecutionSnapshotHash({
      hours: input.hours,
      tasks,
      config: this.config,
      secret,
    });
    const configFingerprint = buildConfigFingerprint(this.config);
    const leaseOwner = randomUUID();
    const admission = await this.repository.admitInvocation({
      attemptId: attempt.attemptId,
      userId,
      operation: "generateGptResponse",
      hours: input.hours,
      idempotencyKey: input.idempotencyKey,
      idempotencyPayloadHash: payloadHash,
      idempotencyHashVersion: 1,
      requestHashKeyId: this.config.requestHashKeyId,
      executionSnapshotHash,
      executionSnapshotHashVersion: 1,
      configFingerprint,
      leaseOwner,
      tasks,
      taskFieldCharacters: tasks.reduce(
        (total, task) =>
          total +
          codePointLength(task.description) +
          codePointLength(task.time),
        0,
      ),
      canonicalRequestUtf8Bytes: Buffer.byteLength(
        canonicalJson({
          operation: "generateGptResponse",
          hours: input.hours,
          tasks,
        }),
        "utf8",
      ),
      config: this.config,
    });

    if (admission.kind === "EXISTING") {
      return this.handleExisting(admission.invocation, payloadHash);
    }
    if (admission.kind === "REJECTED") {
      const status = statusForCode(admission.code);
      throw new AiControlError(status, admission.code, {
        ...(admission.retryAfterMs !== null
          ? { retryAfterMs: admission.retryAfterMs }
          : {}),
      });
    }

    const providerOutcome = await this.provider.generate({
      hours: input.hours,
      tasks,
    });
    const responseId = randomUUID();
    const terminal = await this.repository.finalize({
      invocationId: admission.invocation.id,
      leaseOwner: admission.invocation.leaseOwner,
      leaseVersion: admission.invocation.leaseVersion,
      responseId,
      outcome: providerOutcome,
    });

    return this.handleTerminal(terminal, false);
  }

  private handleExisting(
    invocation: AiInvocationRecord,
    payloadHash: string,
  ): GenerateGptResponseSuccess {
    const decision = decideExistingInvocation({
      existingStatus: invocation.status,
      storedPayloadHash: invocation.idempotencyPayloadHash,
      incomingPayloadHash: payloadHash,
    });
    if (decision.kind === "CONFLICT") {
      throw new AiControlError(
        409,
        decision.code,
        invocationErrorData(invocation),
      );
    }
    if (decision.kind === "IN_PROGRESS") {
      throw new AiControlError(409, "AI_REQUEST_IN_PROGRESS", {
        ...invocationErrorData(invocation),
        retryAfterMs: 3_000,
      });
    }
    return this.handleTerminal(invocation, true);
  }

  private handleTerminal(
    invocation: AiInvocationRecord,
    replayed: boolean,
  ): GenerateGptResponseSuccess {
    if (invocation.status === "SUCCEEDED") {
      if (!invocation.responseId || !invocation.result) {
        throw new AiControlError(
          500,
          "AI_STORED_RESPONSE_INVALID",
          invocationErrorData(invocation),
        );
      }
      return {
        invocationId: invocation.id,
        idempotencyKey: invocation.idempotencyKey,
        status: "SUCCEEDED",
        replayed,
        responseId: invocation.responseId,
        result: invocation.result,
      };
    }
    if (invocation.status === "RUNNING") {
      throw new AiControlError(409, "AI_REQUEST_IN_PROGRESS", {
        ...invocationErrorData(invocation),
        retryAfterMs: 3_000,
      });
    }
    const errorCode = invocation.errorCode;
    if (!errorCode) {
      throw new AiControlError(
        500,
        "AI_STORED_RESPONSE_INVALID",
        invocationErrorData(invocation),
      );
    }
    throw new AiControlError(
      statusForCode(errorCode),
      errorCode,
      invocationErrorData(invocation),
    );
  }

  private async completeAttemptRejection(
    attemptId: string,
    code: AiRequestErrorCode,
    httpStatus: number,
  ): Promise<void> {
    await this.repository.completeAttemptRejection?.({
      attemptId,
      code,
      httpStatus,
    });
  }
}

function invocationErrorData(invocation: AiInvocationRecord) {
  return {
    invocationId: invocation.id,
    idempotencyKey: invocation.idempotencyKey,
    status: invocation.status,
  };
}

function statusForCode(code: AiRequestErrorCode): number {
  switch (code) {
    case "INVALID_INPUT":
      return 400;
    case "AI_CREDIT_REQUIRED":
      return 402;
    case "AI_REQUEST_IN_PROGRESS":
    case "IDEMPOTENCY_KEY_REUSED":
      return 409;
    case "AI_INPUT_LIMIT_EXCEEDED":
      return 422;
    case "AI_ATTEMPT_RATE_LIMITED":
    case "AI_CONCURRENCY_LIMITED":
    case "AI_DISPATCH_RATE_LIMITED":
      return 429;
    case "LOCAL_DISPATCH_FAILED":
    case "AI_STORED_RESPONSE_INVALID":
      return 500;
    case "PROVIDER_REJECTED":
    case "PROVIDER_OUTPUT_INVALID":
      return 502;
    case "AI_ADMISSION_BUSY":
    case "AI_OPERATION_DISABLED":
    case "PROVIDER_OUTCOME_UNKNOWN":
      return 503;
  }
}
