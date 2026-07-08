import { expect, test, type Page } from "@playwright/test";
import {
  createRandomUser,
  logUserIn,
  makeStripePayment,
  signUserUp,
  type User,
} from "./utils";

let page: Page;
let testUser: User;

/**
 * Each user is given 3 credits for free on signup. This will allow them to call the OpenAI API 3 times.
 * After that, if they haven't paid, they will not be able to generate a schedule.
 * In this test file, we run all tests sequentially so that we use up the user's first 3 credits
 * and the 4th generation should fail. We can then test stripe payments and the ability to generate a schedule after payment.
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

const task1 = "Create presentation on SaaS";
const task2 = "Build SaaS app draft";
const scheduleRequestHours = [8, 9, 10];

test("User can make 3 AI schedule generations", async () => {
  test.slow(); // Use a longer timeout time in case OpenAI is slow to respond

  expect(page.url()).toContain("/demo-app");
  await page.fill('input[id="description"]', task1);
  await page.click('button:has-text("Add task")');
  await expect(page.getByText(task1)).toBeVisible();
  await page.fill('input[id="description"]', task2);
  await page.click('button:has-text("Add task")');
  await expect(page.getByText(task2)).toBeVisible();

  for (let i = 0; i < 3; i++) {
    const generateScheduleButton = page.getByTestId("generate-schedule-button");
    await expect(generateScheduleButton).toBeVisible();
    await page.fill('input[id="time"]', String(scheduleRequestHours[i]));

    await Promise.all([
      page.waitForRequest(
        (req) =>
          req.url().includes("operations/generate-gpt-response") &&
          req.method() === "POST",
      ),
      page.waitForResponse((response) => {
        return (
          response.url().includes("/operations/generate-gpt-response") &&
          response.status() === 200
        );
      }),
      // We already started waiting before we perform the click that triggers the API calls. So now we just perform the click
      generateScheduleButton.click(),
    ]);

    const schedule = page.getByTestId("schedule");
    expect(schedule).toContainText(task1, { ignoreCase: true });
    expect(schedule).toContainText(task2, { ignoreCase: true });
  }
});

test("AI schedule generation fails on 4th attempt", async () => {
  test.slow(); // Use a longer timeout time in case OpenAI is slow to respond

  await page.reload();
  const timeInput = page.locator('input[id="time"]');
  await expect(timeInput).toBeVisible();
  await timeInput.fill("11");

  const generateScheduleButton = page.getByTestId("generate-schedule-button");
  await expect(generateScheduleButton).toBeVisible();

  await Promise.all([
    page.waitForRequest(
      (req) =>
        req.url().includes("operations/generate-gpt-response") &&
        req.method() === "POST",
    ),
    page.waitForResponse((response) => {
      // expect the response to be 402 "PAYMENT_REQUIRED"
      return (
        response.url().includes("/operations/generate-gpt-response") &&
        response.status() === 402
      );
    }),
    // We already started waiting before we perform the click that triggers the API calls. So now we just perform the click
    generateScheduleButton.click(),
  ]);

  const schedule = page.getByTestId("schedule");
  expect(schedule).not.toContainText(task1, { ignoreCase: true });
  expect(schedule).not.toContainText(task2, { ignoreCase: true });
});

test("Make test payment with Stripe for hobby plan", async () => {
  const planId = "hobby";
  await makeStripePayment({ test, page, planId });
});

test("User should be able to generate another schedule after payment", async () => {
  await page.goto("/demo-app");

  const generateScheduleButton = page.getByTestId("generate-schedule-button");
  await expect(generateScheduleButton).toBeVisible();

  await Promise.all([
    page
      .waitForRequest(
        (req) =>
          req.url().includes("operations/generate-gpt-response") &&
          req.method() === "POST",
      )
      .catch((err) => console.error(err.message)),
    page
      .waitForResponse((response) => {
        if (
          response.url().includes("/operations/generate-gpt-response") &&
          response.status() === 200
        ) {
          return true;
        }
        return false;
      })
      .catch((err) => console.error(err.message)),
    // We already started waiting before we perform the click that triggers the API calls. So now we just perform the click
    generateScheduleButton.click(),
  ]);

  const schedule = page.getByTestId("schedule");
  expect(schedule).toContainText(task1, { ignoreCase: true });
  expect(schedule).toContainText(task2, { ignoreCase: true });
});

/**
 * AI Cost and Abuse Control Tests
 *
 * Tests duplicate prevention, rate limiting, and concurrency lock features.
 * Uses a separate user with serial mode to ensure tests execute in order.
 */
test.describe("AI Cost and Abuse Control", () => {
  test.describe.configure({ mode: "serial" });

  let abusePage: Page;
  let abuseUser: User;

  // These tests assume the app is started with AI_MOCK_MODE=true,
  // AI_MOCK_DELAY_MS=5000, and AI_RATE_LIMIT_MAX_ATTEMPTS=5.
  const MOCK_DELAY_MS = 5000;
  const RATE_LIMIT_MAX_ATTEMPTS = 5;

  const dedupTask1 = "Write unit tests";
  const dedupTask2 = "Review PR feedback";
  const dedupHours = 6;

  test.beforeAll(async ({ browser }) => {
    abusePage = await browser.newPage();
    abuseUser = createRandomUser();
    await signUserUp({ page: abusePage, user: abuseUser });
    await logUserIn({ page: abusePage, user: abuseUser });

    // Add tasks needed for the tests
    await abusePage.fill('input[id="description"]', dedupTask1);
    await abusePage.click('button:has-text("Add task")');
    await expect(abusePage.getByText(dedupTask1)).toBeVisible();
    await abusePage.fill('input[id="description"]', dedupTask2);
    await abusePage.click('button:has-text("Add task")');
    await expect(abusePage.getByText(dedupTask2)).toBeVisible();
    await abusePage.fill('input[id="time"]', String(dedupHours));
  });

  test.afterAll(async () => {
    await abusePage.close();
  });

  test("Duplicate prevention: same request within window returns cached result", async () => {
    test.slow();

    const generateScheduleButton = abusePage.getByTestId(
      "generate-schedule-button",
    );
    await expect(generateScheduleButton).toBeVisible();

    // First call - should succeed and hit OpenAI
    await Promise.all([
      abusePage.waitForRequest(
        (req) =>
          req.url().includes("operations/generate-gpt-response") &&
          req.method() === "POST",
      ),
      abusePage.waitForResponse((response) => {
        return (
          response.url().includes("/operations/generate-gpt-response") &&
          response.status() === 200
        );
      }),
      generateScheduleButton.click(),
    ]);

    const schedule = abusePage.getByTestId("schedule");
    await expect(schedule).toContainText(dedupTask1, { ignoreCase: true });
    await expect(schedule).toContainText(dedupTask2, { ignoreCase: true });

    // Second call with same parameters - should return cached result (status 200, reused)
    // without consuming additional credits
    await Promise.all([
      abusePage.waitForRequest(
        (req) =>
          req.url().includes("operations/generate-gpt-response") &&
          req.method() === "POST",
      ),
      abusePage.waitForResponse((response) => {
        return (
          response.url().includes("/operations/generate-gpt-response") &&
          response.status() === 200
        );
      }),
      generateScheduleButton.click(),
    ]);

    // The second call should also return a valid schedule (same cached content)
    await expect(schedule).toContainText(dedupTask1, { ignoreCase: true });
    await expect(schedule).toContainText(dedupTask2, { ignoreCase: true });
  });

  test("Rate limiting: exceeding max attempts returns 429", async ({
    browser,
  }) => {
    test.slow();

    const rateLimitPage = await browser.newPage();
    const rateLimitUser = createRandomUser();

    try {
      await signUserUp({ page: rateLimitPage, user: rateLimitUser });
      await logUserIn({ page: rateLimitPage, user: rateLimitUser });
      await makeStripePayment({
        test,
        page: rateLimitPage,
        planId: "hobby",
      });

      await rateLimitPage.goto("/demo-app");
      await rateLimitPage.fill('input[id="description"]', "Rate limit task A");
      await rateLimitPage.click('button:has-text("Add task")');
      await expect(rateLimitPage.getByText("Rate limit task A")).toBeVisible();
      await rateLimitPage.fill('input[id="description"]', "Rate limit task B");
      await rateLimitPage.click('button:has-text("Add task")');
      await expect(rateLimitPage.getByText("Rate limit task B")).toBeVisible();

      const timeInput = rateLimitPage.locator('input[id="time"]');
      await expect(timeInput).toBeVisible();

      const generateScheduleButton = rateLimitPage.getByTestId(
        "generate-schedule-button",
      );
      await expect(generateScheduleButton).toBeVisible();

      // Rate limiting counts only real AI attempts. Reused responses do not count,
      // so every attempt below uses a unique hour value to force a real call.
      for (let i = 0; i < RATE_LIMIT_MAX_ATTEMPTS; i++) {
        await timeInput.fill(String(dedupHours + i + 1));

        await Promise.all([
          rateLimitPage.waitForRequest(
            (req) =>
              req.url().includes("operations/generate-gpt-response") &&
              req.method() === "POST",
          ),
          rateLimitPage.waitForResponse((response) => {
            return (
              response.url().includes("/operations/generate-gpt-response") &&
              response.status() === 200
            );
          }),
          generateScheduleButton.click(),
        ]);
      }

      await timeInput.fill(String(dedupHours + RATE_LIMIT_MAX_ATTEMPTS + 1));

      await Promise.all([
        rateLimitPage.waitForRequest(
          (req) =>
            req.url().includes("operations/generate-gpt-response") &&
            req.method() === "POST",
        ),
        rateLimitPage.waitForResponse((response) => {
          return (
            response.url().includes("/operations/generate-gpt-response") &&
            response.status() === 429
          );
        }),
        generateScheduleButton.click(),
      ]);
    } finally {
      await rateLimitPage.close();
    }
  });

  test.describe("Concurrency lock: simultaneous requests trigger 409", () => {
    test.describe.configure({ mode: "serial" });

    test("Concurrency lock", async ({ browser }) => {
      test.slow();

      // Use a fresh user to avoid interference from previous rate limit / credit tests
      const lockUser = createRandomUser();

      // Open two pages with the same user, both logged in
      const ctx1 = await browser.newContext();
      const page1 = await ctx1.newPage();
      await signUserUp({ page: page1, user: lockUser });
      await logUserIn({ page: page1, user: lockUser });

      const ctx2 = await browser.newContext();
      const page2 = await ctx2.newPage();
      await logUserIn({ page: page2, user: lockUser });

      // Add tasks on page1
      await page1.fill('input[id="description"]', "Task A for lock test");
      await page1.click('button:has-text("Add task")');
      await expect(page1.getByText("Task A for lock test")).toBeVisible();
      await page1.fill('input[id="description"]', "Task B for lock test");
      await page1.click('button:has-text("Add task")');
      await expect(page1.getByText("Task B for lock test")).toBeVisible();
      await page1.fill('input[id="time"]', "4");

      // Navigate page2 to demo-app so it has tasks loaded
      await page2.goto("/demo-app");
      await page2.waitForSelector('[data-testid="generate-schedule-button"]');

      const btn1 = page1.getByTestId("generate-schedule-button");
      const btn2 = page2.getByTestId("generate-schedule-button");
      await expect(btn1).toBeVisible();
      await expect(btn2).toBeVisible();

      // Collect response statuses from both pages
      const responseStatuses: number[] = [];
      const responsePromise = new Promise<void>((resolve) => {
        const onResponse = (response: any) => {
          if (response.url().includes("/operations/generate-gpt-response")) {
            responseStatuses.push(response.status());
            if (responseStatuses.length >= 2) resolve();
          }
        };
        page1.on("response", onResponse);
        page2.on("response", onResponse);
      });

      // Click both buttons at the same time to trigger true concurrent requests
      await Promise.all([btn1.click(), btn2.click()]);

      // Wait for both responses with a timeout
      const timeout = new Promise<void>((resolve) =>
        setTimeout(resolve, MOCK_DELAY_MS * 2 + 10000),
      );
      await Promise.race([responsePromise, timeout]);

      // One should succeed (200) and one should be rejected (409)
      expect(responseStatuses).toContain(200);
      expect(responseStatuses).toContain(409);

      // The schedule on page1 should contain the tasks from the successful call
      const schedule = page1.getByTestId("schedule");
      await expect(schedule).toContainText("Task A for lock test", {
        ignoreCase: true,
      });
      await expect(schedule).toContainText("Task B for lock test", {
        ignoreCase: true,
      });

      await ctx1.close();
      await ctx2.close();
    });
  });
});
