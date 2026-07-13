import { describe, expect, it } from "vitest";
import { isActiveAgentRunStatus } from "./polling";

describe("Agent Runtime polling", () => {
  it("polls only non-terminal Run states", () => {
    expect(isActiveAgentRunStatus("QUEUED")).toBe(true);
    expect(isActiveAgentRunStatus("REPAIRING")).toBe(true);
    expect(isActiveAgentRunStatus("SUCCEEDED")).toBe(false);
    expect(isActiveAgentRunStatus("FAILED")).toBe(false);
    expect(isActiveAgentRunStatus(undefined)).toBe(false);
  });
});
