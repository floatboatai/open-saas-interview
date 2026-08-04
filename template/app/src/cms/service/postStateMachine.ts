import { HttpError } from "wasp/server";

export type CmsPostStatus =
  | "draft"
  | "pending_review"
  | "published"
  | "archived"
  | "deleted";

export type CmsPostTransitionAction =
  | "submit_review"
  | "review_pass"
  | "review_reject"
  | "archive"
  | "move_recycle"
  | "revert_to_draft"
  | "revert_to_archived"
  | "permanent_delete";

function illegalTransitionError(
  action: CmsPostTransitionAction | "edit",
  currentStatus: CmsPostStatus,
): HttpError {
  return new HttpError(400, `Cannot perform "${action}" on a post in "${currentStatus}" status.`);
}

const TRANSITIONS: Record<
  CmsPostTransitionAction,
  { from: CmsPostStatus[]; to: CmsPostStatus }
> = {
  submit_review: { from: ["draft"], to: "pending_review" },
  review_pass: { from: ["pending_review"], to: "published" },
  review_reject: { from: ["pending_review"], to: "draft" },
  archive: { from: ["published", "pending_review"], to: "archived" },
  move_recycle: { from: ["archived"], to: "deleted" },
  revert_to_draft: { from: ["deleted"], to: "draft" },
  revert_to_archived: { from: ["deleted"], to: "archived" },
  // Not a status mutation (the row is deleted outright) but validated the
  // same way as every other transition, so it lives in the same table.
  permanent_delete: { from: ["deleted"], to: "deleted" },
};

/** Throws HttpError(400) — every CMS action calls this directly, so an
 * illegal transition surfaces as a proper 400 response, not an opaque 500. */
export function assertTransition(
  action: CmsPostTransitionAction,
  currentStatus: CmsPostStatus,
): CmsPostStatus {
  const rule = TRANSITIONS[action];
  if (!rule.from.includes(currentStatus)) {
    throw illegalTransitionError(action, currentStatus);
  }
  return rule.to;
}

/** Only draft/published posts can be edited; published edits force a re-review. */
export function canEditPost(status: CmsPostStatus): boolean {
  return status === "draft" || status === "published";
}

export function assertEditable(status: CmsPostStatus): void {
  if (!canEditPost(status)) {
    throw illegalTransitionError("edit", status);
  }
}

/** A saved edit always (re)starts the review cycle from draft. */
export function statusAfterEdit(): CmsPostStatus {
  return "draft";
}
