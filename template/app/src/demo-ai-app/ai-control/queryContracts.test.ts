import { describe, expect, it } from "vitest";
import {
  decodeInvocationCursor,
  encodeInvocationCursor,
  invocationStatusAccessWhere,
  normalizeAdminTimeRange,
  QueryAuthorizationError,
  requireAdminUser,
  requireAuthenticatedUser,
} from "./queryContracts";

describe("AI invocation query contracts", () => {
  it("enforces authenticated and admin query roles", () => {
    expect(() => requireAuthenticatedUser(null)).toThrowError(
      expect.objectContaining({
        statusCode: 401,
        code: "UNAUTHORIZED",
      }) as QueryAuthorizationError,
    );
    const member = { id: "user-1", isAdmin: false };
    expect(requireAuthenticatedUser(member)).toBe(member);
    expect(() => requireAdminUser(member)).toThrowError(
      expect.objectContaining({
        statusCode: 403,
        code: "FORBIDDEN",
      }) as QueryAuthorizationError,
    );
    expect(requireAdminUser({ id: "admin-1", isAdmin: true })).toMatchObject({
      id: "admin-1",
    });
  });

  it("scopes status reads to the owner while allowing an admin to read any id", () => {
    const invocationId = "550e8400-e29b-41d4-a716-446655440000";
    expect(
      invocationStatusAccessWhere(
        { id: "member-1", isAdmin: false },
        invocationId,
      ),
    ).toEqual({ id: invocationId, userId: "member-1" });
    expect(
      invocationStatusAccessWhere(
        { id: "admin-1", isAdmin: true },
        invocationId,
      ),
    ).toEqual({ id: invocationId });
  });

  it("round-trips a cursor only for the same filter fingerprint", () => {
    const cursor = encodeInvocationCursor(
      {
        createdAt: new Date("2026-08-06T10:00:00.000Z"),
        id: "550e8400-e29b-41d4-a716-446655440000",
      },
      { ownerId: "user-1" },
    );

    expect(decodeInvocationCursor(cursor, { ownerId: "user-1" })).toEqual({
      createdAt: new Date("2026-08-06T10:00:00.000Z"),
      id: "550e8400-e29b-41d4-a716-446655440000",
    });
    expect(() => decodeInvocationCursor(cursor, { ownerId: "user-2" })).toThrow(
      "cursor filters do not match",
    );
  });

  it("rejects malformed cursors", () => {
    expect(() => decodeInvocationCursor("not-json", {})).toThrow();
  });

  it("defaults admin queries to seven days and rejects ranges over 31 days", () => {
    const now = new Date("2026-08-06T12:00:00.000Z");
    expect(normalizeAdminTimeRange({}, now)).toEqual({
      from: new Date("2026-07-30T12:00:00.000Z"),
      to: now,
    });
    expect(() =>
      normalizeAdminTimeRange(
        {
          from: "2026-06-01T00:00:00.000Z",
          to: "2026-08-01T00:00:00.000Z",
        },
        now,
      ),
    ).toThrow("time range must not exceed 31 days");
  });
});
