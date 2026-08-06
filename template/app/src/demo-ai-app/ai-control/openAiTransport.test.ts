import { describe, expect, it } from "vitest";
import {
  buildOpenAiClientOptions,
  requestIdFromError,
} from "./openAiTransport";

describe("OpenAiSdkTransport evidence", () => {
  it("forwards the bounded timeout and disables SDK retries", () => {
    expect(
      buildOpenAiClientOptions("secret", {
        providerMaxRetries: 0,
        providerTimeoutMs: 45_000,
      }),
    ).toEqual({ apiKey: "secret", maxRetries: 0, timeout: 45_000 });
  });

  it("forwards an explicit OpenAI-compatible base URL for deterministic E2E", () => {
    expect(
      buildOpenAiClientOptions(
        "not-a-real-key",
        { providerMaxRetries: 0, providerTimeoutMs: 1_000 },
        "http://127.0.0.1:4010/v1",
      ),
    ).toEqual({
      apiKey: "not-a-real-key",
      maxRetries: 0,
      timeout: 1_000,
      baseURL: "http://127.0.0.1:4010/v1",
    });
  });

  it("reads the OpenAI SDK APIError requestID field", () => {
    expect(requestIdFromError({ requestID: "req-failed" })).toBe("req-failed");
  });

  it("keeps the documented compatibility fallback", () => {
    expect(requestIdFromError({ request_id: "req-legacy" })).toBe("req-legacy");
    expect(requestIdFromError(new Error("no request id"))).toBeNull();
  });
});
