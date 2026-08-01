import { describe, expect, it } from "vitest";

import {
  AI_CALL_LEASE_GRACE_MS,
  DEFAULT_AI_MODEL,
  DEFAULT_AI_REQUEST_TIMEOUT_MS,
  resolveAiProviderConfig,
} from "../../src/demo-ai-app/providerConfig";

describe("resolveAiProviderConfig", () => {
  it("uses a matching OpenAI endpoint/model default", () => {
    const config = resolveAiProviderConfig({ apiKey: " key " });

    expect(config).toEqual({
      apiKey: "key",
      baseURL: undefined,
      model: DEFAULT_AI_MODEL,
      timeoutMs: DEFAULT_AI_REQUEST_TIMEOUT_MS,
      leaseDurationMs: DEFAULT_AI_REQUEST_TIMEOUT_MS + AI_CALL_LEASE_GRACE_MS,
    });
  });

  it("accepts a DeepSeek endpoint only with a DeepSeek model", () => {
    const config = resolveAiProviderConfig({
      apiKey: "key",
      baseURL: "https://api.deepseek.com/",
      model: "deepseek-v4-flash",
      timeoutMs: 20_000,
    });

    expect(config.baseURL).toBe("https://api.deepseek.com");
    expect(config.model).toBe("deepseek-v4-flash");
    expect(config.leaseDurationMs).toBe(50_000);
  });

  it.each([
    {
      input: { apiKey: "key", model: "deepseek-v4-flash" },
      message: "DeepSeek models require",
    },
    {
      input: { apiKey: "key", baseURL: "https://api.deepseek.com" },
      message: "DeepSeek endpoint requires",
    },
    {
      input: {
        apiKey: "key",
        baseURL: "https://api.deepseek.com.example.test",
        model: "deepseek-v4-flash",
      },
      message: "DeepSeek models require",
    },
    {
      input: { apiKey: "key", baseURL: "not-a-url" },
      message: "valid absolute URL",
    },
    {
      input: { apiKey: " ", model: "gpt-3.5-turbo" },
      message: "OPENAI_API_KEY",
    },
  ])("rejects mismatched or empty configuration", ({ input, message }) => {
    expect(() => resolveAiProviderConfig(input)).toThrow(message);
  });

  it.each([4_999, 120_001, 10_000.5])(
    "rejects an unsafe timeout: %s",
    (timeoutMs) => {
      expect(() =>
        resolveAiProviderConfig({ apiKey: "key", timeoutMs }),
      ).toThrow("OPENAI_REQUEST_TIMEOUT_MS");
    },
  );
});
