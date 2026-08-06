import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "../../app/node_modules/@prisma/client/index.js";
import { createRandomUser, signUserUp } from "./utils";

const OPERATION_PATH = "/operations/generate-gpt-response";
const FAKE_OPENAI_CONTROL = "http://127.0.0.1:4010";
const db = new PrismaClient({
  datasources: {
    db: {
      url:
        process.env.AI_E2E_DATABASE_URL ??
        "postgresql://ai_test:ai_test_password@127.0.0.1:55433/awai_e2e_ai_control_test?schema=public",
    },
  },
});

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const readiness = await request.get(
    "http://127.0.0.1:3001/internal/ai-readiness",
  );
  expect(await readiness.json()).toMatchObject({
    ready: true,
    reason: "READY",
    aiOperationsEnabled: true,
    databaseSafetyContractReady: true,
  });
});

test.beforeEach(async ({ request }) => {
  const reset = await request.post(`${FAKE_OPENAI_CONTROL}/__control/reset`);
  expect(reset.ok()).toBeTruthy();
});

test.afterAll(async () => {
  await db.$disconnect();
});

test("terminal Provider failure rotates the key; success replay and conflict do not redispatch", async ({
  page,
  request,
}) => {
  await createAuthenticatedScheduler(page, "E2E task");
  await setFakeMode(request, "disconnect");

  const failed = await generateThroughUi(page, 503);
  await expect(page.getByText("Error").last()).toBeVisible();

  await setFakeMode(request, "success");
  const succeeded = await generateThroughUi(page, 200);
  await expect(page.getByText("Deterministic E2E task")).toBeVisible();

  const failedKey = idempotencyKeyFromOperationResponse(failed);
  const succeededKey = idempotencyKeyFromOperationResponse(succeeded);
  expect(succeededKey).not.toBe(failedKey);

  const replay = await callOperation(
    page,
    serializedOperationBody(succeededKey, 8),
  );
  expect(replay.status).toBe(200);

  const conflict = await callOperation(
    page,
    serializedOperationBody(succeededKey, 9),
  );
  expect(conflict.status).toBe(409);
  expect(nestedErrorCode(conflict.body)).toBe("IDEMPOTENCY_KEY_REUSED");

  await expectFakeDispatches(request, 2);
});

test("attempt flood is bounded independently from Provider dispatches", async ({
  page,
  request,
}) => {
  await createAuthenticatedScheduler(page, "Flood task");
  const first = await generateThroughUi(page, 200);
  const body = serializedOperationBody(
    idempotencyKeyFromOperationResponse(first),
    8,
  );

  for (let attempt = 2; attempt <= 5; attempt += 1) {
    expect((await callOperation(page, body)).status).toBe(200);
  }
  const limited = await callOperation(page, body);
  expect(limited.status).toBe(429);
  expect(nestedErrorCode(limited.body)).toBe("AI_ATTEMPT_RATE_LIMITED");
  await expectFakeDispatches(request, 1);
});

test("credit rejection retains the same user-intent key without Provider cost", async ({
  page,
  request,
}) => {
  const user = await createAuthenticatedScheduler(page, "Credit task");

  await generateThroughUi(page, 200);
  await generateThroughUi(page, 200);
  await generateThroughUi(page, 200);
  await generateThroughUi(page, 402);
  const firstRejectedKey = await latestAttemptKey(user.email);
  await generateThroughUi(page, 402);
  const secondRejectedKey = await latestAttemptKey(user.email);

  expect(secondRejectedKey).toBe(firstRejectedKey);
  await expectFakeDispatches(request, 3);
});

test("oversized execution snapshots return 422 and retain the retry key", async ({
  page,
  request,
}) => {
  const user = await createAuthenticatedScheduler(
    page,
    "This task description is intentionally longer than forty characters",
  );

  await generateThroughUi(page, 422);
  const firstRejectedKey = await latestAttemptKey(user.email);
  await generateThroughUi(page, 422);
  const secondRejectedKey = await latestAttemptKey(user.email);
  expect(secondRejectedKey).toBe(firstRejectedKey);
  await expectFakeDispatches(request, 0);
});

async function createAuthenticatedScheduler(page: Page, description: string) {
  const user = createRandomUser();
  await signUserUp({ page, user });
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.fill('input[name="email"]', user.email);
  await page.fill('input[name="password"]', user.password!);
  const loginResponse = page.waitForResponse(
    (response) => response.url().includes("login") && response.status() === 200,
  );
  await page.click('button:has-text("Log in")');
  await loginResponse;
  // Wasp persists the session before navigation; navigating explicitly avoids
  // coupling this contract test to router redirect timing.
  await page.goto("/demo-app", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/demo-app$/);
  await page.fill('input[id="description"]', description);
  await page.click('button:has-text("Add task")');
  await expect(page.getByText(description)).toBeVisible();
  return user;
}

async function generateThroughUi(
  page: Page,
  expectedStatus: number,
): Promise<unknown> {
  const responsePromise = page.waitForResponse(
    (candidate) =>
      candidate.url().includes(OPERATION_PATH) &&
      candidate.status() === expectedStatus,
  );
  await page.getByTestId("generate-schedule-button").click();
  const response = await responsePromise;
  await expect(page.getByTestId("generate-schedule-button")).toBeEnabled();
  return response.json();
}

function idempotencyKeyFromOperationResponse(body: unknown): string {
  expect(body).toBeTruthy();
  const record = body as {
    json?: { idempotencyKey?: unknown };
    data?: { idempotencyKey?: unknown };
  };
  const key = record.json?.idempotencyKey ?? record.data?.idempotencyKey;
  expect(key).toEqual(expect.any(String));
  return key as string;
}

function serializedOperationBody(idempotencyKey: string, hours: number) {
  return JSON.stringify({ json: { hours, idempotencyKey } });
}

async function latestAttemptKey(email: string): Promise<string> {
  const user = await db.user.findFirstOrThrow({
    where: { email },
    select: { id: true },
  });
  const attempt = await db.aiInvocationAttempt.findFirstOrThrow({
    where: { userId: user.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { idempotencyKey: true },
  });
  return attempt.idempotencyKey;
}

async function callOperation(page: Page, body: string) {
  return page.evaluate(
    async ({ body, operationPath }) => {
      const rawSessionId = localStorage.getItem("wasp:sessionId");
      if (!rawSessionId) throw new Error("Wasp session is missing");
      const sessionId = JSON.parse(rawSessionId);
      const response = await fetch(`http://127.0.0.1:3001${operationPath}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sessionId}`,
          "Content-Type": "application/json",
        },
        body,
      });
      return { status: response.status, body: await response.json() };
    },
    { body, operationPath: OPERATION_PATH },
  );
}

function nestedErrorCode(body: unknown): unknown {
  if (!body || typeof body !== "object") return undefined;
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== "object") return undefined;
  return (data as { code?: unknown }).code;
}

async function setFakeMode(
  request: import("@playwright/test").APIRequestContext,
  mode: "success" | "disconnect",
) {
  const response = await request.post(`${FAKE_OPENAI_CONTROL}/__control/mode`, {
    data: { mode },
  });
  expect(response.ok()).toBeTruthy();
}

async function expectFakeDispatches(
  request: import("@playwright/test").APIRequestContext,
  expected: number,
) {
  const response = await request.get(`${FAKE_OPENAI_CONTROL}/__control/stats`);
  expect(await response.json()).toMatchObject({ dispatchCount: expected });
}
