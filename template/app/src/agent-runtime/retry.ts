import { AgentRuntimeError } from "./types";

export type RetryPolicy = {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
};

/** Computes bounded exponential backoff with full jitter. */
export function getRetryDelayMs(
  retryNumber: number,
  policy: RetryPolicy,
  random = Math.random,
): number {
  const ceiling = Math.min(
    policy.maxDelayMs,
    policy.baseDelayMs * 2 ** Math.max(0, retryNumber - 1),
  );
  return Math.floor(random() * ceiling);
}

/** Retries only errors explicitly categorized as transient. */
export async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  policy: RetryPolicy,
  sleep: (delayMs: number) => Promise<void> = defaultSleep,
): Promise<T> {
  let attempt = 1;
  while (true) {
    try {
      return await operation(attempt);
    } catch (error) {
      const canRetry =
        error instanceof AgentRuntimeError &&
        error.retryable &&
        attempt <= policy.maxRetries;
      if (!canRetry) throw error;
      await sleep(getRetryDelayMs(attempt, policy));
      attempt += 1;
    }
  }
}

/** Waits between provider retry attempts. */
async function defaultSleep(delayMs: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
}
