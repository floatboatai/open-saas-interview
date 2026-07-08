import { query, type Spec } from "@wasp.sh/spec";

import { getAiAuditLogs, getAiUsageStats } from "./operations" with { type: "ref" };

export const aiGuardianSpec: Spec = [
  query(getAiAuditLogs, { entities: ["User", "AiAuditLog"] }),
  query(getAiUsageStats, { entities: ["User", "AiAuditLog"] }),
];
