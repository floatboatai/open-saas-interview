import * as z from "zod";

const inputSchema = z.object({ userId: z.string().uuid() }).strict();

type ControlledDeletionResult =
  | { kind: "DELETED" }
  | { kind: "NOT_FOUND" }
  | { kind: "REJECTED_RUNNING"; runningInvocationCount: number };

type ControlledDeletionRepository = {
  deleteUserControlled(userId: string): Promise<ControlledDeletionResult>;
};

type ActionContext = {
  user?: { id: string; isAdmin: boolean } | null;
};

export function createControlledUserDeletionHandler(
  repository: ControlledDeletionRepository,
) {
  return async (rawArgs: unknown, context: ActionContext) => {
    if (!context.user) {
      throw controlledDeletionError(
        401,
        "CONTROLLED_USER_DELETE_UNAUTHENTICATED",
      );
    }
    if (!context.user.isAdmin) {
      throw controlledDeletionError(403, "CONTROLLED_USER_DELETE_FORBIDDEN");
    }

    const parsed = inputSchema.safeParse(rawArgs);
    if (!parsed.success) {
      throw controlledDeletionError(
        400,
        "CONTROLLED_USER_DELETE_INVALID_INPUT",
      );
    }
    if (parsed.data.userId === context.user.id) {
      throw controlledDeletionError(
        409,
        "CONTROLLED_USER_DELETE_SELF_FORBIDDEN",
      );
    }

    const result = await repository.deleteUserControlled(parsed.data.userId);
    if (result.kind === "NOT_FOUND") {
      throw controlledDeletionError(404, "CONTROLLED_USER_DELETE_NOT_FOUND");
    }
    if (result.kind === "REJECTED_RUNNING") {
      throw controlledDeletionError(409, "CONTROLLED_USER_DELETE_RUNNING", {
        runningInvocationCount: result.runningInvocationCount,
      });
    }
    return { userId: parsed.data.userId, deleted: true as const };
  };
}

export class ControlledUserDeletionError extends Error {
  readonly data: Record<string, unknown>;

  constructor(
    readonly statusCode: number,
    readonly code: string,
    details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = "ControlledUserDeletionError";
    this.data = { code, ...details };
  }
}

function controlledDeletionError(
  statusCode: number,
  code: string,
  details: Record<string, unknown> = {},
) {
  return new ControlledUserDeletionError(statusCode, code, details);
}
