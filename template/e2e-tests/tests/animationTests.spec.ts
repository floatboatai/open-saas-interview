import { expect, test, type Page } from "@playwright/test";
import { createRandomUser, logUserIn, signUserUp, type User } from "./utils";

let page: Page;
let testUser: User;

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

const prompt = "A bouncing red ball on a dark background";

test("User can generate and preview an HTML animation", async () => {
  test.slow(); // OpenAI can be slow to respond

  await page.goto("/animation");

  const generateButton = page.getByTestId("generate-animation-button");
  await expect(generateButton).toBeVisible();

  await page.fill('textarea[id="animation-prompt"]', prompt);
  await expect(generateButton).toBeEnabled();

  await Promise.all([
    page.waitForRequest(
      (req) =>
        req.url().includes("operations/generate-html-animation") &&
        req.method() === "POST",
    ),
    page.waitForResponse((response) => {
      return (
        response.url().includes("/operations/generate-html-animation") &&
        response.status() === 200
      );
    }),
    generateButton.click(),
  ]);

  // The generated animation is rendered in a sandboxed iframe.
  await expect(page.getByTestId("animation-preview")).toBeVisible();

  // The prompt is recorded in the history list.
  await expect(page.getByText(prompt)).toBeVisible();
});
