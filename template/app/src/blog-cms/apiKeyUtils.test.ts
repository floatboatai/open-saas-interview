import { describe, expect, it } from "vitest";
import { generateApiKey, hashApiKey, KEY_PREFIX } from "./apiKeyUtils";

describe("hashApiKey", () => {
  it("is deterministic and produces a 64-char hex sha256", () => {
    const a = hashApiKey("sk-blogcms-abc");
    const b = hashApiKey("sk-blogcms-abc");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("maps different secrets to different hashes", () => {
    expect(hashApiKey("secret-one")).not.toBe(hashApiKey("secret-two"));
  });
});

describe("generateApiKey", () => {
  it("returns an OpenAI-style secret with matching prefix/last4/hash", () => {
    const key = generateApiKey();
    expect(key.secret.startsWith(`${KEY_PREFIX}-`)).toBe(true);
    expect(key.prefix).toBe(KEY_PREFIX);
    expect(key.last4).toBe(key.secret.slice(-4));
    expect(key.hash).toBe(hashApiKey(key.secret));
  });

  it("produces a unique secret and hash on every call", () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.secret).not.toBe(b.secret);
    expect(a.hash).not.toBe(b.hash);
  });
});
