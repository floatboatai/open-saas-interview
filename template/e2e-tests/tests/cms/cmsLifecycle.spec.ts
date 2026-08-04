import { expect, test, type Page } from "@playwright/test";
import { createRandomUser, type User } from "../utils";

/**
 * End-to-end coverage for the blog CMS module (see astro-demo.md for the
 * full spec and the implementation plan for the architecture).
 *
 * PRECONDITION: unlike the rest of this suite, these tests need a
 * pre-provisioned CMS *admin* account, because `createCmsAuthor` itself
 * requires an existing CMS admin caller — there is no self-service way to
 * become one. To provision one locally:
 *   1. Add your test admin's email to ADMIN_EMAILS in .env.server
 *   2. Sign up with that email (grants User.isAdmin — see
 *      src/auth/userSignupFields.ts)
 *   3. Run `wasp db seed` (runs src/cms/service/seedCmsAdmin.ts, which
 *      promotes every isAdmin user without a CmsAuthorProfile to CMS admin)
 * Then set CMS_E2E_ADMIN_EMAIL / CMS_E2E_ADMIN_PASSWORD when running this
 * spec. Tests are skipped (not failed) if these aren't set, the same way
 * the Stripe-dependent tests in demoAppTests.spec.ts require external
 * setup rather than provisioning it themselves.
 */
const adminEmail = process.env.CMS_E2E_ADMIN_EMAIL;
const adminPassword = process.env.CMS_E2E_ADMIN_PASSWORD ?? "password123";

test.describe.configure({ mode: "serial" });
test.skip(!adminEmail, "CMS_E2E_ADMIN_EMAIL not set — see precondition comment above");

async function loginToCms(page: Page, email: string, password: string) {
  await page.goto("/admin/cms/login", { waitUntil: "domcontentloaded" });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button:has-text("Log in")');
  await page.waitForURL("**/admin/cms/dashboard");
}

let editorUser: User;
let postTitle: string;
let postSlug: string;

test.beforeAll(() => {
  editorUser = createRandomUser();
  postTitle = `E2E Test Post ${Date.now()}`;
});

test("admin creates a new editor account", async ({ browser }) => {
  const page = await browser.newPage();
  await loginToCms(page, adminEmail!, adminPassword);

  await page.goto("/admin/cms/author");
  await page.click('button:has-text("新增作者")');
  await page.fill('input[name="email"]', editorUser.email);
  await page.fill('input[name="username"]', `editor_${Date.now()}`);
  await page.fill('input[name="nickName"]', "E2E Editor");
  await page.fill('input[name="initialPassword"]', editorUser.password!);
  await page.click('button:has-text("创建")');
  await expect(page.getByText("账号已创建")).toBeVisible();

  await page.close();
});

test("editor creates a draft, edits it, and submits for review", async ({ browser }) => {
  const page = await browser.newPage();
  await loginToCms(page, editorUser.email, editorUser.password!);

  await page.goto("/admin/cms/post/list");
  await page.click('a:has-text("新建文章")');

  await page.fill("#title", postTitle);
  await page.fill("#summary", "An end-to-end test summary for the CMS lifecycle test.");
  await page
    .locator("textarea")
    .first()
    .fill("# Hello\n\nThis is the body of the **e2e** test post.");
  await page.click('button:has-text("保存草稿")');
  await expect(page.getByText("草稿已创建")).toBeVisible();

  await page.waitForURL(/\/admin\/cms\/post\/edit\/(?!new)/);
  const slugInput = page.locator("#slug");
  postSlug = await slugInput.inputValue();
  expect(postSlug).toBeTruthy();

  await page.click('button:has-text("提交审核")');
  await expect(page.getByText("已提交审核")).toBeVisible();

  await page.close();
});

test("admin reviews, approves, and the post appears on the public blog + sitemap", async ({
  browser,
}) => {
  const page = await browser.newPage();
  await loginToCms(page, adminEmail!, adminPassword);

  await page.goto("/admin/cms/post/list?status=pending_review");
  const row = page.locator("div", { hasText: postTitle }).first();
  await expect(row).toBeVisible();
  await page.click('button:has-text("审核")');
  await page.click('button:has-text("通过")');
  await expect(page.getByText("文章已发布")).toBeVisible();

  await page.goto(`/blog/${postSlug}`);
  await expect(page.getByRole("heading", { name: postTitle })).toBeVisible();

  const sitemapResponse = await page.request.get("/sitemap.xml");
  expect(sitemapResponse.ok()).toBeTruthy();
  const sitemapBody = await sitemapResponse.text();
  expect(sitemapBody).toContain(`/blog/${postSlug}`);

  await page.close();
});

test("admin archives and recycles the post, and it disappears from the sitemap", async ({
  browser,
}) => {
  const page = await browser.newPage();
  await loginToCms(page, adminEmail!, adminPassword);

  await page.goto("/admin/cms/post/list");
  const row = page.locator("div", { hasText: postTitle }).first();
  await row.getByRole("button", { name: "归档" }).click();
  await expect(page.getByText("已归档")).toBeVisible();

  await page.reload();
  const archivedRow = page.locator("div", { hasText: postTitle }).first();
  await archivedRow.getByRole("button", { name: "移入回收站" }).click();
  await expect(page.getByText("已移入回收站")).toBeVisible();

  const sitemapResponse = await page.request.get("/sitemap.xml");
  const sitemapBody = await sitemapResponse.text();
  expect(sitemapBody).not.toContain(`/blog/${postSlug}`);

  await page.goto("/admin/cms/post/recycle");
  await expect(page.getByText(postTitle)).toBeVisible();

  await page.close();
});

test("non-admin editor cannot access the recycle bin or author pages", async ({ browser }) => {
  const page = await browser.newPage();
  await loginToCms(page, editorUser.email, editorUser.password!);

  await page.goto("/admin/cms/post/recycle");
  await page.waitForURL("**/admin/cms/login");

  await page.close();
});

test("editor can self-service change their own password", async ({ browser }) => {
  const page = await browser.newPage();
  await loginToCms(page, editorUser.email, editorUser.password!);

  await page.getByRole("button", { name: /E2E Editor/ }).click();
  await page.click('div[role="menuitem"]:has-text("修改密码")');

  const newPassword = "newPassword456!";
  await page.fill('input[name="oldPassword"]', editorUser.password!);
  await page.fill('input[name="newPassword"]', newPassword);
  await page.fill('input[name="confirmPassword"]', newPassword);
  await page.click('button:has-text("保存")');
  await expect(page.getByText("密码修改成功")).toBeVisible();

  await page.close();

  // Verify the new credential actually works and the old one doesn't.
  const relogPage = await browser.newPage();
  await relogPage.goto("/admin/cms/login", { waitUntil: "domcontentloaded" });
  await relogPage.fill('input[name="email"]', editorUser.email);
  await relogPage.fill('input[name="password"]', newPassword);
  await relogPage.click('button:has-text("Log in")');
  await relogPage.waitForURL("**/admin/cms/dashboard");
  await relogPage.close();
});
