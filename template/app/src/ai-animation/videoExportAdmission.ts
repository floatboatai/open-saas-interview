import { canRequestExport, type ExportTaskSnapshot } from "./videoExportStatus";

/**
 * Admission control for `requestVideoExport` (C-19).
 *
 * Two independent reasons can block a request, and they call for different
 * user actions — "this animation is already exporting, wait for it" versus
 * "you have too many exports running, start fewer". They therefore map to
 * different status codes, and when both hold the duplicate wins: it is the
 * direct cause of *this* request, and a function that returned either one for
 * the same input could not be table-tested.
 */

export const EXPORT_REJECTION = {
  duplicateInFlight: "duplicateInFlight",
  tooManyInFlight: "tooManyInFlight",
} as const;

export type ExportRejection =
  (typeof EXPORT_REJECTION)[keyof typeof EXPORT_REJECTION];

/** The one mapping from rejection to HTTP status; never inlined at call sites. */
export const EXPORT_REJECTION_STATUS: {
  readonly [K in ExportRejection]: number;
} = {
  [EXPORT_REJECTION.duplicateInFlight]: 409,
  [EXPORT_REJECTION.tooManyInFlight]: 429,
};

/**
 * Fixed rejection texts. They name no task and no other user, so a rejection
 * can never leak the existence of somebody else's work.
 */
export const EXPORT_REJECTION_MESSAGE: {
  readonly [K in ExportRejection]: string;
} = {
  [EXPORT_REJECTION.duplicateInFlight]:
    "An export for this animation is already running. Wait for it to finish before starting another.",
  [EXPORT_REJECTION.tooManyInFlight]:
    "You already have the maximum number of exports running. Wait for one to finish and try again.",
};

export type ExportAdmission =
  | { readonly admit: true; readonly rejection: null }
  | { readonly admit: false; readonly rejection: ExportRejection };

export function decideExportAdmission({
  inFlightCount,
  max,
  existingTask,
  now,
}: {
  inFlightCount: number;
  max: number;
  existingTask: ExportTaskSnapshot | null | undefined;
  now: Date;
}): ExportAdmission {
  if (!canRequestExport({ task: existingTask, now })) {
    return { admit: false, rejection: EXPORT_REJECTION.duplicateInFlight };
  }
  if (inFlightCount >= max) {
    return { admit: false, rejection: EXPORT_REJECTION.tooManyInFlight };
  }
  return { admit: true, rejection: null };
}

/**
 * Whether a thrown value is Prisma's unique-constraint violation.
 *
 * The admission decision above reads a snapshot, so two requests racing on the
 * same animation can both be admitted; C-02's unique index is the final
 * arbiter, and the loser must come back as the same `duplicateInFlight`
 * rejection rather than as an unmapped 500.
 */
export function isDuplicateTaskConflict(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    (error as { code?: unknown }).code === "P2002"
  );
}
