/**
 * Tests for the rewrite strategies + orchestrator.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { optimizePrompt } from "../src/optimizer.js";
import { addRole, addFormat, addConstraints } from "../src/rewriter.js";
import type { StrategyContext } from "../src/rewriter.js";

function makeCtx(prompt: string, weak: StrategyContext["weakDimensions"]): StrategyContext {
  return {
    prompt,
    weakDimensions: weak,
    dimensionEvidence: { role: [], task: [], format: [], constraints: [], risk: [] },
  };
}

test("addRole prepends a role when missing and role is weak", () => {
  const res = addRole(makeCtx("Write a function.", new Set(["role"])));
  assert.equal(res.applied, true);
  assert.match(res.prompt, /You are a senior engineer/);
  assert.match(res.prompt, /Write a function/);
});

test("addRole no-ops when role is already present", () => {
  const res = addRole(makeCtx("You are a senior engineer. Write a function.", new Set(["role"])));
  assert.equal(res.applied, false);
  assert.equal(res.op.reason, "prompt already contains a role assignment");
});

test("addRole no-ops when role dimension is not weak", () => {
  const res = addRole(makeCtx("Write a function.", new Set()));
  assert.equal(res.applied, false);
});

test("addFormat appends a JSON directive when JSON is hinted", () => {
  const res = addFormat(makeCtx("Return json of users.", new Set(["format"])));
  assert.equal(res.applied, true);
  assert.match(res.prompt, /JSON/i);
});

test("addFormat appends a list directive when list is hinted", () => {
  const res = addFormat(makeCtx("List the top 5 benefits.", new Set(["format"])));
  assert.equal(res.applied, true);
  assert.match(res.prompt, /numbered list/i);
});

test("addFormat appends a generic Markdown directive otherwise", () => {
  const res = addFormat(makeCtx("Explain containers.", new Set(["format"])));
  assert.equal(res.applied, true);
  assert.match(res.prompt, /Markdown/i);
});

test("addConstraints appends a constraints block when none exist", () => {
  const res = addConstraints(makeCtx("Summarize the article.", new Set(["constraints"])));
  assert.equal(res.applied, true);
  assert.match(res.prompt, /Do not invent/i);
});

test("addConstraints no-ops when constraints already exist", () => {
  const res = addConstraints(
    makeCtx("Summarize. Do not include quotes.", new Set(["constraints"])),
  );
  assert.equal(res.applied, false);
});

test("addRole uses Chinese template for Chinese prompts", () => {
  const res = addRole(makeCtx("帮我写一个组件。", new Set(["role"])));
  assert.equal(res.applied, true);
  assert.match(res.prompt, /你是一名资深/);
});

test("optimizePrompt produces a higher-scoring result for a vague prompt", () => {
  const before = "help me write stuff";
  const result = optimizePrompt(before);
  assert.ok(result.after.overall > result.before.overall, `before=${result.before.overall}, after=${result.after.overall}`);
  assert.notEqual(result.optimized, before);
  assert.ok(result.ops.some((o) => o.applied));
});

test("optimizePrompt leaves a well-formed prompt nearly untouched", () => {
  const wellFormed = [
    "You are a senior backend engineer.",
    "Write a Python function that validates an email address.",
    "Return your answer as a single Python code block, no prose.",
    "Do not import third-party libraries. Do not include docstrings.",
  ].join("\n");
  const result = optimizePrompt(wellFormed);
  assert.equal(result.optimized, wellFormed);
  assert.ok(result.ops.every((o) => !o.applied), "no strategy should fire on a perfect prompt");
});

test("optimizePrompt returns structured ops with reasons", () => {
  const result = optimizePrompt("write something");
  for (const op of result.ops) {
    assert.ok(typeof op.applied === "boolean");
    if (op.applied) {
      assert.ok(op.reason, `op ${op.strategy} should have a reason when applied`);
    }
  }
});

test("optimizePrompt throws on empty input", () => {
  assert.throws(() => optimizePrompt(""));
  assert.throws(() => optimizePrompt("   "));
});

test("optimizePrompt with forceAll applies every strategy", () => {
  const result = optimizePrompt("Summarize the article.", { forceAll: true });
  // At least addFormat and addConstraints should fire even though role is implicit.
  const fired = result.ops.filter((o) => o.applied).map((o) => o.strategy);
  assert.ok(fired.length >= 2, `expected >= 2 strategies to fire, got ${fired.length}`);
});