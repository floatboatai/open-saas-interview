// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  AnimationProviderConfigurationError,
  createAnimationProvider,
} from "./provider";
import { validateAnimationHtml } from "./validation";

describe("animation provider factory", () => {
  it("provides deterministic, valid output in test mode", async () => {
    const provider = createAnimationProvider({
      provider: "openai",
      apiKey: "test-key",
      model: "test-model",
      mock: true,
    });
    await expect(
      provider.assertPromptAllowed("safe prompt"),
    ).resolves.toBeUndefined();
    const output = await provider.generate({
      prompt: "safe prompt",
      durationMs: 1000,
      width: 1920,
      height: 1080,
    });
    expect(output.title).toBeTruthy();
    expect(validateAnimationHtml(output.html)).toContain("Motion, made clear.");
  });

  it("rejects unknown providers", () => {
    expect(() =>
      createAnimationProvider({
        provider: "unknown",
        apiKey: "test-key",
        model: "test-model",
      }),
    ).toThrow(/Unsupported/);
  });

  it("rejects placeholder OpenAI keys before making a network request", () => {
    expect(() =>
      createAnimationProvider({
        provider: "openai",
        apiKey: "sk-test",
        model: "test-model",
      }),
    ).toThrow(AnimationProviderConfigurationError);
  });

  it("creates an Alibaba Cloud provider with workspace credentials", () => {
    const provider = createAnimationProvider({
      provider: "aliyun",
      apiKey: `sk-${"a".repeat(30)}`,
      baseUrl:
        "https://example.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
      model: "qwen-plus",
    });
    expect(provider.name).toBe("aliyun");
    expect(provider.model).toBe("qwen-plus");
  });
});
