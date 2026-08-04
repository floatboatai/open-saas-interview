import type { PrismaClient } from "@prisma/client";

/**
 * Bootstraps CMS access. `createCmsAuthor` (src/cms/author/operations.ts)
 * requires an existing CMS admin caller, which is a chicken-and-egg problem
 * for a fresh install — there is no other way to create the very first CMS
 * admin account. This seed closes that gap: every existing SaaS admin
 * (`User.isAdmin === true`, granted via the `ADMIN_EMAILS` env var — see
 * src/auth/userSignupFields.ts, which this file does not touch) who doesn't
 * already have a CmsAuthorProfile gets one created with the "admin" CMS
 * role. Safe to re-run; only ever creates missing profiles.
 *
 * Usage: sign up with an email listed in ADMIN_EMAILS, then run
 * `wasp db seed` (it runs every seed registered in main.wasp.ts's
 * `db.seeds`, including the existing seedMockUsers) to promote that account
 * to a CMS admin as well.
 */
export async function seedCmsAdmins(prismaClient: PrismaClient) {
  const adminUsersWithoutCmsProfile = await prismaClient.user.findMany({
    where: { isAdmin: true, cmsAuthorProfile: null },
  });

  await Promise.all(
    adminUsersWithoutCmsProfile.map((user) =>
      prismaClient.cmsAuthorProfile.create({
        data: {
          userId: user.id,
          nickName: user.username || user.email || "Admin",
          role: "admin",
          status: "normal",
        },
      }),
    ),
  );
}
