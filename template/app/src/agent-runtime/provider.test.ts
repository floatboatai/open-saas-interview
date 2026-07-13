import { describe, expect, it } from "vitest";
import * as z from "zod";
import { FakeAiProvider, createDeterministicFakeProvider } from "./provider";

describe("AiProvider contract", () => {
  it("supports deterministic structured CI responses", async () => {
    const schema = z.object({ answer: z.string() });
    const provider = new FakeAiProvider(async (request, invocation) => ({
      data: request.schema.parse({ answer: `result-${invocation}` }),
      rawResponse: JSON.stringify({ answer: `result-${invocation}` }),
      providerRequestId: `fake-${invocation}`,
      usage: { inputTokens: 10, outputTokens: 5 },
    }));

    await expect(
      provider.invokeStructured({
        model: "fake-model",
        schemaName: "fake_response",
        schema,
        systemPrompt: "Return a test response.",
        userPrompt: "Test",
        timeoutMs: 100,
      }),
    ).resolves.toMatchObject({
      data: { answer: "result-1" },
      providerRequestId: "fake-1",
    });
  });

  it("provides a safe deterministic animation for end-to-end tests", async () => {
    const provider = createDeterministicFakeProvider();
    const schema = z.object({
      title: z.string(),
      html: z.string(),
      css: z.string(),
      javascript: z.string(),
      explanation: z.string(),
      warnings: z.array(z.string()),
    });

    await expect(
      provider.invokeStructured({
        model: "fake-model",
        schemaName: "animation_draft",
        schema,
        systemPrompt: "Generate an animation.",
        userPrompt: "Create a loader.",
        timeoutMs: 100,
      }),
    ).resolves.toMatchObject({
      data: { title: "Neon Pulse Loader", warnings: [] },
      usage: { inputTokens: 120, outputTokens: 240 },
    });
  });

  it("provides a visibly distinct deterministic revision", async () => {
    const provider = createDeterministicFakeProvider();
    const schema = z.object({
      title: z.string(),
      html: z.string(),
      css: z.string(),
      javascript: z.string(),
      explanation: z.string(),
      warnings: z.array(z.string()),
    });

    await expect(
      provider.invokeStructured({
        model: "fake-model",
        schemaName: "animation_revision",
        schema,
        systemPrompt: "Revise an animation.",
        userPrompt: "Make it blue and slower.",
        timeoutMs: 100,
      }),
    ).resolves.toMatchObject({
      data: {
        title: "Blue Slow Pulse Loader",
        css: expect.stringContaining("2.8s"),
      },
    });
  });
});
