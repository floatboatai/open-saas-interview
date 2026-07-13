import { expect, test } from "@playwright/test";
import {
  acceptAllCookies,
  createRandomUser,
  logUserIn,
  signUserUp,
} from "./utils";

test("user completes a deterministic Animation Agent Run", async ({ page }) => {
  test.setTimeout(60_000);
  const user = createRandomUser();
  await signUserUp({ page, user });
  await logUserIn({ page, user });

  await page.goto("/animations");
  await acceptAllCookies(page);
  await page
    .getByRole("textbox", { name: "Prompt" })
    .fill("Create a neon loader with reduced motion support");
  await page.getByRole("button", { name: "Optimize prompt" }).click();
  await expect(
    page.getByRole("heading", { name: "Prompt review" }),
  ).toBeVisible();
  const candidate = page.getByRole("textbox", { name: "Prompt" });
  await expect(candidate).toHaveValue(/reduced motion/i, { timeout: 20_000 });
  await candidate.fill(
    "Create a neon loader with reduced motion support and a three-second loop",
  );
  await page.getByRole("button", { name: "Optimize again" }).click();
  await expect(
    page.getByRole("button", { name: "Approve and generate" }),
  ).toBeEnabled({ timeout: 20_000 });
  await page.getByRole("button", { name: "Approve and generate" }).click();

  await expect(page.getByText("SUCCEEDED").first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.getByRole("heading", { name: "Execution timeline" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Neon Pulse Loader" }),
  ).toBeVisible();
  await expect(page.locator('iframe[sandbox="allow-scripts"]')).toBeVisible();
  await expect(
    page.getByText("$0.0002 used of $0.1000 reserved"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Refine" }).click();
  const refineDialog = page.getByRole("dialog", { name: "Refine animation" });
  const revisionPrompt = refineDialog.getByRole("textbox", { name: "Prompt" });
  await expect(refineDialog.getByText("Prompt history")).toHaveCount(0);
  await revisionPrompt.fill("Change the animation to blue and slow it down");
  await expect(
    refineDialog.getByRole("button", { name: "Review adjustment" }),
  ).toBeEnabled();
  await refineDialog.getByRole("button", { name: "Optimize" }).click();
  await expect(revisionPrompt).toHaveValue(/responsive sizing/i, {
    timeout: 20_000,
  });
  await refineDialog.getByRole("button", { name: "Review adjustment" }).click();

  await expect(
    page.getByRole("heading", { name: "Blue Slow Pulse Loader" }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("REVISE", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Adjustment instruction")).toBeVisible();

  await page.getByRole("button", { name: "Export video" }).click();
  await page.getByRole("button", { name: "Generate MP4 + WebM" }).click();
  await expect(page.getByRole("button", { name: "MP4" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: "WEBM" })).toBeVisible();
  await page
    .getByRole("dialog", { name: "Export video" })
    .getByRole("button", { name: "Close" })
    .click();

  const versionThread = page
    .getByRole("heading", { name: "Version thread" })
    .locator("xpath=following-sibling::div[1]");
  await versionThread.getByRole("button", { name: /GENERATE/ }).click();
  await expect(
    page.getByRole("heading", { name: "Neon Pulse Loader" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Refine" }).click();
  const branchDialog = page.getByRole("dialog", { name: "Refine animation" });
  await branchDialog
    .getByRole("textbox", { name: "Prompt" })
    .fill("Keep the speed and use a square shape");
  await branchDialog.getByRole("button", { name: "Review adjustment" }).click();
  await expect(
    page.getByRole("heading", { name: "Blue Slow Pulse Loader" }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    versionThread.getByRole("button", { name: /REVISE/ }),
  ).toHaveCount(2);
});
