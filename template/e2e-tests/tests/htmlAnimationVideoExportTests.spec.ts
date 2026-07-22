import { execSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import {
  createRandomUser,
  logUserIn,
  signUserUp,
  type User,
} from "./utils";

/**
 * HTML 动画 → 视频导出 E2E。
 *
 * 运行前提（见仓库「本地开发指南」）：
 * - 应用已 `wasp start`（本地）或 CI webServer
 * - 系统 PATH 中有 `ffmpeg`
 * - 服务端已 `npx playwright install chromium`（在 template/app）
 *
 * 缺 FFmpeg 时整组 skip，不伪装成功。
 * 导出真实录制约数分钟，统一 test.slow()。
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let testUser: User;

function hasSystemFfmpeg(): boolean {
  try {
    execSync("ffmpeg -version", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

test.beforeAll(async ({ browser }) => {
  test.skip(
    !hasSystemFfmpeg(),
    "需要系统 FFmpeg（ffmpeg 在 PATH 中）。安装说明见 本地开发指南 → HTML 动画视频导出。",
  );

  page = await browser.newPage();
  testUser = createRandomUser();
  await signUserUp({ page, user: testUser });
  await logUserIn({ page, user: testUser });
});

test.afterAll(async () => {
  await page?.close();
});

const promptExport = "紫色方块从左到右移动，浅灰背景，用于视频导出 E2E";

async function gotoHtmlAnimationPage() {
  await page.goto("/html-animation", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/html-animation/);
  await expect(
    page.getByRole("heading", { name: /HTML\s*动画/ }),
  ).toBeVisible();
}

async function generateAnimation(promptText: string) {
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
        response.status() === 200,
    ),
    generateButton.click(),
  ]);
}

async function selectExportPresets() {
  // 时长 5 秒
  await page.getByTestId("export-duration-select").click();
  await page.getByRole("option", { name: "5 秒" }).click();

  // 分辨率 720p（默认通常已是，再点一次保证）
  await page.getByTestId("export-resolution-select").click();
  await page.getByRole("option", { name: /720p/ }).click();

  await page.getByTestId("export-format-select").click();
  await page.getByRole("option", { name: "MP4" }).click();
}

async function createExportJob() {
  const button = page.getByTestId("create-export-job-button");
  await expect(button).toBeEnabled();

  await Promise.all([
    page.waitForRequest(
      (req) =>
        req.url().includes("operations/create-export-job") &&
        req.method() === "POST",
    ),
    page.waitForResponse(
      (response) =>
        response.url().includes("/operations/create-export-job") &&
        response.status() === 200,
    ),
    button.click(),
  ]);
}

/**
 * 等到列表出现终态任务；返回该任务的 data-testid 后缀 id。
 */
async function waitForTerminalExportJob(): Promise<{
  jobId: string;
  status: "succeeded" | "failed";
}> {
  const list = page.getByTestId("export-job-list");
  await expect(list).toBeVisible();

  // 录制 5s + FFmpeg + 轮询，留足时间
  await expect
    .poll(
      async () => {
        const items = list.locator("[data-testid^=export-job-]");
        const count = await items.count();
        if (count === 0) {
          return "empty";
        }
        const first = items.first();
        const text = await first.innerText();
        if (text.includes("已成功")) {
          return "succeeded";
        }
        if (text.includes("失败")) {
          return "failed";
        }
        return "active";
      },
      {
        timeout: 5 * 60 * 1000,
        intervals: [2000, 3000, 5000],
      },
    )
    .toMatch(/succeeded|failed/);

  const first = list.locator("[data-testid^=export-job-]").first();
  const testId = (await first.getAttribute("data-testid")) ?? "";
  const jobId = testId.replace("export-job-", "");
  const text = await first.innerText();
  const status = text.includes("已成功") ? "succeeded" : "failed";
  return { jobId, status };
}

test("User can export HTML animation to video and download when succeeded", async () => {
  test.slow();

  await gotoHtmlAnimationPage();
  await generateAnimation(promptExport);
  await expect(page.getByTestId("animation-preview")).toBeVisible();
  await expect(page.getByTestId("video-export-section")).toBeVisible();

  await selectExportPresets();
  await createExportJob();
  await expect(page.getByText("已创建导出任务")).toBeVisible();

  const { jobId, status } = await waitForTerminalExportJob();

  if (status === "failed") {
    const error = page.getByTestId(`export-job-error-${jobId}`);
    await expect(error).toBeVisible();
    const message = await error.innerText();

    // 缺服务端 Playwright 时允许失败并验证重试会新建任务（不伪装成功）
    await page.getByTestId(`retry-export-${jobId}`).click();
    await expect(page.getByText("已重新排队导出")).toBeVisible();
    await expect(
      page.getByTestId("export-job-list").locator("[data-testid^=export-job-]"),
    ).toHaveCount(2);

    throw new Error(
      `导出失败（未伪装成功）。错误：${message}。请确认 template/app 已执行 npx playwright install chromium，且系统有 ffmpeg。`,
    );
  }

  await expect(page.getByTestId(`download-export-${jobId}`)).toBeVisible();

  // 客户端用 blob 触发下载；断言鉴权下载 API 成功返回视频流
  const [downloadResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes(`/export-jobs/${jobId}/download`) &&
        response.status() === 200,
      { timeout: 60_000 },
    ),
    page.getByTestId(`download-export-${jobId}`).click(),
  ]);
  const contentType = downloadResponse.headers()["content-type"] ?? "";
  expect(contentType).toMatch(/video\//i);
});

test("Video export does not deduct AI credits", async () => {
  // 生成扣 1 点（剩 2）；导出不应再扣。账户页应仍显示 2。
  await page.goto("/account", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/2 credits/i)).toBeVisible();
});

test("User can delete a succeeded export job", async () => {
  test.slow();

  await gotoHtmlAnimationPage();
  await expect(page.getByTestId("video-export-section")).toBeVisible();

  const list = page.getByTestId("export-job-list");
  const succeeded = list.locator("[data-testid^=export-job-]").filter({
    hasText: "已成功",
  });
  await expect(succeeded.first()).toBeVisible();

  const testId =
    (await succeeded.first().getAttribute("data-testid")) ?? "";
  const jobId = testId.replace("export-job-", "");
  const beforeCount = await list.locator("[data-testid^=export-job-]").count();

  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/operations/delete-export-job") &&
        response.status() === 200,
    ),
    page.getByTestId(`delete-export-${jobId}`).click(),
  ]);

  await expect(page.getByText("已删除导出任务")).toBeVisible();
  await expect(list.locator("[data-testid^=export-job-]")).toHaveCount(
    beforeCount - 1,
  );
});

test("Deleting animation record removes its export jobs from the UI", async () => {
  test.slow();

  await gotoHtmlAnimationPage();
  await selectExportPresets();
  await createExportJob();

  const { jobId, status } = await waitForTerminalExportJob();
  if (status !== "succeeded") {
    test.skip(
      true,
      `级联删除用例需要成功导出；当前任务 ${jobId} 失败。请检查 Playwright Chromium / FFmpeg。`,
    );
  }

  const previewTitle = (
    await page.getByTestId("animation-preview-title").innerText()
  ).trim();

  const activeDelete = page
    .getByTestId("animation-record-list")
    .locator("li")
    .filter({ hasText: previewTitle })
    .getByTestId(/delete-animation-/);

  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/operations/delete-animation-record") &&
        response.status() === 200,
    ),
    activeDelete.click(),
  ]);

  await expect(page.getByText("已删除动画记录")).toBeVisible();
  // 无记录记录时导出区不展示
  await expect(page.getByTestId("video-export-section")).toHaveCount(0);
});
