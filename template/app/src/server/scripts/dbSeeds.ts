import { faker } from "@faker-js/faker";
import type { PostStatus, PrismaClient } from "@prisma/client";
import { type User } from "wasp/entities";
import {
  getSubscriptionPaymentPlanIds,
  SubscriptionStatus,
} from "../../payment/plans";

type MockUserData = Omit<User, "id">;

/**
 * This function, which we've imported in `app.db.seeds` in the `main.wasp` file,
 * seeds the database with mock users via the `wasp db seed` command.
 * For more info see: https://wasp.sh/docs/data-model/backends#seeding-the-database
 */
export async function seedMockUsers(prismaClient: PrismaClient) {
  await Promise.all(
    generateMockUsersData(50).map((data) => prismaClient.user.create({ data })),
  );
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

export async function seedBlogPosts(prismaClient: PrismaClient) {
  // Find the first admin user to assign as author
  const adminUser = await prismaClient.user.findFirst({
    where: { isAdmin: true },
  });
  if (!adminUser) {
    console.warn("No admin user found, skipping blog post seed");
    return;
  }

  // Create sample tags
  const tags = await Promise.all([
    prismaClient.tag.upsert({
      where: { slug: "getting-started" },
      update: {},
      create: { name: "Getting Started", slug: "getting-started" },
    }),
    prismaClient.tag.upsert({
      where: { slug: "tutorial" },
      update: {},
      create: { name: "Tutorial", slug: "tutorial" },
    }),
    prismaClient.tag.upsert({
      where: { slug: "product-update" },
      update: {},
      create: { name: "Product Update", slug: "product-update" },
    }),
  ]);

  // Create sample posts
  await prismaClient.post.upsert({
    where: { slug: "welcome-to-our-blog" },
    update: {},
    create: {
      title: "Welcome to Our Blog",
      slug: "welcome-to-our-blog",
      content: `## Welcome!\n\nThis is the first post on our new blog. We're excited to share updates, tutorials, and insights with you.\n\n### What to Expect\n\n- **Weekly tutorials** on using the platform\n- **Product updates** and feature announcements\n- **Tips and tricks** to get the most out of your experience\n\nStay tuned for more!`,
      excerpt: "Welcome to our blog! Read about what to expect and how to get started.",
      status: "PUBLISHED" as PostStatus,
      authorId: adminUser.id,
      publishedAt: new Date(),
      tags: {
        create: [
          { tagId: tags[0].id },
          { tagId: tags[1].id },
        ],
      },
    },
  });

  await prismaClient.post.upsert({
    where: { slug: "getting-started-guide" },
    update: {},
    create: {
      title: "Getting Started Guide",
      slug: "getting-started-guide",
      content: `## Getting Started\n\nFollow these steps to get up and running quickly.\n\n### Step 1: Create an Account\n\nSign up at the registration page with your email address.\n\n### Step 2: Configure Your Profile\n\nAdd your details and preferences in the account settings.\n\n### Step 3: Explore the Dashboard\n\nThe dashboard gives you an overview of your activity and metrics.`,
      excerpt: "A step-by-step guide to getting started with our platform.",
      status: "DRAFT" as PostStatus,
      authorId: adminUser.id,
      tags: {
        create: [
          { tagId: tags[0].id },
          { tagId: tags[1].id },
        ],
      },
    },
  });
}
