export class AiUsageRedisError extends Error {
  constructor(cause: unknown) {
    super(
      "AI usage protection is temporarily unavailable. Please try again later.",
      {
        cause,
      },
    );
    this.name = "AiUsageRedisError";
  }
}

export async function guardRedis<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof AiUsageRedisError) throw error;
    throw new AiUsageRedisError(error);
  }
}
