import { z } from 'zod';

// ============================================================================
// Environment Validation for AI Content Platform
// ============================================================================

/**
 * Environment variables required for AI Content Platform
 * These will be merged into the main env validation schema
 */
export const aiContentEnvSchema = z.object({
  /**
   * Anthropic API Key for Claude access
   * Get your key from: https://console.anthropic.com/
   */
  ANTHROPIC_API_KEY: z.string({
    error: 'ANTHROPIC_API_KEY is required for AI content features. Get your key from https://console.anthropic.com/',
  }),

  /**
   * Optional: Anthropic API base URL
   * Use this to point to a proxy or self-hosted Anthropic-compatible API.
   * Example: http://47.95.9.5:8000
   */
  ANTHROPIC_BASE_URL: z.string().optional(),

  /**
   * Optional: AWS S3 bucket for video storage
   * If not provided, videos will be stored locally (not recommended for production)
   */
  VIDEO_STORAGE_BUCKET: z.string().optional(),

  /**
   * Optional: AWS S3 region
   * Required if VIDEO_STORAGE_BUCKET is provided
   */
  AWS_S3_REGION: z.string().optional(),

  /**
   * Optional: AWS S3 access key
   * Required if VIDEO_STORAGE_BUCKET is provided
   */
  AWS_S3_IAM_ACCESS_KEY: z.string().optional(),

  /**
   * Optional: AWS S3 secret key
   * Required if VIDEO_STORAGE_BUCKET is provided
   */
  AWS_S3_IAM_SECRET_KEY: z.string().optional(),

  /**
   * Optional: FFmpeg binary path
   * Defaults to system ffmpeg if not provided
   */
  FFMPEG_PATH: z.string().optional(),
});

/**
 * Type for AI content environment variables
 */
export type AIContentEnv = z.infer<typeof aiContentEnvSchema>;

/**
 * Validate that S3 configuration is complete if bucket is provided
 */
export function validateS3Config(env: AIContentEnv): void {
  if (env.VIDEO_STORAGE_BUCKET) {
    if (!env.AWS_S3_REGION) {
      throw new Error('AWS_S3_REGION is required when VIDEO_STORAGE_BUCKET is provided');
    }
    if (!env.AWS_S3_IAM_ACCESS_KEY) {
      throw new Error('AWS_S3_IAM_ACCESS_KEY is required when VIDEO_STORAGE_BUCKET is provided');
    }
    if (!env.AWS_S3_IAM_SECRET_KEY) {
      throw new Error('AWS_S3_IAM_SECRET_KEY is required when VIDEO_STORAGE_BUCKET is provided');
    }
  }
}
