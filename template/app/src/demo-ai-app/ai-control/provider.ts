import * as z from "zod";
import { GeneratedSchedule, generatedScheduleSchema } from "../schedule";
import type { AiRuntimeConfig } from "./config";
import type { ExecutionTask } from "./hashing";

export type FrozenExecutionSnapshot = {
  hours: number;
  tasks: readonly ExecutionTask[];
};

type ProviderEvidence = {
  providerRequestId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
};

export type ProviderOutcome =
  | ({ kind: "SUCCESS"; schedule: GeneratedSchedule } & ProviderEvidence)
  | ({
      kind: "FAILURE";
      errorCode:
        | "PROVIDER_REJECTED"
        | "PROVIDER_OUTPUT_INVALID"
        | "PROVIDER_OUTCOME_UNKNOWN"
        | "LOCAL_DISPATCH_FAILED";
    } & ProviderEvidence);

export interface ScheduleProvider {
  generate(snapshot: FrozenExecutionSnapshot): Promise<ProviderOutcome>;
}

export type OpenAiChatTransportRequest = {
  model: string;
  messages: Array<{ role: "system" | "user"; content: string }>;
  tools: unknown[];
  tool_choice: unknown;
  temperature: number;
  max_completion_tokens: number;
};

type OpenAiCompletion = {
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      tool_calls?: Array<{
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  } | null;
};

export interface OpenAiChatTransport {
  create(request: OpenAiChatTransportRequest): Promise<{
    completion: OpenAiCompletion;
    requestId: string | null;
  }>;
}

export class ProviderTransportError extends Error {
  constructor(
    readonly certainty: "REJECTED" | "OUTCOME_UNKNOWN" | "LOCAL",
    message: string,
    readonly evidence: Partial<ProviderEvidence> = {},
  ) {
    super(message);
    this.name = "ProviderTransportError";
  }
}

const SYSTEM_PROMPT =
  "You are an expert daily planner. Return a detailed plan that breaks every main task into at least three actionable subtasks.";

export class OpenAiScheduleProvider implements ScheduleProvider {
  constructor(
    private readonly transport: OpenAiChatTransport,
    private readonly config: AiRuntimeConfig,
  ) {}

  async generate(snapshot: FrozenExecutionSnapshot): Promise<ProviderOutcome> {
    try {
      const { completion, requestId } = await this.transport.create(
        this.buildRequest(snapshot),
      );
      const evidence = evidenceFromCompletion(completion, requestId);

      if (completion.choices?.[0]?.finish_reason === "length") {
        return failure("PROVIDER_OUTPUT_INVALID", evidence);
      }

      const rawArguments = completion.choices?.[0]?.message?.tool_calls?.find(
        (call) =>
          call.type === "function" &&
          call.function?.name === "parseTodaysSchedule",
      )?.function?.arguments;
      if (!rawArguments) {
        return failure("PROVIDER_OUTPUT_INVALID", evidence);
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawArguments);
      } catch {
        return failure("PROVIDER_OUTPUT_INVALID", evidence);
      }
      const parsedSchedule = generatedScheduleSchema.safeParse(parsedJson);
      if (!parsedSchedule.success) {
        return failure("PROVIDER_OUTPUT_INVALID", evidence);
      }

      return {
        kind: "SUCCESS",
        schedule: parsedSchedule.data,
        ...evidence,
      };
    } catch (error) {
      if (error instanceof ProviderTransportError) {
        return failure(
          mapTransportCertainty(error.certainty),
          normalizeEvidence(error.evidence),
        );
      }
      return failure("LOCAL_DISPATCH_FAILED", emptyEvidence());
    }
  }

  private buildRequest(
    snapshot: FrozenExecutionSnapshot,
  ): OpenAiChatTransportRequest {
    const parsedTasks = snapshot.tasks.map(({ description, time }) => ({
      description,
      time,
    }));
    return {
      model: this.config.model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: `I will work ${
            snapshot.hours
          } hours today. Here are the tasks I have to complete: ${JSON.stringify(
            parsedTasks,
          )}. Break them into actionable subtasks with time and priority status.`,
        },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "parseTodaysSchedule",
            description: "Parses today's tasks and returns a schedule",
            parameters: z.toJSONSchema(generatedScheduleSchema),
          },
        },
      ],
      tool_choice: {
        type: "function",
        function: { name: "parseTodaysSchedule" },
      },
      temperature: this.config.temperature,
      max_completion_tokens: this.config.maxCompletionTokens,
    };
  }
}

export class ControllableScheduleProvider implements ScheduleProvider {
  dispatchCount = 0;
  private barrier: Promise<void> | null = null;
  private releaseBarrier: (() => void) | null = null;

  constructor(private outcome: ProviderOutcome) {}

  setOutcome(outcome: ProviderOutcome): void {
    this.outcome = outcome;
  }

  hold(): void {
    if (this.barrier) return;
    this.barrier = new Promise<void>((resolve) => {
      this.releaseBarrier = resolve;
    });
  }

  release(): void {
    this.releaseBarrier?.();
    this.barrier = null;
    this.releaseBarrier = null;
  }

  async generate(snapshot: FrozenExecutionSnapshot): Promise<ProviderOutcome> {
    void snapshot;
    this.dispatchCount += 1;
    await this.barrier;
    return this.outcome;
  }
}

function evidenceFromCompletion(
  completion: OpenAiCompletion,
  requestId: string | null,
): ProviderEvidence {
  return {
    providerRequestId: requestId,
    inputTokens: completion.usage?.prompt_tokens ?? null,
    outputTokens: completion.usage?.completion_tokens ?? null,
    totalTokens: completion.usage?.total_tokens ?? null,
  };
}

function emptyEvidence(): ProviderEvidence {
  return {
    providerRequestId: null,
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
  };
}

function normalizeEvidence(
  evidence: Partial<ProviderEvidence>,
): ProviderEvidence {
  return {
    providerRequestId: evidence.providerRequestId ?? null,
    inputTokens: evidence.inputTokens ?? null,
    outputTokens: evidence.outputTokens ?? null,
    totalTokens: evidence.totalTokens ?? null,
  };
}

function mapTransportCertainty(
  certainty: ProviderTransportError["certainty"],
): Extract<ProviderOutcome, { kind: "FAILURE" }>["errorCode"] {
  switch (certainty) {
    case "REJECTED":
      return "PROVIDER_REJECTED";
    case "OUTCOME_UNKNOWN":
      return "PROVIDER_OUTCOME_UNKNOWN";
    case "LOCAL":
      return "LOCAL_DISPATCH_FAILED";
  }
}

function failure(
  errorCode: Extract<ProviderOutcome, { kind: "FAILURE" }>["errorCode"],
  evidence: ProviderEvidence,
): ProviderOutcome {
  return { kind: "FAILURE", errorCode, ...evidence };
}
