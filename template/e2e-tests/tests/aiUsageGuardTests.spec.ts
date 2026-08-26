import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { createRandomUser, logUserIn, signUserUp, type User } from "./utils";

/**
 * End-to-end coverage for the AI usage guard.
 *
 * These drive the operation endpoint directly rather than the button, because
 * the UI disables the button while a request is in flight — which is exactly the
 * client-side protection an abusive caller would skip. The point of the guard is
 * that the server holds the line on its own.
 *
 * These require a working OPENAI_API_KEY: the guard's decisions are immediate,
 * but the calls it admits are real, so a suite run costs real credits and real
 * money. They are not part of the default CI run for that reason.
 */

const API_URL = process.env.REACT_APP_API_URL ?? "http://localhost:3001";
const GENERATE_ENDPOINT = `${API_URL}/operations/generate-gpt-response`;

let page: Page;
let testUser: User;
let sessionId: string;

// Serial: every test in this file spends from the same user's credit balance.
test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  testUser = createRandomUser();
  await signUserUp({ page, user: testUser });
  await logUserIn({ page, user: testUser });

  const storedSessionId = await page.evaluate(() =>
    localStorage.getItem("wasp:sessionId"),
  );
  expect(storedSessionId, "expected a session after logging in").toBeTruthy();
  sessionId = storedSessionId!;

  // The schedule generator needs at least one task to plan.
  await page.fill('input[id="description"]', "Ship the usage guard");
  await page.click('button:has-text("Add task")');
  await expect(page.getByText("Ship the usage guard")).toBeVisible();
});

test.afterAll(async () => {
  await page.close();
});

function generateSchedule(options: {
  idempotencyKey: string;
  hours?: number;
}): Promise<APIResponse> {
  return page.request.post(GENERATE_ENDPOINT, {
    headers: {
      Authorization: `Bearer ${sessionId}`,
      "Content-Type": "application/json",
    },
    // Wasp operation endpoints speak SuperJSON, so the arguments go inside a
    // `json` envelope. A bare object is parsed as `undefined` arguments and the
    // operation rejects it before the guard is ever reached.
    data: {
      json: {
        hours: options.hours ?? 8,
        idempotencyKey: options.idempotencyKey,
      },
    },
    // OpenAI can be slow; the guard's own decisions are immediate.
    timeout: 60_000,
  });
}

/**
 * Unwrap a SuperJSON response envelope.
 *
 * Successful operation responses are wrapped in `{ json, meta }`; error
 * responses from `HttpError` are plain. Accepting both keeps the assertions
 * readable without asserting which shape a given status code produces.
 */
function unwrap(body: unknown): any {
  if (body !== null && typeof body === "object" && "json" in body) {
    return (body as { json: unknown }).json;
  }
  return body;
}

async function readCredits(): Promise<number> {
  await page.goto("/account");
  const creditsText = await page
    .getByText(/\d+ credits/)
    .first()
    .textContent();
  const match = creditsText?.match(/(\d+) credits/);
  expect(match, `could not read credits from "${creditsText}"`).toBeTruthy();
  return Number(match![1]);
}

test.describe("AI usage guard", () => {
  test("a retried request with the same idempotency key is not charged twice", async () => {
    test.slow(); // Two round trips to OpenAI in the worst case.

    const creditsBefore = await readCredits();
    const idempotencyKey = `e2e-retry-${Date.now()}`;

    const first = await generateSchedule({ idempotencyKey });
    expect(first.status()).toBe(200);

    // Same key again: this is a retry of one logical call, not a second call.
    const second = await generateSchedule({ idempotencyKey });
    expect(second.status()).toBe(200);

    // The replay must be byte-identical — that is what makes it a replay rather
    // than a second, differently-worded answer.
    expect(unwrap(await second.json())).toEqual(unwrap(await first.json()));
    expect(await readCredits()).toBe(creditsBefore - 1);
  });

  test("two concurrent requests sharing an idempotency key produce one call", async () => {
    test.slow();

    const creditsBefore = await readCredits();
    const idempotencyKey = `e2e-concurrent-${Date.now()}`;

    const [first, second] = await Promise.all([
      generateSchedule({ idempotencyKey }),
      generateSchedule({ idempotencyKey }),
    ]);

    const statuses = [first.status(), second.status()].sort();
    // One wins the insert on (userId, idempotencyKey); the loser is told the
    // work is already in flight rather than starting a second paid call.
    expect(statuses).toEqual([200, 409]);
    expect(await readCredits()).toBe(creditsBefore - 1);
  });

  test("a rate limited request explains itself and says when to retry", async () => {
    // Push distinct requests until the limiter bites. The free tier allows 5 per
    // minute, and refused attempts count too, so this terminates well inside the
    // cap — but loop rather than hard-coding a count, since earlier tests in this
    // file have already put some requests into the same window.
    const MAX_ATTEMPTS = 12;
    let refused: APIResponse | undefined;

    for (let index = 0; index < MAX_ATTEMPTS && !refused; index++) {
      const response = await generateSchedule({
        idempotencyKey: `e2e-burst-${Date.now()}-${index}`,
        // Vary the hours so content deduplication does not absorb these.
        hours: 1 + index,
      });
      if (response.status() === 429) {
        refused = response;
      }
    }

    expect(
      refused,
      `expected a 429 within ${MAX_ATTEMPTS} rapid requests on the free tier`,
    ).toBeTruthy();

    const body = unwrap(await refused!.json());
    // The reason is what lets a client tell "slow down" from "you have run out",
    // and the delay is what lets it show a countdown instead of a shrug.
    expect(body.data?.rejectionReason).toBeTruthy();
    expect(body.data?.retryAfterInSeconds).toBeGreaterThan(0);
  });
});
