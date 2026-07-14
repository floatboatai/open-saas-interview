import { describe, expect, it } from "vitest";
import { getAdminAccessError } from "./accessPolicy";

describe("blog CMS authorization", () => {
  it("returns 401 for anonymous callers", () => {
    expect(getAdminAccessError({ user: null })).toBe(401);
  });

  it("returns 403 for non-admin users", () => {
    expect(getAdminAccessError({ user: { isAdmin: false } })).toBe(403);
  });

  it("allows admins", () => {
    expect(getAdminAccessError({ user: { isAdmin: true } })).toBeNull();
  });
});
