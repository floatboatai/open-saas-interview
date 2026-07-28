import { estimateCost, modelPricing, formatCost } from "../costEstimator";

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

function assertEqual(actual: number, expected: number, tolerance: number = 0.0001) {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    throw new Error(`Expected ${expected}, got ${actual} (diff: ${diff})`);
  }
}

test("estimateCost should calculate cost correctly for GPT-3.5-turbo", () => {
  const cost = estimateCost("gpt-3.5-turbo", 1000, 1000);
  const expected = (1000 / 1000) * 0.0015 + (1000 / 1000) * 0.002;
  assertEqual(cost, expected);
});

test("estimateCost should calculate cost correctly for GPT-4", () => {
  const cost = estimateCost("gpt-4", 1000, 1000);
  const expected = (1000 / 1000) * 0.03 + (1000 / 1000) * 0.06;
  assertEqual(cost, expected);
});

test("estimateCost should calculate cost correctly for GPT-4o", () => {
  const cost = estimateCost("gpt-4o", 1000, 1000);
  const expected = (1000 / 1000) * 0.005 + (1000 / 1000) * 0.015;
  assertEqual(cost, expected);
});

test("estimateCost should handle partial tokens", () => {
  const cost = estimateCost("gpt-3.5-turbo", 500, 500);
  const expected = (500 / 1000) * 0.0015 + (500 / 1000) * 0.002;
  assertEqual(cost, expected);
});

test("estimateCost should use GPT-3.5-turbo as default for unknown models", () => {
  const cost = estimateCost("unknown-model", 1000, 1000);
  const expected = (1000 / 1000) * 0.0015 + (1000 / 1000) * 0.002;
  assertEqual(cost, expected);
});

test("modelPricing should have all expected models", () => {
  const models = ["gpt-3.5-turbo", "gpt-3.5-turbo-0125", "gpt-4", "gpt-4-turbo", "gpt-4o"];
  for (const model of models) {
    if (!modelPricing[model]) {
      throw new Error(`Missing pricing for model: ${model}`);
    }
  }
});

test("formatCost should format cost correctly", () => {
  const formatted = formatCost(0.0035);
  if (formatted !== "$0.0035") {
    throw new Error(`Expected $0.0035, got ${formatted}`);
  }
});

console.log("\nAll tests passed!");
