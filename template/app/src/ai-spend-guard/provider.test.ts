import OpenAI from "openai";
import { describe, expect, it } from "vitest";
import {
  AiProviderError,
  classifyOpenAiError,
  type ProviderFailureKind,
} from "./provider-error";

function apiError(status: number): OpenAI.APIError {
  return new OpenAI.APIError(
    status,
    { message: "provider rejected request" },
    undefined,
    new Headers({ "x-request-id": `request-${status}` }),
  );
}

describe("classifyOpenAiError", () => {
  it.each([400, 401, 403, 404, 422])(
    "classifies HTTP %i as definitive",
    (status) => {
      expect(classifyOpenAiError(apiError(status))).toBe("definitive");
    },
  );

  it.each([408, 409, 429, 500, 502, 503])(
    "classifies HTTP %i as ambiguous",
    (status) => {
      expect(classifyOpenAiError(apiError(status))).toBe("ambiguous");
    },
  );

  it("classifies transport and unknown errors as ambiguous", () => {
    expect(classifyOpenAiError(new Error("socket reset"))).toBe("ambiguous");
    expect(classifyOpenAiError("unknown")).toBe("ambiguous");
  });
});

describe("AiProviderError", () => {
  it.each<ProviderFailureKind>(["definitive", "billed", "ambiguous"])(
    "preserves %s settlement metadata",
    (kind) => {
      const error = new AiProviderError(
        "failed",
        kind,
        "PROVIDER_CODE",
        "provider-request",
        { inputTokens: 10, outputTokens: 5 },
        42,
      );

      expect(error).toMatchObject({
        name: "AiProviderError",
        message: "failed",
        kind,
        code: "PROVIDER_CODE",
        providerRequestId: "provider-request",
        usage: { inputTokens: 10, outputTokens: 5 },
        latencyMs: 42,
      });
    },
  );
});
