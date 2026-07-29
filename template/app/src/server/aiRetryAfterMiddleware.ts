import type { RequestHandler, Response } from "express";
import type { MiddlewareConfigFn } from "wasp/server";

export function retryAfterHeaderValue(
  statusCode: number,
  body: unknown,
): string | undefined {
  if (statusCode !== 409 && statusCode !== 429) {
    return undefined;
  }
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const data = Reflect.get(body, "data");
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  const value = Reflect.get(data, "retryAfterSeconds");
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  return String(Math.max(1, Math.ceil(value)));
}

const retryAfterMiddleware: RequestHandler = (_request, response, next) => {
  const originalJson = response.json.bind(response);
  response.json = ((body: unknown) => {
    const retryAfter = retryAfterHeaderValue(response.statusCode, body);
    if (retryAfter !== undefined) {
      response.setHeader("Retry-After", retryAfter);
    }
    return originalJson(body);
  }) as Response["json"];
  next();
};

export const configureAiRetryAfterMiddleware: MiddlewareConfigFn = (
  middlewareConfig,
) => {
  middlewareConfig.set("aiRetryAfter", retryAfterMiddleware);
  return middlewareConfig;
};
