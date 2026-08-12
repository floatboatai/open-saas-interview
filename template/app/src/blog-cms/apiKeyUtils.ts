import { createHash, randomBytes } from "node:crypto";

// Pure API-key crypto for the LLM gateway. No `wasp/*` import (like slug.ts /
// pricing.ts) so key generation + hashing are unit-testable in isolation.

// OpenAI-style `sk-` prefix so off-the-shelf OpenAI clients accept it. The
// `blogcms` segment namespaces our keys and doubles as the display prefix.
export const KEY_PREFIX = "sk-blogcms";
// 32 random bytes -> 43-char base64url secret body. Plenty of entropy; the
// sha256 hash makes the stored form non-reversible.
const SECRET_BYTES = 32;

export function hashApiKey(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function generateApiKey(): {
  secret: string;
  prefix: string;
  last4: string;
  hash: string;
} {
  const secret = `${KEY_PREFIX}-${randomBytes(SECRET_BYTES).toString("base64url")}`;
  return {
    secret,
    prefix: KEY_PREFIX,
    last4: secret.slice(-4),
    hash: hashApiKey(secret),
  };
}
