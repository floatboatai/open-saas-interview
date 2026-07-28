/**
 * Canonical values for the AI HTML animation feature.
 *
 * This module is the single definition site for all three constants; every
 * other module must import them from here instead of restating the literals.
 */

/** The only LLM model used to generate animations. Single switching point. */
export const ANIMATION_MODEL = "kimi-k2.6";

/** OpenAI-compatible API endpoint the animation LLM adapter talks to. */
export const ANIMATION_API_BASE_URL = "https://api.moonshot.cn/v1";

/** Maximum accepted length of a user prompt. */
export const PROMPT_MAX_LENGTH = 1000;

/** Maximum accepted UTF-8 byte length of a generated HTML document. */
export const HTML_MAX_BYTES = 100000;

/**
 * Client-side timeout for the generation request. Wasp's generated operation
 * wrappers inherit ky's 10-second default timeout, which LLM generation
 * routinely exceeds; the request must outlive the model call.
 */
export const GENERATION_TIMEOUT_MS = 1800000;
