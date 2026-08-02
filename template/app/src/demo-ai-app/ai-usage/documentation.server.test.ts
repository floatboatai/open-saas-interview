import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const moduleDirectory = fileURLToPath(new URL(".", import.meta.url));

function readModuleFile(...pathSegments: string[]): string {
  return readFileSync(join(moduleDirectory, ...pathSegments), "utf8");
}

describe("AI usage architecture documentation", () => {
  it("documents every persisted AI call state", () => {
    const schema = readModuleFile("..", "..", "..", "schema.prisma");
    const architecture = readModuleFile("docs", "ARCHITECTURE.md");
    const enumBody = schema.match(/enum AiCallStatus\s*\{([\s\S]*?)\}/)?.[1];

    expect(
      enumBody,
      "AiCallStatus enum must exist in schema.prisma",
    ).toBeDefined();
    const statuses = [
      ...(enumBody ?? "").matchAll(/^\s*([A-Z][A-Z_]*)\s*$/gm),
    ].map(([, status]) => status);

    expect(statuses.length).toBeGreaterThan(0);
    for (const status of statuses) {
      expect(architecture, `missing state ${status}`).toContain(
        `\`${status}\``,
      );
    }
  });
});
