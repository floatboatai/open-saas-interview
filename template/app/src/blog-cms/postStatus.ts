import { PostStatus } from "@prisma/client";

// Re-export so client code can import the status enum without depending on Prisma directly.
export { PostStatus };

/**
 * Allowed post lifecycle transitions.
 *
 * We model publishing as an explicit state machine rather than a free-form
 * boolean so that:
 *  - illegal jumps are rejected in one place (easy to reason about & test), and
 *  - side effects (e.g. stamping `publishedAt`) are tied to a specific edge.
 */
const ALLOWED_TRANSITIONS: Record<PostStatus, PostStatus[]> = {
  [PostStatus.DRAFT]: [PostStatus.PUBLISHED, PostStatus.ARCHIVED],
  [PostStatus.PUBLISHED]: [PostStatus.DRAFT, PostStatus.ARCHIVED],
  // An archived post must be restored to DRAFT (and re-reviewed) before it can
  // go live again — we deliberately forbid ARCHIVED -> PUBLISHED directly.
  [PostStatus.ARCHIVED]: [PostStatus.DRAFT],
};

export function isValidStatusTransition(
  from: PostStatus,
  to: PostStatus,
): boolean {
  if (from === to) {
    return true; // Idempotent: re-applying the same status is a no-op, not an error.
  }
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function isPostStatus(value: string): value is PostStatus {
  return (Object.values(PostStatus) as string[]).includes(value);
}
