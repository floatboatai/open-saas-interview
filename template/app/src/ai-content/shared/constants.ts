// ============================================================================
// Constants for AI Content Platform
// ============================================================================

/**
 * Credit costs for AI operations
 * These costs are deducted from user's balance after successful operations
 */
export const CREDITS_COST = {
  /** Cost to optimize a prompt (1 credit) */
  PROMPT_OPTIMIZE: 1,
  /** Cost to generate an HTML animation (3 credits) */
  ANIMATION_GENERATE: 3,
  /** Cost to convert animation to video (5 credits) */
  VIDEO_CONVERT: 5,
} as const;

/**
 * System limits and constraints
 */
export const LIMITS = {
  /** Maximum prompt length in characters */
  MAX_PROMPT_LENGTH: 10000,
  /** Maximum HTML file size in bytes (50KB) */
  MAX_HTML_SIZE: 50 * 1024,
  /** Maximum video duration in seconds */
  MAX_VIDEO_DURATION: 30,
  /** Maximum optimization iterations before stopping */
  MAX_OPTIMIZATION_ITERATIONS: 3,
  /** Maximum concurrent video tasks per user */
  MAX_VIDEO_TASKS_PER_USER: 3,
  /** Maximum retry attempts for failed video conversions */
  MAX_VIDEO_RETRIES: 3,
} as const;

/**
 * Default values for operations
 */
export const DEFAULTS = {
  /** Default video frame rate */
  VIDEO_FPS: 30,
  /** Default video duration in seconds */
  VIDEO_DURATION: 5,
  /** Default video resolution */
  VIDEO_RESOLUTION: '720p' as const,
  /** Default video format */
  VIDEO_FORMAT: 'mp4' as const,
  /** Default AI model */
  CLAUDE_MODEL: 'deepseek-v4-flash' as const,
  /** Default max tokens for Claude API */
  CLAUDE_MAX_TOKENS: 8192,
  /** Default temperature for Claude API */
  CLAUDE_TEMPERATURE: 0.7,
} as const;

/**
 * Score thresholds for prompt optimization
 */
export const SCORE_THRESHOLDS = {
  /** Target score to stop optimization iterations */
  OPTIMIZATION_TARGET: 80,
  /** Minimum acceptable score for a prompt */
  MINIMUM_ACCEPTABLE: 50,
  /** Score below which we provide detailed feedback */
  NEEDS_IMPROVEMENT: 60,
} as const;

/**
 * Supported video formats and their MIME types
 */
export const VIDEO_FORMATS = {
  mp4: 'video/mp4',
  webm: 'video/webm',
} as const;

/**
 * Supported video resolutions and their dimensions
 */
export const VIDEO_RESOLUTIONS = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
} as const;

/**
 * File cleanup intervals (in milliseconds)
 */
export const CLEANUP = {
  /** Delete temporary video files after 24 hours */
  VIDEO_FILE_TTL: 24 * 60 * 60 * 1000,
  /** Run cleanup job every hour */
  CLEANUP_INTERVAL: 60 * 60 * 1000,
} as const;

/**
 * Anthropic Claude API configuration
 */
export const CLAUDE_CONFIG = {
  /** API timeout in milliseconds (5 minutes) */
  TIMEOUT: 5 * 60 * 1000,
  /** Max retries for API calls */
  MAX_RETRIES: 3,
  /** Retry delay in milliseconds (exponential backoff) */
  RETRY_DELAY: 1000,
} as const;
