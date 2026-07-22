import { expect, test, type Page } from "@playwright/test";
import {
  createRandomUser,
  logUserIn,
  signUserUp,
  type User,
} from "./utils";

let page: Page;
let testUser: User;

/**
 * 新用户默认 3 点额度。串行：生成 → 点选切换 → 删除当前预览项 → 用尽额度 → 第 4 次 402。
 * 只断言页面可见结果与关键 HTTP 状态，风格对齐 demoAppTests。
 */
test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  testUser = createRandomUser();
  await signUserUp({ page, user: testUser });
  await logUserIn({ page, user: testUser });
});

test.afterAll(async () => {
  await page.close();
});

const promptBounce = "蓝色圆点从左向右缓慢移动，浅灰背景";
const promptPulse = "橙色方块上下弹跳，白色背景";
const promptSpin = "绿色圆环旋转一圈，深色背景";

function recordList() {
  return page.getByTestId("animation-record-list");
}

function recordCount() {
  return recordList().locator("li");
}

async function gotoHtmlAnimationPage() {
  await page.goto("/html-animation", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/html-animation/);
  await expect(
    page.getByRole("heading", { name: /HTML\s*动画/ }),
  ).toBeVisible();
}

async function generateAnimation(
  promptText: string,
  expectedStatus: 200 | 402 = 200,
) {
  await page.getByTestId("animation-prompt-input").fill(promptText);
  const generateButton = page.getByTestId("generate-animation-button");
  await expect(generateButton).toBeEnabled();

  await Promise.all([
    page.waitForRequest(
      (req) =>
        req.url().includes("operations/generate-animation") &&
        req.method() === "POST",
    ),
    page.waitForResponse(
      (response) =>
        response.url().includes("/operations/generate-animation") &&
        response.status() === expectedStatus,
    ),
    generateButton.click(),
  ]);
}

test("User can generate an HTML animation and see preview plus list title", async () => {
  test.slow();

  await gotoHtmlAnimationPage();
  await generateAnimation(promptBounce);

  await expect(page.getByTestId("animation-preview")).toBeVisible();
  await expect(recordCount()).toHaveCount(1);

  const previewTitle = await page
    .getByTestId("animation-preview-title")
    .innerText();
  expect(previewTitle.trim().length).toBeGreaterThan(0);
  await expect(recordList()).toContainText(previewTitle.trim());
});

test("User can select another animation record to switch preview", async () => {
  test.slow();

  await generateAnimation(promptPulse);
  await expect(recordCount()).toHaveCount(2);

  const recordButtons = page.getByTestId(/animation-record-/);
  await expect(recordButtons).toHaveCount(2);

  const titleBefore = (
    await page.getByTestId("animation-preview-title").innerText()
  ).trim();

  // 点选非当前预览的那条（列表第二项通常为较旧记录）
  await recordButtons.nth(1).click();

  const titleAfter = page.getByTestId("animation-preview-title");
  await expect(titleAfter).not.toHaveText(titleBefore);
  await expect(page.getByTestId("animation-preview-prompt")).toBeVisible();
  await expect(page.getByTestId("animation-preview")).toBeVisible();
});

test("User can delete the currently previewed record and preview falls back", async () => {
  const previewTitleBefore = (
    await page.getByTestId("animation-preview-title").innerText()
  ).trim();

  await expect(recordCount()).toHaveCount(2);

  // 删除当前预览对应项：列表中标题匹配的那条
  const activeDelete = recordList()
    .locator("li")
    .filter({ hasText: previewTitleBefore })
    .getByTestId(/delete-animation-/);

  await Promise.all([
    page.waitForRequest(
      (req) =>
        req.url().includes("operations/delete-animation-record") &&
        req.method() === "POST",
    ),
    page.waitForResponse(
      (response) =>
        response.url().includes("/operations/delete-animation-record") &&
        response.status() === 200,
    ),
    activeDelete.click(),
  ]);

  await expect(recordCount()).toHaveCount(1);
  await expect(page.getByText("已删除动画记录")).toBeVisible();

  // 预览回退到剩余记录，不再显示已删标题
  await expect(page.getByTestId("animation-preview-title")).not.toHaveText(
    previewTitleBefore,
  );
  await expect(page.getByTestId("animation-preview")).toBeVisible();
});

test("User uses last credit then generation fails with out-of-credits", async () => {
  test.slow();

  // 此前已成功生成 2 次（bounce + pulse），还剩 1 点
  await generateAnimation(promptSpin);
  await expect(recordCount()).toHaveCount(2);

  await generateAnimation("额度耗尽后的测试 Prompt", 402);

  await expect(page.getByText("额度不足")).toBeVisible();
  await expect(page.getByRole("link", { name: /前往定价页/ })).toBeVisible();
});
