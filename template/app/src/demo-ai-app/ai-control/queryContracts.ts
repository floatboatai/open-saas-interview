import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical";

const DAY_MS = 86_400_000;
const MAX_RANGE_MS = 31 * DAY_MS;

export type InvocationCursor = { createdAt: Date; id: string };

export class QueryAuthorizationError extends Error {
  constructor(
    readonly statusCode: 401 | 403,
    readonly code: "UNAUTHORIZED" | "FORBIDDEN",
  ) {
    super(code);
    this.name = "QueryAuthorizationError";
  }
}

export function requireAuthenticatedUser<
  T extends { id: string; isAdmin: boolean },
>(user: T | null | undefined): T {
  if (!user) throw new QueryAuthorizationError(401, "UNAUTHORIZED");
  return user;
}

export function requireAdminUser<T extends { id: string; isAdmin: boolean }>(
  user: T | null | undefined,
): T {
  const authenticated = requireAuthenticatedUser(user);
  if (!authenticated.isAdmin) {
    throw new QueryAuthorizationError(403, "FORBIDDEN");
  }
  return authenticated;
}

export function invocationStatusAccessWhere(
  user: { id: string; isAdmin: boolean },
  invocationId: string,
): { id: string; userId?: string } {
  return user.isAdmin
    ? { id: invocationId }
    : { id: invocationId, userId: user.id };
}

export function encodeInvocationCursor(
  item: InvocationCursor,
  filters: unknown,
): string {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      createdAt: item.createdAt.toISOString(),
      id: item.id,
      filterFingerprint: filterFingerprint(filters),
    }),
    "utf8",
  ).toString("base64url");
}

export function decodeInvocationCursor(
  encoded: string,
  filters: unknown,
): InvocationCursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    throw new Error("invalid invocation cursor");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("invalid invocation cursor");
  }
  const value = parsed as Record<string, unknown>;
  const createdAt =
    typeof value.createdAt === "string" ? new Date(value.createdAt) : null;
  if (
    value.v !== 1 ||
    !createdAt ||
    !Number.isFinite(createdAt.getTime()) ||
    typeof value.id !== "string" ||
    typeof value.filterFingerprint !== "string"
  ) {
    throw new Error("invalid invocation cursor");
  }
  if (value.filterFingerprint !== filterFingerprint(filters)) {
    throw new Error("cursor filters do not match");
  }
  return { createdAt, id: value.id };
}

export function normalizeAdminTimeRange(
  input: { from?: string; to?: string },
  now = new Date(),
): { from: Date; to: Date } {
  let from = input.from ? parseDate(input.from) : null;
  let to = input.to ? parseDate(input.to) : null;
  if (!from && !to) {
    to = now;
    from = new Date(now.getTime() - 7 * DAY_MS);
  } else if (from && !to) {
    to = new Date(from.getTime() + MAX_RANGE_MS);
  } else if (!from && to) {
    from = new Date(to.getTime() - MAX_RANGE_MS);
  }
  if (!from || !to || from >= to) {
    throw new Error("time range must be ordered");
  }
  if (to.getTime() - from.getTime() > MAX_RANGE_MS) {
    throw new Error("time range must not exceed 31 days");
  }
  return { from, to };
}

function filterFingerprint(filters: unknown): string {
  return createHash("sha256").update(canonicalJson(filters)).digest("hex");
}

function parseDate(value: string): Date {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("invalid date");
  return date;
}
