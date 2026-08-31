import * as z from "zod";

export const RenderJobStatus = {
  PENDING: "PENDING",
  PROCESSING: "PROCESSING",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  CANCELLED: "CANCELLED",
} as const;

export type RenderJobStatus =
  (typeof RenderJobStatus)[keyof typeof RenderJobStatus];

export const VideoFormat = {
  MP4: "MP4",
  WEBM: "WEBM",
} as const;

export type VideoFormat = (typeof VideoFormat)[keyof typeof VideoFormat];

export const RenderStep = {
  INITIALIZING: "INITIALIZING",
  CAPTURING_FRAMES: "CAPTURING_FRAMES",
  ENCODING_VIDEO: "ENCODING_VIDEO",
  SAVING_ASSET: "SAVING_ASSET",
} as const;

export type RenderStep = (typeof RenderStep)[keyof typeof RenderStep];

// Validation Schemas
export const createVideoRenderJobInputSchema = z.object({
  title: z
    .string()
    .min(1, "Title cannot be empty")
    .max(100, "Title is too long")
    .default("Untitled Animation"),
  htmlContent: z
    .string()
    .min(10, "HTML content is too short")
    .max(500000, "HTML content exceeds 500KB limit"),
  durationSeconds: z
    .number()
    .int()
    .min(1, "Duration must be at least 1 second")
    .max(60, "Duration cannot exceed 60 seconds")
    .default(5),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]).default(30),
  width: z
    .number()
    .int()
    .min(320, "Width must be at least 320px")
    .max(1920, "Width cannot exceed 1920px")
    .default(1280),
  height: z
    .number()
    .int()
    .min(320, "Height must be at least 320px")
    .max(1920, "Height cannot exceed 1920px")
    .default(720),
  format: z.enum(["MP4", "WEBM"]).default("MP4"),
});

export type CreateVideoRenderJobInput = z.infer<
  typeof createVideoRenderJobInputSchema
>;

export const retryVideoRenderJobInputSchema = z.object({
  id: z.string().nonempty(),
});

export type RetryVideoRenderJobInput = z.infer<
  typeof retryVideoRenderJobInputSchema
>;

export const cancelVideoRenderJobInputSchema = z.object({
  id: z.string().nonempty(),
});

export type CancelVideoRenderJobInput = z.infer<
  typeof cancelVideoRenderJobInputSchema
>;

export const deleteVideoRenderJobInputSchema = z.object({
  id: z.string().nonempty(),
});

export type DeleteVideoRenderJobInput = z.infer<
  typeof deleteVideoRenderJobInputSchema
>;

export const getVideoRenderJobByIdInputSchema = z.object({
  id: z.string().nonempty(),
});

export type GetVideoRenderJobByIdInput = z.infer<
  typeof getVideoRenderJobByIdInputSchema
>;

export interface AnimationPreset {
  id: string;
  title: string;
  description: string;
  category: "canvas" | "css" | "svg" | "particles";
  defaultDuration: number;
  defaultFps: 24 | 30 | 60;
  defaultWidth: number;
  defaultHeight: number;
  htmlContent: string;
}
