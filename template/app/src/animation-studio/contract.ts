import * as z from "zod";

export const ASPECT_RATIOS = ["16:9", "1:1", "9:16"] as const;
export const ANIMATION_CATEGORIES = [
  "ecom",
  "brand",
  "social",
  "site",
  "mail",
] as const;
export const EXPORT_FORMATS = ["MP4", "WEBM"] as const;
export const EXPORT_RESOLUTIONS = ["LOW", "STANDARD", "HIGH"] as const;
export const EXPORT_FPS_OPTIONS = [24, 30, 60] as const;

export const CANVAS_DIMENSIONS = {
  "16:9": {
    LOW: { width: 1280, height: 720 },
    STANDARD: { width: 1920, height: 1080 },
    HIGH: { width: 2560, height: 1440 },
  },
  "9:16": {
    LOW: { width: 720, height: 1280 },
    STANDARD: { width: 1080, height: 1920 },
    HIGH: { width: 1440, height: 2560 },
  },
  "1:1": {
    LOW: { width: 720, height: 720 },
    STANDARD: { width: 1080, height: 1080 },
    HIGH: { width: 1440, height: 1440 },
  },
} as const;

export const GENERATION_DURATION_OPTIONS = [5, 10, 15, 30] as const;
export const DAILY_SUBSCRIBED_ATTEMPT_LIMIT = 20;
export const MAX_GENERATION_DURATION_SECONDS = 30;
export const MIN_GENERATION_DURATION_SECONDS = 5;
export const MAX_EXPORT_DURATION_SECONDS = 60;
export const MIN_EXPORT_LOOPS = 1;
export const MAX_EXPORT_LOOPS = 5;
export const MAX_COMBINED_CODE_BYTES = 60 * 1024;

export const motionBriefSchema = z.object({
  goal: z.string().min(3).max(240),
  audience: z.string().min(2).max(160),
  visualMetaphor: z.string().min(3).max(240),
  sceneTimeline: z.array(z.string().min(3).max(220)).min(3).max(6),
  colorPalette: z
    .array(z.string().regex(/^#[0-9a-fA-F]{6}$/))
    .min(2)
    .max(6),
  typographyNotes: z.string().min(3).max(300),
});

export const generatedArtifactSchema = z.object({
  optimizedPrompt: z.string().min(20).max(4000),
  title: z.string().min(2).max(90),
  summary: z.string().min(10).max(320),
  motionBrief: motionBriefSchema,
  bodyHtml: z.string().min(20).max(40_000),
  css: z.string().min(20).max(40_000),
  javascript: z.string().max(40_000),
  accessibilityNotes: z.string().min(10).max(600),
});

export type AspectRatio = (typeof ASPECT_RATIOS)[number];
export type AnimationCategory = (typeof ANIMATION_CATEGORIES)[number];
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export type ExportResolution = (typeof EXPORT_RESOLUTIONS)[number];
export type ExportFps = (typeof EXPORT_FPS_OPTIONS)[number];
export type MotionBrief = z.infer<typeof motionBriefSchema>;
export type GeneratedArtifact = z.infer<typeof generatedArtifactSchema>;

export type GenerationRequest = {
  prompt: string;
  category: AnimationCategory;
  aspectRatio: AspectRatio;
  durationSeconds: number;
  loop: boolean;
  width: number;
  height: number;
};

export type GenerationUsage = {
  promptTokens: number | null;
  completionTokens: number | null;
};

export type GenerationResult = GeneratedArtifact & {
  provider: string;
  model: string;
  usage: GenerationUsage;
};
