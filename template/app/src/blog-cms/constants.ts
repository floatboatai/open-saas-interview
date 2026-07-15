// Client-safe copy of the post statuses.
//
// The server uses the Prisma `PostStatus` enum (see `postStatus.ts`), but the
// client bundle must not import `@prisma/client`, so we mirror the string
// values here. They are intentionally identical to the Prisma enum values.
export const POST_STATUS = {
  DRAFT: "DRAFT",
  PUBLISHED: "PUBLISHED",
  ARCHIVED: "ARCHIVED",
} as const;

export type PostStatusValue = (typeof POST_STATUS)[keyof typeof POST_STATUS];

export const POST_STATUS_LABELS: Record<PostStatusValue, string> = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  ARCHIVED: "Archived",
};

export const POST_STATUS_BADGE_CLASSES: Record<PostStatusValue, string> = {
  DRAFT: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300",
  PUBLISHED: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  ARCHIVED: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
};

export const ALL_POST_STATUSES: PostStatusValue[] = [
  POST_STATUS.DRAFT,
  POST_STATUS.PUBLISHED,
  POST_STATUS.ARCHIVED,
];
