import { HttpError } from "wasp/server";
import { describe, expect, it } from "vitest";
import {
  assertEditable,
  assertTransition,
  canEditPost,
  statusAfterEdit,
} from "./postStateMachine";

describe("assertTransition — legal paths", () => {
  it("draft -> pending_review via submit_review", () => {
    expect(assertTransition("submit_review", "draft")).toBe("pending_review");
  });

  it("pending_review -> published via review_pass", () => {
    expect(assertTransition("review_pass", "pending_review")).toBe("published");
  });

  it("pending_review -> draft via review_reject", () => {
    expect(assertTransition("review_reject", "pending_review")).toBe("draft");
  });

  it("published -> archived via archive", () => {
    expect(assertTransition("archive", "published")).toBe("archived");
  });

  it("pending_review -> archived via archive", () => {
    expect(assertTransition("archive", "pending_review")).toBe("archived");
  });

  it("archived -> deleted via move_recycle", () => {
    expect(assertTransition("move_recycle", "archived")).toBe("deleted");
  });

  it("deleted -> draft via revert_to_draft", () => {
    expect(assertTransition("revert_to_draft", "deleted")).toBe("draft");
  });

  it("deleted -> archived via revert_to_archived", () => {
    expect(assertTransition("revert_to_archived", "deleted")).toBe("archived");
  });

  it("deleted permanent_delete is allowed", () => {
    expect(assertTransition("permanent_delete", "deleted")).toBe("deleted");
  });
});

describe("assertTransition — illegal paths (full boundary coverage)", () => {
  it.each([
    ["submit_review", "pending_review"],
    ["submit_review", "published"],
    ["submit_review", "archived"],
    ["submit_review", "deleted"],
    ["review_pass", "draft"],
    ["review_reject", "draft"],
    ["archive", "draft"],
    ["archive", "archived"],
    ["archive", "deleted"],
    ["move_recycle", "draft"],
    ["move_recycle", "published"],
    ["move_recycle", "pending_review"],
    ["permanent_delete", "draft"],
    ["permanent_delete", "archived"],
  ] as const)("%s from %s throws HttpError(400)", (action, from) => {
    expect(() => assertTransition(action, from)).toThrow(HttpError);
    try {
      assertTransition(action, from);
    } catch (err) {
      expect((err as HttpError).statusCode).toBe(400);
    }
  });
});

describe("edit rules", () => {
  it("draft and published are editable", () => {
    expect(canEditPost("draft")).toBe(true);
    expect(canEditPost("published")).toBe(true);
  });

  it("pending_review, archived, deleted are not directly editable", () => {
    expect(canEditPost("pending_review")).toBe(false);
    expect(canEditPost("archived")).toBe(false);
    expect(canEditPost("deleted")).toBe(false);
  });

  it("assertEditable throws for non-editable statuses", () => {
    expect(() => assertEditable("archived")).toThrow(HttpError);
  });

  it("any successful edit lands back in draft", () => {
    expect(statusAfterEdit()).toBe("draft");
  });
});
