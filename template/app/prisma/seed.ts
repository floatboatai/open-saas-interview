import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Seed script: upgrades the first user matching ADMIN_EMAIL to super admin
 * with 999,999 credits and enterprise plan.
 *
 * Usage:
 *   1. Sign up via the app at http://localhost:3000 with the email below
 *   2. Run: DATABASE_URL="postgresql://wasp:wasp@localhost:5432/opensaas" npx tsx prisma/seed.ts
 *   3. Login with your credentials - you now have admin privileges
 */

const ADMIN_EMAIL = 'admin@test.com';

async function main() {
  console.log('🌱 Starting seed...');

  const user = await prisma.user.findUnique({
    where: { email: ADMIN_EMAIL },
  });

  if (!user) {
    console.log(`❌ No user found with email: ${ADMIN_EMAIL}`);
    console.log('');
    console.log('Please sign up first via the app at http://localhost:3000');
    console.log(`Then run this seed script again.`);
    return;
  }

  // Mark email as verified so login works
  await prisma.authIdentity.updateMany({
    where: {
      providerName: 'email',
      providerUserId: ADMIN_EMAIL,
    },
    data: {
      providerData: {
        // @ts-ignore - Prisma JSON type
        isEmailVerified: true,
      },
    },
  });

  // Upgrade to super admin
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      credits: 999999,
      isAdmin: true,
      subscriptionStatus: 'active',
      subscriptionPlan: 'enterprise',
    },
  });

  console.log('');
  console.log('✅ Super admin ready!');
  console.log('');
  console.log('==========================================');
  console.log('  测试账户信息');
  console.log('==========================================');
  console.log('  邮箱:', ADMIN_EMAIL);
  console.log('  积分:', updated.credits);
  console.log('  管理员:', updated.isAdmin);
  console.log('  套餐:', updated.subscriptionPlan);
  console.log('==========================================');
  console.log('');
  console.log('🎉 现在可以登录测试了！');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
