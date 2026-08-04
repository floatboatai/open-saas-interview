import { describe, expect, it } from "vitest";
import { autoSummary, SUMMARY_MAX_LENGTH } from "./summary";

describe("autoSummary", () => {
  it("returns the existing summary unchanged when provided", () => {
    expect(autoSummary("some **markdown** body", "已有摘要")).toBe("已有摘要");
  });

  it("strips markdown and truncates when no summary is given", () => {
    const content = "# Title\n\nSome **bold** text with a [link](https://x.com).";
    expect(autoSummary(content)).toBe("Title Some bold text with a link.");
  });

  it("handles an empty body without throwing", () => {
    expect(autoSummary("")).toBe("");
  });

  it("truncates overly long content to the max length", () => {
    const longContent = "a".repeat(SUMMARY_MAX_LENGTH + 50);
    const result = autoSummary(longContent);
    expect(result).toHaveLength(SUMMARY_MAX_LENGTH);
  });

  it("treats a whitespace-only existing summary as absent", () => {
    expect(autoSummary("real content here", "   ")).toBe("real content here");
  });
});
