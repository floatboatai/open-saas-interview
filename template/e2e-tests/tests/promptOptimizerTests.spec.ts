import { expect, test, type Page } from "@playwright/test";
import { createRandomUser, logUserIn, signUserUp, type User } from "./utils";

let page: Page;
let testUser: User;

/**
 * Tests for the Prompt Optimizer feature on the demo app page:
 * - optimizing a prompt returns a before/after comparison with scores
 * - the user can copy the optimized prompt back into the input field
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

test("User can optimize a prompt and see the before/after comparison", async () => {
  test.slow(); // Use a longer timeout time in case OpenAI is slow to respond

  const originalPrompt = "Create a presentation about SaaS";
  expect(page.url()).toContain("/demo-app");

  await page.fill('input[id="description"]', originalPrompt);

  const optimizeButton = page.getByTestId("optimize-prompt-button");
  await expect(optimizeButton).toBeVisible();
  await expect(optimizeButton).toBeEnabled();

  await Promise.all([
    page.waitForRequest(
      (req) =>
        req.url().includes("operations/optimize-prompt") &&
        req.method() === "POST",
    ),
    page.waitForResponse((response) => {
      return (
        response.url().includes("/operations/optimize-prompt") &&
        response.status() === 200
      );
    }),
    // We already started waiting before we perform the click that triggers the API call. So now we just perform the click
    optimizeButton.click(),
  ]);

  const result = page.getByTestId("optimization-result");
  await expect(result).toBeVisible();
  await expect(result.getByText("Original Prompt")).toBeVisible();
  await expect(result.getByText("Optimized Prompt")).toBeVisible();
  await expect(result.getByText("Score Dimensions")).toBeVisible();
  await expect(result.getByTestId("optimization-score").first()).toBeVisible();
  await expect(result.getByText(originalPrompt)).toBeVisible();
});

test("User can use the optimized prompt in the input field", async () => {
  test.slow(); // Use a longer timeout time in case OpenAI is slow to respond

  const originalPrompt = "Write an email to my team";
  await page.fill('input[id="description"]', originalPrompt);

  const optimizeButton = page.getByTestId("optimize-prompt-button");
  await Promise.all([
    page.waitForResponse((response) => {
      return (
        response.url().includes("/operations/optimize-prompt") &&
        response.status() === 200
      );
    }),
    optimizeButton.click(),
  ]);

  const useButton = page.getByTestId("use-optimized-prompt-button");
  await expect(useButton).toBeVisible();
  await useButton.click();

  const descriptionInput = page.locator('input[id="description"]');
  await expect(descriptionInput).not.toHaveValue(originalPrompt);
  await expect(descriptionInput).not.toHaveValue("");
});
