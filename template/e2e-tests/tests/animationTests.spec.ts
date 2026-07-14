import { expect, test } from "@playwright/test";
import { logUserIn, signUserUp } from "./utils";

const user = {
  email: `animator-${Date.now()}@test.com`,
  password: "password123",
};

test.describe.serial("AI Animator", () => {
  test.beforeEach(async ({ page }) => {
    await signUserUp({ page, user });
    await logUserIn({ page, user });
  });

  test("creates a sandboxed preview with playback controls", async ({
    page,
  }) => {
    test.skip(
      process.env.AI_ANIMATION_MOCK_MODE !== "true",
      "Set AI_ANIMATION_MOCK_MODE=true for deterministic animation E2E tests",
    );
    await page.goto("/animations/new");
    await page
      .getByLabel("Prompt")
      .fill("Create an elegant luminous orb product reveal with clear text.");
    await page.getByRole("button", { name: "Generate animation" }).click();
    await page.waitForURL("**/animations/**", { timeout: 30000 });
    await expect(page.getByTitle(/preview/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Pause" })).toBeEnabled();
    await page.getByRole("button", { name: "Pause" }).click();
    await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Replay" }).click();
  });
});
