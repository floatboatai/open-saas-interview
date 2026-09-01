import { describe, expect, it } from "vitest";
import { canAccessCms, canDeletePosts, canReviewPosts } from "./access";

const viewer = { id: "viewer", isAdmin: false, blogRole: "VIEWER" as const };
const author = { id: "author", isAdmin: false, blogRole: "AUTHOR" as const };
const editor = { id: "editor", isAdmin: false, blogRole: "EDITOR" as const };
const admin = { id: "admin", isAdmin: true, blogRole: "VIEWER" as const };

describe("CMS permissions", () => {
  it("keeps viewers out while allowing authors into the CMS", () => {
    expect(canAccessCms(viewer)).toBe(false);
    expect(canAccessCms(author)).toBe(true);
  });

  it("reserves review and publish access for editors and admins", () => {
    expect(canReviewPosts(author)).toBe(false);
    expect(canReviewPosts(editor)).toBe(true);
    expect(canReviewPosts(admin)).toBe(true);
  });

  it("reserves destructive post deletion for admins", () => {
    expect(canDeletePosts(editor)).toBe(false);
    expect(canDeletePosts(admin)).toBe(true);
  });
});
