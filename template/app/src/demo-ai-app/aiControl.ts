import { HttpError, prisma } from "wasp/server";

export interface ControlledAiActionOptions<T> {
  userId: string;
  requestId: string;
  actionType: "PROMPT_OPTIMIZE" | "SCHEDULE_GENERATE" | "HTML_ANIMATION" | "VIDEO_CONVERT";
  inputSummary: string;
  cost: number;
  actionFn: () => Promise<T>;
}

/**
 * Higher-order controller for AI & resource-heavy operations.
 * Enforces idempotency via requestId, atomic credit deduction via transactions,
 * and usage logging with automatic refund on failure.
 */
export async function executeControlledAiAction<T>({
  userId,
  requestId,
  actionType,
  inputSummary,
  cost,
  actionFn,
}: ControlledAiActionOptions<T>): Promise<T> {
  // 1. Idempotency Check: Check if this requestId was already processed
  const existingLog = await prisma.aiUsageLog.findUnique({
    where: { requestId },
  });

  if (existingLog) {
    if (existingLog.status === "SUCCESS" && existingLog.resultJson) {
      console.log(`[aiControl] Idempotent hit for requestId ${requestId}. Returning cached result.`);
      return JSON.parse(existingLog.resultJson) as T;
    }
    if (existingLog.status === "PENDING") {
      throw new HttpError(
        409,
        "A request with this requestId is currently being processed. Please wait.",
      );
    }
  }

  // 2. Atomic Credit Check & Deduction + Log Creation in a Database Transaction
  const logId = await prisma.$transaction(async (tx) => {
    // Get or initialize credit account for user
    let account = await tx.creditAccount.findUnique({
      where: { userId },
    });

    if (!account) {
      account = await tx.creditAccount.create({
        data: { userId, balance: 100 },
      });
    }

    if (account.balance < cost) {
      throw new HttpError(
        402,
        `Insufficient AI credits. Required: ${cost}, Current Balance: ${account.balance}`,
      );
    }

    // Deduct credits atomically
    await tx.creditAccount.update({
      where: { userId },
      data: {
        balance: { decrement: cost },
      },
    });

    // Create PENDING log
    const log = await tx.aiUsageLog.create({
      data: {
        userId,
        requestId,
        actionType,
        inputSummary,
        cost,
        status: "PENDING",
      },
    });

    return log.id;
  });

  const startTime = Date.now();

  try {
    // 3. Execute actual AI/heavy logic
    const result = await actionFn();
    const duration = Date.now() - startTime;

    // 4. Update Log to SUCCESS
    await prisma.aiUsageLog.update({
      where: { id: logId },
      data: {
        status: "SUCCESS",
        duration,
        resultJson: JSON.stringify(result ?? null),
      },
    });

    return result;
  } catch (err) {
    const duration = Date.now() - startTime;
    const errorReason = err instanceof Error ? err.message : "AI Action failed";

    // 5. Failure Cleanup: Refund credits and mark log FAILED
    await prisma.$transaction([
      prisma.creditAccount.update({
        where: { userId },
        data: {
          balance: { increment: cost },
        },
      }),
      prisma.aiUsageLog.update({
        where: { id: logId },
        data: {
          status: "FAILED",
          duration,
          errorReason,
        },
      }),
    ]);

    throw err;
  }
}

/**
 * Query helper to fetch current credit balance for a user.
 */
export async function getUserCreditBalance(userId: string): Promise<number> {
  const account = await prisma.creditAccount.findUnique({
    where: { userId },
  });

  if (!account) {
    const newAccount = await prisma.creditAccount.create({
      data: { userId, balance: 100 },
    });
    return newAccount.balance;
  }

  return account.balance;
}
