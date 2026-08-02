import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const moduleDirectory = fileURLToPath(new URL(".", import.meta.url));

const requiredDocuments = [
  "CODE_GUIDE.zh-CN.md",
  "CONTEXT.md",
  "ARCHITECTURE.md",
  "DECISIONS.md",
  "RUNBOOK.md",
  "TESTING.md",
] as const;

function readModuleFile(...pathSegments: string[]): string {
  return readFileSync(join(moduleDirectory, ...pathSegments), "utf8");
}

describe("AI usage documentation contract", () => {
  it.each(requiredDocuments)(
    "indexes docs/%s from the module README",
    (name) => {
      const readme = readModuleFile("README.md");

      expect(readme).toContain(`(docs/${name})`);
      expect(() => readModuleFile("docs", name)).not.toThrow();
    },
  );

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

  it("documents every telemetry event in the operations runbook", () => {
    const ports = readModuleFile("application", "ports.ts");
    const adapter = readModuleFile(
      "infrastructure",
      "structuredAiTelemetry.ts",
    );
    const runbook = readModuleFile("docs", "RUNBOOK.md");
    const eventNames = [
      ...new Set(
        [...ports.matchAll(/"(ai\.[a-z_.]+)"/g)].map(
          ([, eventName]) => eventName,
        ),
      ),
    ];

    expect(eventNames.length).toBeGreaterThan(0);
    for (const eventName of eventNames) {
      expect(runbook, `missing telemetry event ${eventName}`).toContain(
        `\`${eventName}\``,
      );
    }

    const component = adapter.match(/component:\s*"([^"]+)"/)?.[1];
    expect(
      component,
      "structured telemetry component must be named",
    ).toBeDefined();
    expect(runbook).toContain(`\`${component}\``);

    const recoveryFunction = adapter.match(
      /export async function recordRecoveryTelemetry[\s\S]*$/,
    )?.[0];
    const recoveryLevels = [
      ...new Set(
        [...(recoveryFunction ?? "").matchAll(/"(info|warn|error)"/g)].map(
          ([, level]) => level,
        ),
      ),
    ];
    const recoveryRunbookRow = runbook
      .split("\n")
      .find((line) => line.includes("`ai.call.recovered`"));

    expect(recoveryLevels.length).toBeGreaterThan(0);
    expect(recoveryRunbookRow).toBeDefined();
    for (const level of recoveryLevels) {
      expect(recoveryRunbookRow).toContain(level);
    }
  });

  it("keeps the restart and update protocol explicit", () => {
    const context = readModuleFile("docs", "CONTEXT.md");
    const agentInstructions = readModuleFile("AGENTS.md");

    expect(context).toContain("## Context Reset Checklist");
    expect(context).toContain("## Known Limitations");
    expect(agentInstructions).toContain("## Change And Handoff Contract");
    expect(agentInstructions).toContain("docs/CONTEXT.md");
  });
});
