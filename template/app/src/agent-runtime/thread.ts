import type { AgentRunSummary } from "./contracts";

/** Represents one version with its derived depth in the revision tree. */
export type AgentRunThreadNode = {
  run: AgentRunSummary;
  depth: number;
};

/** Orders a flat thread as parent-first branches for a compact lineage view. */
export function buildAgentRunThreadTree(
  runs: AgentRunSummary[],
): AgentRunThreadNode[] {
  const byParent = new Map<string | null, AgentRunSummary[]>();
  const ids = new Set(runs.map((run) => run.id));
  for (const run of runs) {
    const parentId =
      run.parentRunId && ids.has(run.parentRunId) ? run.parentRunId : null;
    const siblings = byParent.get(parentId) ?? [];
    siblings.push(run);
    byParent.set(parentId, siblings);
  }
  for (const siblings of byParent.values()) {
    siblings.sort(
      (left, right) =>
        left.createdAt.getTime() - right.createdAt.getTime() ||
        left.id.localeCompare(right.id),
    );
  }

  const ordered: AgentRunThreadNode[] = [];
  const visited = new Set<string>();
  /** Visits one branch while preventing malformed cycles from blocking display. */
  const visit = (run: AgentRunSummary, depth: number) => {
    if (visited.has(run.id)) return;
    visited.add(run.id);
    ordered.push({ run, depth });
    for (const child of byParent.get(run.id) ?? []) visit(child, depth + 1);
  };
  for (const root of byParent.get(null) ?? []) visit(root, 0);
  for (const run of runs) visit(run, 0);
  return ordered;
}
