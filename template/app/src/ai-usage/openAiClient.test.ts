import { describe, expect, it } from "vitest";
import { vi } from "vitest";

vi.mock("wasp/server", () => ({
  env: {},
  HttpError: class HttpError extends Error {
    constructor(
      public statusCode: number,
      message?: string,
    ) {
      super(message);
    }
  },
}));

import { buildOpenAiClientOptions } from "./openAiClient";

describe("OpenAI compatible client options", () => {
  it("uses the default OpenAI endpoint when no base URL is configured", () => {
    expect(
      buildOpenAiClientOptions({
        apiKey: "sk-test",
      }),
    ).toEqual({ apiKey: "sk-test" });
  });

  it("passes a trimmed base URL for OpenAI-compatible providers", () => {
    expect(
      buildOpenAiClientOptions({
        apiKey: "sk-test",
        baseURL: " https://api.openai-compatible.test/v1 ",
      }),
    ).toEqual({
      apiKey: "sk-test",
      baseURL: "https://api.openai-compatible.test/v1",
    });
  });
});
