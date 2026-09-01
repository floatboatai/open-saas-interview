import { faker } from "@faker-js/faker";
import type { PrismaClient } from "@prisma/client";
import { type User } from "wasp/entities";
import {
  createProviderId,
  sanitizeAndSerializeProviderData,
} from "wasp/server/auth";
import {
  getSubscriptionPaymentPlanIds,
  SubscriptionStatus,
} from "../../payment/plans";

type MockUserData = Omit<User, "id">;

export const localCmsDemoAccount = {
  email: "admin@example.com",
  password: "Interview-CMS-2026!",
} as const;

/**
 * This function, which we've imported in `app.db.seeds` in the `main.wasp` file,
 * seeds the database with mock users via the `wasp db seed` command.
 * For more info see: https://wasp.sh/docs/data-model/backends#seeding-the-database
 */
export async function seedMockUsers(prismaClient: PrismaClient) {
  await seedLocalCmsDemoUser(prismaClient);

  await Promise.all(
    generateMockUsersData(50).map((data) => prismaClient.user.create({ data })),
  );
}

async function seedLocalCmsDemoUser(prismaClient: PrismaClient) {
  const providerId = createProviderId("email", localCmsDemoAccount.email);
  const providerData = await sanitizeAndSerializeProviderData({
    hashedPassword: localCmsDemoAccount.password,
    isEmailVerified: true,
    emailVerificationSentAt: null,
    passwordResetSentAt: null,
  });
  const existingIdentity = await prismaClient.authIdentity.findUnique({
    where: { providerName_providerUserId: providerId },
  });

  if (existingIdentity) {
    await prismaClient.$transaction([
      prismaClient.authIdentity.update({
        where: { providerName_providerUserId: providerId },
        data: { providerData },
      }),
      prismaClient.user.update({
        where: { email: localCmsDemoAccount.email },
        data: { isAdmin: true, blogRole: "EDITOR" },
      }),
    ]);
    return;
  }

  const existingUser = await prismaClient.user.findUnique({
    where: { email: localCmsDemoAccount.email },
  });

  if (existingUser) {
    await prismaClient.auth.create({
      data: {
        user: { connect: { id: existingUser.id } },
        identities: {
          create: {
            providerName: providerId.providerName,
            providerUserId: providerId.providerUserId,
            providerData,
          },
        },
      },
    });
    await prismaClient.user.update({
      where: { id: existingUser.id },
      data: { isAdmin: true, blogRole: "EDITOR" },
    });
    return;
  }

  await prismaClient.user.create({
    data: {
      email: localCmsDemoAccount.email,
      username: "cms-admin",
      isAdmin: true,
      blogRole: "EDITOR",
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

function generateMockUsersData(numOfUsers: number): MockUserData[] {
  return faker.helpers.multiple(generateMockUserData, { count: numOfUsers });
}

function generateMockUserData(): MockUserData {
  const firstName = faker.person.firstName();
  const lastName = faker.person.lastName();
  const subscriptionStatus =
    faker.helpers.arrayElement<SubscriptionStatus | null>([
      ...Object.values(SubscriptionStatus),
      null,
    ]);
  const now = new Date();
  const createdAt = faker.date.past({ refDate: now });
  const timePaid = faker.date.between({ from: createdAt, to: now });
  const credits = subscriptionStatus
    ? 0
    : faker.number.int({ min: 0, max: 10 });
  const hasUserPaidOnStripe = !!subscriptionStatus || credits > 3;
  return {
    email: faker.internet.email({ firstName, lastName }),
    username: faker.internet.userName({ firstName, lastName }),
    createdAt,
    isAdmin: false,
    blogRole: "VIEWER",
    credits,
    subscriptionStatus,
    lemonSqueezyCustomerPortalUrl: null,
    paymentProcessorUserId: hasUserPaidOnStripe
      ? `cus_test_${faker.string.uuid()}`
      : null,
    datePaid: hasUserPaidOnStripe
      ? faker.date.between({ from: createdAt, to: timePaid })
      : null,
    subscriptionPlan: subscriptionStatus
      ? faker.helpers.arrayElement(getSubscriptionPaymentPlanIds())
      : null,
  };
}
