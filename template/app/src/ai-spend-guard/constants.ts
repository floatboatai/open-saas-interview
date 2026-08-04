export const AI_OPERATION = "generateGptResponse";
export const AI_MODEL = "gpt-3.5-turbo-0125";
export const AI_PRICING_VERSION = "openai-2024-01-25";

export const AI_INPUT_TOKEN_LIMIT = 16_000;
export const AI_OUTPUT_TOKEN_LIMIT = 1_024;
export const AI_QUOTE_SAFETY_PERCENT = 125n;

export const PLATFORM_SCOPE_KEY = "platform";

// Prices are represented as tenths of a micro-USD per token to avoid floats.
export const AI_INPUT_PRICE_TENTHS_MICRO_USD = 5n;
export const AI_OUTPUT_PRICE_TENTHS_MICRO_USD = 15n;
