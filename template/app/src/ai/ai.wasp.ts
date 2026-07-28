import { query, type Spec } from "@wasp.sh/spec";

import {
  getAIUsageLogs,
  getAIUsageStats,
  getUserAIUsage,
} from "./operations" with { type: "ref" };

export const aiSpec: Spec = [
  query(getAIUsageStats, { entities: ["AIUsageLog", "User"] }),
  query(getUserAIUsage, { entities: ["AIUsageLog", "User"] }),
  query(getAIUsageLogs, { entities: ["AIUsageLog"] }),
];
