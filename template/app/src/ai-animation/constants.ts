/**
 * Canonical values for the AI HTML animation feature.
 *
 * This module is the single definition site for all three constants; every
 * other module must import them from here instead of restating the literals.
 */

/** The only LLM model used to generate animations. Single switching point. */
export const ANIMATION_MODEL = "glm-5.2";

/** OpenAI-compatible API endpoint the animation LLM adapter talks to. */
export const ANIMATION_API_BASE_URL = "https://open.bigmodel.cn/api/paas/v4";

/** Maximum accepted length of a user prompt. */
export const PROMPT_MAX_LENGTH = 1000;

/** Maximum accepted UTF-8 byte length of a generated HTML document. */
export const HTML_MAX_BYTES = 100000;
