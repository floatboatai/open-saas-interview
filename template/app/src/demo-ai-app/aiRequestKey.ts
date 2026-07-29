export function createAiRequestKey(): string {
  return crypto.randomUUID();
}

type AiRequestKeyTask = {
  id: string;
  description: string;
  time: string;
  isDone: boolean;
};

export function aiRequestPayloadIdentity(
  hours: number,
  tasks: readonly AiRequestKeyTask[],
): string {
  return JSON.stringify({
    hours,
    tasks: [...tasks]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map(({ id, description, time, isDone }) => ({
        id,
        description,
        time,
        isDone,
      })),
  });
}

function errorField(error: unknown, field: string): unknown {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  return Reflect.get(error, field);
}

export function shouldReuseAiRequestKey(error: unknown): boolean {
  const statusCode = errorField(error, "statusCode");
  if (typeof statusCode !== "number") {
    return true;
  }
  const data = errorField(error, "data");
  return (
    typeof data === "object" &&
    data !== null &&
    Reflect.get(data, "terminal") === false
  );
}

export function errorRetryAfterSeconds(error: unknown): number | undefined {
  const data = errorField(error, "data");
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  const retryAfter = Reflect.get(data, "retryAfterSeconds");
  return typeof retryAfter === "number" && Number.isFinite(retryAfter)
    ? Math.max(1, Math.ceil(retryAfter))
    : undefined;
}
