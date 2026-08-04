import bcrypt from "bcryptjs";
import {
  createProviderId,
  deserializeAndSanitizeProviderData,
  findAuthIdentity,
  sanitizeAndSerializeProviderData,
  updateAuthIdentityProviderData,
} from "wasp/server/auth";
import { HttpError, prisma } from "wasp/server";

/**
 * VERIFICATION NEEDED: this file is the single integration point between CMS
 * account management and Wasp's built-in email/password auth (the `Auth`/
 * `AuthIdentity` tables Wasp injects internally from `auth.wasp.ts`'s
 * `userEntity: "User"` config — they are intentionally absent from
 * schema.prisma). The `wasp/server/auth` export names below match Wasp's
 * documented "seed a user with a password" / "retrieve the password hash"
 * recipes, but this repo pins `wasp: { version: "^0.25.0" }` (main.wasp.ts)
 * and this sandbox had no network access to confirm those exports (or the
 * underlying hashing scheme bcryptjs is compared against below) against the
 * live Wasp docs for that exact version. Per this project's own AGENTS.md,
 * verify this file against https://wasp.sh/llms.txt before relying on
 * self-service password change / admin-created accounts in production.
 */

const EMAIL_PROVIDER = "email";

export async function createCmsAuthorUser(args: {
  email: string;
  username: string;
  password: string;
  isAdmin: boolean;
}) {
  const providerId = createProviderId(EMAIL_PROVIDER, args.email);
  const providerData = await sanitizeAndSerializeProviderData<"email">({
    hashedPassword: args.password,
    isEmailVerified: true,
    emailVerificationSentAt: null,
    passwordResetSentAt: null,
  });

  return prisma.user.create({
    data: {
      email: args.email,
      username: args.username,
      isAdmin: args.isAdmin,
      auth: {
        create: {
          identities: {
            create: {
              providerName: providerId.providerName,
              providerUserId: providerId.providerUserId,
              providerData,
            },
          },
        },
      },
    },
  });
}

export async function verifyCmsAuthorPassword(
  email: string,
  password: string,
): Promise<boolean> {
  const providerId = createProviderId(EMAIL_PROVIDER, email);
  const identity = await findAuthIdentity(providerId);
  if (!identity) return false;

  const providerData = deserializeAndSanitizeProviderData<"email">(
    identity.providerData,
    { shouldRemovePasswordFieldFromSanitized: false },
  );

  return bcrypt.compare(password, providerData.hashedPassword);
}

export async function setCmsAuthorPassword(
  email: string,
  newPassword: string,
): Promise<void> {
  const providerId = createProviderId(EMAIL_PROVIDER, email);
  const identity = await findAuthIdentity(providerId);
  if (!identity) {
    throw new HttpError(404, "No email credential found for this account.");
  }

  const providerData = await sanitizeAndSerializeProviderData<"email">({
    hashedPassword: newPassword,
    isEmailVerified: true,
    emailVerificationSentAt: null,
    passwordResetSentAt: null,
  });

  await updateAuthIdentityProviderData(providerId, identity, providerData);
}
