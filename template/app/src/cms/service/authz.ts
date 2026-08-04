import type { PrismaClient } from "@prisma/client";
import { type CmsAuthorProfile, type User } from "wasp/entities";
import { HttpError } from "wasp/server";

/**
 * Every CMS query/action must call one of these, independent of any
 * client-side redirect (see src/cms/components/layout/CmsLayout.tsx),
 * mirroring the existing `if (!context.user.isAdmin) throw new HttpError(403)`
 * pattern used in src/user/operations.ts.
 */
type AuthzContext = {
  user?: User | null;
  entities: {
    CmsAuthorProfile: PrismaClient["cmsAuthorProfile"];
  };
};

export async function requireCmsAuthor(
  context: AuthzContext,
): Promise<CmsAuthorProfile> {
  if (!context.user) {
    throw new HttpError(401, "Login required.");
  }

  const profile = await context.entities.CmsAuthorProfile.findUnique({
    where: { userId: context.user.id },
  });

  if (!profile) {
    throw new HttpError(403, "This account does not have CMS access.");
  }
  if (profile.status === "disabled") {
    throw new HttpError(403, "This CMS account has been disabled.");
  }

  return profile;
}

export async function requireCmsAdmin(
  context: AuthzContext,
): Promise<CmsAuthorProfile> {
  const profile = await requireCmsAuthor(context);
  if (profile.role !== "admin") {
    throw new HttpError(
      403,
      "Only CMS admins are allowed to perform this operation.",
    );
  }
  return profile;
}

export function assertOwnsPostOrIsAdmin(
  profile: CmsAuthorProfile,
  postAuthorId: string,
): void {
  if (profile.role === "admin") return;
  if (postAuthorId !== profile.id) {
    throw new HttpError(
      403,
      "You can only modify posts you authored yourself.",
    );
  }
}
