import { expect, test, type Page } from "@playwright/test";
import { createRandomUser, logUserIn, signUserUp, type User } from "./utils";

let page: Page;
let testUser: User;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  page = await browser.newPage();
  testUser = createRandomUser();
  await signUserUp({ page, user: testUser });
  await logUserIn({ page, user: testUser });
});

test.afterEach(async () => {
  await page.unroute("**/operations/generate-gpt-response");
});

test.afterAll(async () => {
  await page?.close();
});

async function addTask(page: Page, description: string) {
  await page.fill('input[id="description"]', description);
  await page.click('button:has-text("Add task")');
  await expect(page.getByText(description)).toBeVisible();
}

async function mockGenerateScheduleFailure({
  page,
  status,
  message,
}: {
  page: Page;
  status: 409 | 429;
  message: string;
}) {
  await page.route("**/operations/generate-gpt-response", async (route) => {
    await route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify({ message }),
    });
  });
}

async function clickGenerateSchedule(page: Page) {
  await Promise.all([
    page.waitForRequest(
      (req) =>
        req.url().includes("operations/generate-gpt-response") &&
        req.method() === "POST",
    ),
    page.waitForResponse(
      (response) =>
        response.url().includes("/operations/generate-gpt-response") &&
        [409, 429].includes(response.status()),
    ),
    page.getByTestId("generate-schedule-button").click(),
  ]);
}

test("shows a duplicate request message when the AI request is already running", async () => {
  await page.goto("/demo-app");
  await addTask(page, "Prepare AI usage control review");
  await mockGenerateScheduleFailure({
    page,
    status: 409,
    message: "An identical AI request is already running.",
  });

  await clickGenerateSchedule(page);

  await expect(
    page.getByText("Request already running", { exact: true }).first(),
  ).toBeVisible();
});

test("shows a rate limit message when the AI request window is exceeded", async () => {
  await page.goto("/demo-app");
  await mockGenerateScheduleFailure({
    page,
    status: 429,
    message: "Too many AI requests. Please try again later.",
  });

  await clickGenerateSchedule(page);

  await expect(
    page.getByText("Too many AI requests", { exact: true }).first(),
  ).toBeVisible();
});
