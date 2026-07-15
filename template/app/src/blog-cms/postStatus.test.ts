import { describe, expect, it } from "vitest";
import { isPostStatus, isValidStatusTransition, PostStatus } from "./postStatus";

describe("isValidStatusTransition", () => {
  it("allows publishing or archiving a draft", () => {
    expect(isValidStatusTransition(PostStatus.DRAFT, PostStatus.PUBLISHED)).toBe(
      true,
    );
    expect(isValidStatusTransition(PostStatus.DRAFT, PostStatus.ARCHIVED)).toBe(
      true,
    );
  });

  it("allows unpublishing or archiving a published post", () => {
    expect(
      isValidStatusTransition(PostStatus.PUBLISHED, PostStatus.DRAFT),
    ).toBe(true);
    expect(
      isValidStatusTransition(PostStatus.PUBLISHED, PostStatus.ARCHIVED),
    ).toBe(true);
  });

  it("only allows restoring an archived post to draft (not straight to published)", () => {
    expect(isValidStatusTransition(PostStatus.ARCHIVED, PostStatus.DRAFT)).toBe(
      true,
    );
    expect(
      isValidStatusTransition(PostStatus.ARCHIVED, PostStatus.PUBLISHED),
    ).toBe(false);
  });

  it("treats re-applying the same status as a valid no-op", () => {
    expect(
      isValidStatusTransition(PostStatus.PUBLISHED, PostStatus.PUBLISHED),
    ).toBe(true);
  });
});

describe("isPostStatus", () => {
  it("recognizes known statuses", () => {
    expect(isPostStatus("DRAFT")).toBe(true);
    expect(isPostStatus("PUBLISHED")).toBe(true);
    expect(isPostStatus("ARCHIVED")).toBe(true);
  });

  it("rejects unknown strings", () => {
    expect(isPostStatus("NOPE")).toBe(false);
    expect(isPostStatus("draft")).toBe(false);
  });
});
