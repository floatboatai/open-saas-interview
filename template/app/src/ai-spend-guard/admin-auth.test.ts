import { describe, expect, it } from "vitest";
import { getAdminAuthorizationFailure } from "./admin-auth";

describe("getAdminAuthorizationFailure", () => {
  it("returns 401 for unauthenticated callers", () => {
    expect(getAdminAuthorizationFailure({ user: null })).toEqual({
      statusCode: 401,
      message: "Authentication required",
      code: "AI_ADMIN_AUTH_REQUIRED",
    });
  });

  it("returns 403 for authenticated non-administrators", () => {
    expect(
      getAdminAuthorizationFailure({ user: { id: "user", isAdmin: false } }),
    ).toEqual({
      statusCode: 403,
      message: "Administrator access required",
      code: "AI_ADMIN_FORBIDDEN",
    });
  });

  it("allows administrators", () => {
    expect(
      getAdminAuthorizationFailure({ user: { id: "admin", isAdmin: true } }),
    ).toBeNull();
  });
});
