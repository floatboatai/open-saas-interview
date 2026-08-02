import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiUsageError } from "./ai-usage/domain/aiCall";
import { generateGptResponse } from "./operations";

const mocks = vi.hoisted(() => ({
  generateSchedule: vi.fn(),
  telemetry: { record: vi.fn() },
}));

vi.mock("wasp/server", () => ({
  prisma: {},
  HttpError: class HttpError extends Error {
    constructor(
      public readonly statusCode: number,
      message?: string,
      public readonly data?: unknown,
    ) {
      super(message);
    }
  },
}));

vi.mock("./ai-usage/application/generateSchedule", () => ({
  generateSchedule: mocks.generateSchedule,
}));

vi.mock("./ai-usage/infrastructure/openAiScheduleProvider.server", () => ({
  openAiScheduleProvider: { prepare: vi.fn() },
}));

vi.mock("./ai-usage/infrastructure/prismaAiUsageStore", () => ({
  PrismaAiUsageStore: class PrismaAiUsageStore {},
}));

vi.mock("./ai-usage/infrastructure/structuredAiTelemetry", () => ({
  structuredAiTelemetry: mocks.telemetry,
}));

const requestId = "53ab6d4e-84c4-4596-852f-b15d29a46fc9";
const tasks = [
  { id: "task-1", description: "Prepare release notes", time: "1" },
];
const schedule = {
  tasks: [{ name: "Prepare release notes", priority: "high" as const }],
  taskItems: [
    {
      description: "Collect changes",
      time: 0.25,
      taskName: "Prepare release notes",
    },
    {
      description: "Draft notes",
      time: 0.5,
      taskName: "Prepare release notes",
    },
    {
      description: "Review notes",
      time: 0.25,
      taskName: "Prepare release notes",
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("generateGptResponse Wasp action", () => {
  it("passes an authenticated user's bounded task snapshot to the use case", async () => {
    const findMany = vi.fn(async () => tasks);
    mocks.generateSchedule.mockResolvedValue(schedule);

    await expect(
      generateGptResponse(
        { hours: 8, requestId },
        actionContext({ userId: "user-1", findMany }),
      ),
    ).resolves.toEqual(schedule);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { user: { id: "user-1" } },
        take: 26,
      }),
    );
    expect(mocks.generateSchedule).toHaveBeenCalledWith(
      { userId: "user-1", requestId, hours: 8, tasks },
      expect.objectContaining({ telemetry: mocks.telemetry }),
    );
  });

  it("preserves typed provider retry metadata at the HTTP boundary", async () => {
    mocks.generateSchedule.mockRejectedValue(
      new AiUsageError(
        503,
        "PROVIDER_RATE_LIMITED",
        "The AI provider is temporarily rate limited",
        7,
      ),
    );

    await expect(
      generateGptResponse(
        { hours: 8, requestId },
        actionContext({ userId: "user-1", findMany: vi.fn(async () => tasks) }),
      ),
    ).rejects.toMatchObject({
      statusCode: 503,
      data: { code: "PROVIDER_RATE_LIMITED", retryAfterSeconds: 7 },
    });
  });

  it("rejects unauthenticated calls before reading tasks", async () => {
    const findMany = vi.fn(async () => tasks);

    await expect(
      generateGptResponse({ hours: 8, requestId }, actionContext({ findMany })),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(findMany).not.toHaveBeenCalled();
    expect(mocks.generateSchedule).not.toHaveBeenCalled();
  });
});

function actionContext(input: {
  userId?: string;
  findMany: (args: unknown) => Promise<typeof tasks>;
}) {
  return {
    user: input.userId ? { id: input.userId } : undefined,
    entities: { Task: { findMany: input.findMany } },
  } as never;
}
