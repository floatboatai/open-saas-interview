import { describe, expect, it } from "vitest";
import { demoAiAppEnvSchema } from "./env";

const requiredEnv = { OPENAI_API_KEY: "test-key" };

describe("demo AI app environment", () => {
  it("treats an empty optional OpenAI base URL as unset", () => {
    expect(
      demoAiAppEnvSchema.parse({
        ...requiredEnv,
        OPENAI_BASE_URL: "",
      }).OPENAI_BASE_URL,
    ).toBeUndefined();
  });

  it("still rejects a non-empty invalid OpenAI base URL", () => {
    expect(() =>
      demoAiAppEnvSchema.parse({
        ...requiredEnv,
        OPENAI_BASE_URL: "not-a-url",
      }),
    ).toThrow();
  });
});
