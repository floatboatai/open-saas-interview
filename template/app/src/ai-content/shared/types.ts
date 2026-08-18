// ============================================================================
// Shared Types for AI Content Platform
// ============================================================================

/**
 * Prompt scoring result from multi-dimensional analysis
 */
export interface PromptScore {
  /** Length score (0-100): rewards 50-500 character prompts */
  length: number;
  /** Clarity score (0-100): penalizes vague words */
  clarity: number;
  /** Specificity score (0-100): rewards numbers, colors, sizes, time */
  specificity: number;
  /** Structure score (0-100): rewards line breaks, bullets, numbered lists */
  structure: number;
  /** Creativity score (0-100): rewards creative adjectives */
  creativity: number;
  /** Overall weighted score (0-100) */
  overall: number;
}

/**
 * Result from iterative prompt optimization
 */
export interface OptimizationResult {
  /** The optimized prompt text */
  optimized: string;
  /** Final score after optimization (0-100) */
  score: number;
  /** Number of optimization iterations performed */
  iterations: number;
  /** Array of improvement suggestions from AI */
  suggestions: string[];
}

/**
 * HTML safety validation result
 */
export interface ValidationResult {
  /** Whether the HTML is safe to render */
  safe: boolean;
  /** Array of security issues found */
  issues: string[];
}

/**
 * Video conversion parameters
 */
export interface VideoConversionParams {
  /** Output video format */
  format: 'mp4' | 'webm';
  /** Video resolution */
  resolution: '720p' | '1080p';
  /** Frames per second */
  fps: number;
  /** Video duration in seconds */
  duration: number;
}

/**
 * AI operation types for logging and auditing
 */
export type AIOperationType =
  | 'prompt_optimize'
  | 'animation_generate'
  | 'video_convert';

/**
 * Task status for async operations
 */
export type TaskStatus = 'pending' | 'processing' | 'completed' | 'failed';

/**
 * Claude API message types
 */
export interface ClaudeMessage {
  role: 'user' | 'assistant';
  content: string | ClaudeContentBlock[];
}

export type ClaudeContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown };
