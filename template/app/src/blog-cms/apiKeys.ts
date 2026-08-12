import type { ApiKey } from "wasp/entities";
import { HttpError } from "wasp/server";
import type {
  CreateApiKey,
  GetApiKeys,
  RevokeApiKey,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { generateApiKey } from "./apiKeyUtils";

// API keys for the OpenAI-compatible gateway (see proxy.ts). We follow the
// standard "show once, store a hash" pattern: the full secret is returned to
// the client exactly once at creation and never persisted — only its sha256
// `hash` (the lookup key) plus display-only `prefix`/`last4` are stored, so a
// DB leak can't be used to call the gateway. The key crypto itself lives in
// ./apiKeyUtils (unit-tested there).

// Never leak the hash to the client; expose only what the UI renders.
type ApiKeyView = Pick<
  ApiKey,
  "id" | "name" | "prefix" | "last4" | "createdAt" | "lastUsedAt" | "revoked"
>;

function toView(key: ApiKey): ApiKeyView {
  return {
    id: key.id,
    name: key.name,
    prefix: key.prefix,
    last4: key.last4,
    createdAt: key.createdAt,
    lastUsedAt: key.lastUsedAt,
    revoked: key.revoked,
  };
}

// --- Operations ------------------------------------------------------------
const createApiKeyInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
});
type CreateApiKeyInput = z.infer<typeof createApiKeyInputSchema>;

// Returns the plaintext `secret` — the ONLY time it's ever exposed.
export const createApiKey: CreateApiKey<
  CreateApiKeyInput,
  ApiKeyView & { secret: string }
> = async (rawArgs, context) => {
  if (!context.user) throw new HttpError(401);
  const { name } = ensureArgsSchemaOrThrowHttpError(
    createApiKeyInputSchema,
    rawArgs,
  );

  const { secret, prefix, last4, hash } = generateApiKey();
  const created = await context.entities.ApiKey.create({
    data: {
      name,
      prefix,
      last4,
      hash,
      user: { connect: { id: context.user.id } },
    },
  });
  return { ...toView(created), secret };
};

export const getApiKeys: GetApiKeys<void, ApiKeyView[]> = async (
  _args,
  context,
) => {
  if (!context.user) throw new HttpError(401);
  const keys = await context.entities.ApiKey.findMany({
    where: { userId: context.user.id },
    orderBy: { createdAt: "desc" },
  });
  return keys.map(toView);
};

const revokeApiKeyInputSchema = z.object({ id: z.string().min(1) });
type RevokeApiKeyInput = z.infer<typeof revokeApiKeyInputSchema>;

export const revokeApiKey: RevokeApiKey<RevokeApiKeyInput, ApiKeyView> = async (
  rawArgs,
  context,
) => {
  if (!context.user) throw new HttpError(401);
  const { id } = ensureArgsSchemaOrThrowHttpError(
    revokeApiKeyInputSchema,
    rawArgs,
  );
  // Scope the update to the owner so a user can't revoke someone else's key;
  // updateMany returns count 0 (rather than throwing) when nothing matched.
  const { count } = await context.entities.ApiKey.updateMany({
    where: { id, userId: context.user.id },
    data: { revoked: true },
  });
  if (count === 0) throw new HttpError(404, "API key not found.");
  const updated = await context.entities.ApiKey.findUnique({ where: { id } });
  if (!updated) throw new HttpError(404, "API key not found.");
  return toView(updated);
};
