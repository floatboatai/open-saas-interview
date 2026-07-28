import * as z from "zod";
import { isExportFormat, type ExportFormat } from "./videoExportFormat";

/**
 * Request shape for `requestVideoExport` (C-57).
 *
 * `format` is validated with the canonical type guard rather than by listing
 * the literals here: the accepted set lives in `videoExportFormat.ts` alone, so
 * adding a format never means remembering to update a second enumeration. A
 * value that fails the guard is rejected as a 400 by
 * `ensureArgsSchemaOrThrowHttpError`, like every other malformed argument.
 */
export const requestVideoExportInputSchema = z.object({
  animationId: z.string().min(1),
  format: z.custom<ExportFormat>(isExportFormat),
});

export type RequestVideoExportInput = z.infer<
  typeof requestVideoExportInputSchema
>;
