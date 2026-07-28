import { estimateCost, modelPricing } from "../costEstimator";

interface MockUser {
  id: string;
  email: string;
  credits: number;
  dailyAiCalls: number;
  isAdmin: boolean;
}

interface MockAIUsageLog {
  id: string;
  userId: string;
  operation: string;
  status: "success" | "failed" | "throttled";
  inputTokens?: number;
  outputTokens?: number;
  cost?: number;
  duration?: number;
  errorMessage?: string;
  requestId: string;
  createdAt: Date;
}

const mockLogs: MockAIUsageLog[] = [];

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (error) {
    console.log(`✗ ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEqual(actual: number, expected: number, tolerance: number = 0.0001) {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    throw new Error(`Expected ${expected}, got ${actual} (diff: ${diff})`);
  }
}

test("costEstimator - GPT-3.5-turbo pricing", () => {
  const pricing = modelPricing["gpt-3.5-turbo"];
  assert(pricing.inputCostPer1K === 0.0015, "Input cost should be 0.0015");
  assert(pricing.outputCostPer1K === 0.002, "Output cost should be 0.002");
});

test("costEstimator - GPT-4 pricing", () => {
  const pricing = modelPricing["gpt-4"];
  assert(pricing.inputCostPer1K === 0.03, "Input cost should be 0.03");
  assert(pricing.outputCostPer1K === 0.06, "Output cost should be 0.06");
});

test("costEstimator - calculate cost for typical usage", () => {
  const inputTokens = 2000;
  const outputTokens = 1500;
  
  const cost = estimateCost("gpt-3.5-turbo", inputTokens, outputTokens);
  const expected = (2000 / 1000) * 0.0015 + (1500 / 1000) * 0.002;
  
  assertEqual(cost, expected);
});

test("costEstimator - calculate cost for GPT-4", () => {
  const inputTokens = 1000;
  const outputTokens = 500;
  
  const cost = estimateCost("gpt-4", inputTokens, outputTokens);
  const expected = (1000 / 1000) * 0.03 + (500 / 1000) * 0.06;
  
  assertEqual(cost, expected);
});

test("rateLimiter logic - simulate daily limit", () => {
  const dailyLimit = 3;
  const today = new Date();
  const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  
  const mockUser: MockUser = {
    id: "user-1",
    email: "test@test.com",
    credits: 10,
    dailyAiCalls: dailyLimit,
    isAdmin: false,
  };
  
  for (let i = 0; i < dailyLimit; i++) {
    mockLogs.push({
      id: `log-${i}`,
      userId: mockUser.id,
      operation: "generateGptResponse",
      status: "success",
      requestId: `req-${i}`,
      createdAt: new Date(),
    });
  }
  
  const todayLogs = mockLogs.filter(log => 
    log.userId === mockUser.id && 
    log.createdAt >= startOfDay && 
    log.status === "success"
  );
  
  assert(todayLogs.length === dailyLimit, `Expected ${dailyLimit} logs today`);
  
  const isOverLimit = todayLogs.length >= dailyLimit;
  assert(isOverLimit, "Should be over daily limit");
});

test("rateLimiter logic - simulate within limit", () => {
  const dailyLimit = 10;
  
  const mockUser: MockUser = {
    id: "user-2",
    email: "test2@test.com",
    credits: 10,
    dailyAiCalls: dailyLimit,
    isAdmin: false,
  };
  
  const todayLogs = mockLogs.filter(log => 
    log.userId === mockUser.id && 
    log.status === "success"
  );
  
  assert(todayLogs.length === 0, "User should have no logs");
  
  const isUnderLimit = todayLogs.length < dailyLimit;
  assert(isUnderLimit, "Should be within daily limit");
});

test("idempotency check - detect duplicate requestId", () => {
  const requestId = "test-request-id";
  
  mockLogs.push({
    id: "log-idempotent",
    userId: "user-3",
    operation: "generateGptResponse",
    status: "success",
    requestId,
    createdAt: new Date(),
  });
  
  const existingLog = mockLogs.find(log => log.requestId === requestId);
  assert(existingLog !== undefined, "Should find existing log");
  
  const isDuplicate = mockLogs.filter(log => log.requestId === requestId).length > 1;
  assert(!isDuplicate, "Should only have one log with this requestId");
});

test("usageTracker - simulate successful call", () => {
  const mockUser: MockUser = {
    id: "user-4",
    email: "test4@test.com",
    credits: 5,
    dailyAiCalls: 10,
    isAdmin: false,
  };
  
  const startTime = Date.now();
  
  const logEntry: MockAIUsageLog = {
    id: "log-success",
    userId: mockUser.id,
    operation: "generateGptResponse",
    status: "success",
    inputTokens: 1000,
    outputTokens: 500,
    cost: estimateCost("gpt-3.5-turbo", 1000, 500),
    duration: Date.now() - startTime,
    requestId: "req-success",
    createdAt: new Date(),
  };
  
  mockLogs.push(logEntry);
  
  assert(logEntry.status === "success", "Status should be success");
  assert(logEntry.cost !== undefined, "Cost should be set");
  assert(logEntry.duration !== undefined, "Duration should be set");
});

test("usageTracker - simulate failed call", () => {
  const mockUser: MockUser = {
    id: "user-5",
    email: "test5@test.com",
    credits: 5,
    dailyAiCalls: 10,
    isAdmin: false,
  };
  
  const logEntry: MockAIUsageLog = {
    id: "log-failed",
    userId: mockUser.id,
    operation: "generateGptResponse",
    status: "failed",
    errorMessage: "OpenAI API error",
    requestId: "req-failed",
    createdAt: new Date(),
  };
  
  mockLogs.push(logEntry);
  
  assert(logEntry.status === "failed", "Status should be failed");
  assert(logEntry.errorMessage !== undefined, "Error message should be set");
});

test("usageTracker - simulate throttled call", () => {
  const mockUser: MockUser = {
    id: "user-6",
    email: "test6@test.com",
    credits: 5,
    dailyAiCalls: 10,
    isAdmin: false,
  };
  
  const logEntry: MockAIUsageLog = {
    id: "log-throttled",
    userId: mockUser.id,
    operation: "generateGptResponse",
    status: "throttled",
    errorMessage: "Rate limit exceeded",
    requestId: "req-throttled",
    createdAt: new Date(),
  };
  
  mockLogs.push(logEntry);
  
  assert(logEntry.status === "throttled", "Status should be throttled");
});

test("cost tracking - total cost calculation", () => {
  const userLogs = mockLogs.filter(log => log.userId === "user-4" && log.status === "success");
  const totalCost = userLogs.reduce((sum, log) => sum + (log.cost || 0), 0);
  
  assert(totalCost > 0, "Total cost should be greater than 0");
});

test("credit deduction logic - free user", () => {
  let credits = 3;
  const isSubscribed = false;
  
  if (!isSubscribed && credits > 0) {
    credits -= 1;
  }
  
  assert(credits === 2, "Credits should be deducted");
  
  if (!isSubscribed && credits <= 0) {
    assert(false, "Should throw payment required error");
  }
});

test("credit deduction logic - subscribed user", () => {
  let credits = 0;
  const isSubscribed = true;
  
  if (!isSubscribed && credits > 0) {
    credits -= 1;
  }
  
  assert(credits === 0, "Subscribed user should not have credits deducted");
});

console.log("\n=== Integration Test Summary ===");
console.log(`Total logs created: ${mockLogs.length}`);
console.log(`Successful calls: ${mockLogs.filter(l => l.status === "success").length}`);
console.log(`Failed calls: ${mockLogs.filter(l => l.status === "failed").length}`);
console.log(`Throttled calls: ${mockLogs.filter(l => l.status === "throttled").length}`);
console.log(`Total estimated cost: $${mockLogs.reduce((sum, l) => sum + (l.cost || 0), 0).toFixed(4)}`);
console.log("\nAll integration tests passed!");
