// --- Slug Validation ---

export const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 200;

export function isValidSlug(slug: string): boolean {
  return (
    slug.length >= SLUG_MIN_LENGTH &&
    slug.length <= SLUG_MAX_LENGTH &&
    SLUG_REGEX.test(slug)
  );
}

export function generateSlug(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")   // remove special chars
    .replace(/[\s_]+/g, "-")    // replace spaces/underscores with hyphens
    .replace(/-+/g, "-")        // collapse consecutive hyphens
    .replace(/^-+|-+$/g, "")    // trim leading/trailing hyphens
    .slice(0, SLUG_MAX_LENGTH);
}

// --- Status Transitions ---

export const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ["DRAFT", "PUBLISHED"],
  PUBLISHED: ["PUBLISHED", "DRAFT", "ARCHIVED"],
  ARCHIVED: ["ARCHIVED", "DRAFT"],
};

/** Validates a status transition and returns the allowed target statuses list */
export function getAllowedTransitions(currentStatus: string): string[] {
  return ALLOWED_TRANSITIONS[currentStatus] ?? [];
}

/** Returns true if transition from → to is allowed */
export function isAllowedTransition(from: string, to: string): boolean {
  return getAllowedTransitions(from).includes(to);
}
