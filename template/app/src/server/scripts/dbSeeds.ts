import { faker } from "@faker-js/faker";
import type { PrismaClient } from "@prisma/client";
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

/**
 * Seeds the database with sample CMS data (authors, tags, and posts)
 * for development and testing.
 */
export async function seedCmsData(prismaClient: PrismaClient) {
  // Pick the first user as the post creator (fallback seeding)
  const firstUser = await prismaClient.user.findFirst();
  if (!firstUser) {
    console.log("[CMS Seed] 数据库中没有用户，跳过 CMS 种子数据");
    return;
  }

  // ── Create Authors ──────────────────────────────────────────
  const author1 = await prismaClient.author.create({
    data: {
      name: "张三",
      title: "创始人 & CEO",
      url: "https://example.com/zhangsan",
      avatarUrl: "/CRAIG_ROCK.png",
    },
  });

  const author2 = await prismaClient.author.create({
    data: {
      name: "李四",
      title: "技术总监",
      url: "https://example.com/lisi",
    },
  });

  // ── Create Tags ────────────────────────────────────────────
  const tagData = [
    { name: "SaaS", slug: "saas" },
    { name: "创业", slug: "startup" },
    { name: "技术", slug: "tech" },
    { name: "产品", slug: "product" },
    { name: "AI", slug: "ai" },
  ];

  const tags = await Promise.all(
    tagData.map((t) =>
      prismaClient.tag.create({ data: { name: t.name, slug: t.slug } }),
    ),
  );

  // ── Create Posts ───────────────────────────────────────────
  const draftPost = await prismaClient.post.create({
    data: {
      title: "如何从零开始构建一个 SaaS 产品",
      slug: "how-to-build-saas-from-scratch",
      subtitle: "一份给独立开发者的实战指南",
      content: `## 引言\n\n构建一个 SaaS 产品并不像想象中那么困难。在这篇文章中，我将分享我的经验...\n\n<!--truncate-->\n\n## 第一步：验证想法\n\n在写任何代码之前，先确认你的想法有市场需求...\n\n## 第二步：构建 MVP\n\n专注于核心功能，其他一切都可以等待...`,
      status: "draft",
      hideBannerImage: false,
      userId: firstUser.id,
    },
  });

  const submittedPost = await prismaClient.post.create({
    data: {
      title: "2024 年最值得关注的 5 个技术趋势",
      slug: "top-5-tech-trends-2024",
      subtitle: "AI、边缘计算与更多",
      content: `## 概述\n\n2024 年是技术飞速发展的一年...\n\n<!--truncate-->\n\n## 1. AI Agent 全面爆发\n\nAI Agent 正在改变我们与软件交互的方式...\n\n## 2. 边缘计算成为主流\n\n随着 IoT 设备的普及...`,
      status: "submitted",
      hideBannerImage: false,
      userId: firstUser.id,
    },
  });

  const publishedPost = await prismaClient.post.create({
    data: {
      title: "Open SaaS 模板使用指南",
      slug: "open-saas-starter-guide",
      subtitle: "快速启动你的 SaaS 项目",
      content: `## 欢迎使用 Open SaaS\n\nOpen SaaS 是一个功能齐全的 SaaS 启动模板...\n\n<!--truncate-->\n\n## 快速开始\n\n1. 克隆仓库\n2. 安装依赖\n3. 配置环境变量\n4. 启动开发服务器`,
      status: "published",
      publishedAt: new Date(),
      hideBannerImage: false,
      userId: firstUser.id,
    },
  });

  // ── Link Authors to Posts ──────────────────────────────────
  await prismaClient.postAuthor.createMany({
    data: [
      { postId: draftPost.id, authorId: author1.id },
      { postId: submittedPost.id, authorId: author1.id },
      { postId: submittedPost.id, authorId: author2.id },
      { postId: publishedPost.id, authorId: author2.id },
    ],
  });

  // ── Link Tags to Posts ─────────────────────────────────────
  await prismaClient.postTag.createMany({
    data: [
      { postId: draftPost.id, tagId: tags[0].id },
      { postId: draftPost.id, tagId: tags[1].id },
      { postId: submittedPost.id, tagId: tags[2].id },
      { postId: submittedPost.id, tagId: tags[4].id },
      { postId: publishedPost.id, tagId: tags[0].id },
      { postId: publishedPost.id, tagId: tags[2].id },
    ],
  });

  console.log("[CMS Seed] 种子数据已创建：2 位作者、5 个标签、3 篇文章");
}
