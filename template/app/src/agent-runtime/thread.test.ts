import { describe, expect, it } from "vitest";
import type { AgentRunSummary } from "./contracts";
import { buildAgentRunThreadTree } from "./thread";

/** Creates a minimal run summary for lineage ordering tests. */
function createRun(
  id: string,
  parentRunId: string | null,
  createdAt: string,
): AgentRunSummary {
  return {
    id,
    parentRunId,
    mode: parentRunId ? "REVISE" : "GENERATE",
    threadId: "00000000-0000-4000-8000-000000000001",
    status: "SUCCEEDED",
    currentStep: "FINALIZE",
    optimizePrompt: true,
    optimizedPromptScore: 90,
    reservedCostMicros: 100,
    actualCostMicros: 50,
    errorCategory: null,
    errorMessage: null,
    createdAt: new Date(createdAt),
    startedAt: new Date(createdAt),
    finishedAt: new Date(createdAt),
    cancelRequestedAt: null,
    hasArtifact: true,
  };
}

describe("Agent Run version tree", () => {
  it("orders parents before children and preserves sibling branches", () => {
    const root = createRun("root", null, "2026-07-13T00:00:00Z");
    const first = createRun("first", "root", "2026-07-13T00:01:00Z");
    const second = createRun("second", "root", "2026-07-13T00:02:00Z");
    const grandchild = createRun("grandchild", "first", "2026-07-13T00:03:00Z");

    expect(
      buildAgentRunThreadTree([second, grandchild, root, first]).map(
        ({ run, depth }) => [run.id, depth],
      ),
    ).toEqual([
      ["root", 0],
      ["first", 1],
      ["grandchild", 2],
      ["second", 1],
    ]);
  });
});
