import { page, query, route, type Spec } from "@wasp.sh/spec";

import { AIUsageDashboardPage } from "./AIUsageDashboardPage" with { type: "ref" };
import {
  getAIUsageLogs,
  getAIUsageStats,
} from "./operations" with { type: "ref" };

export const costControlSpec: Spec = [
  route(
    "AIUsageRoute",
    "/admin/ai-usage",
    page(AIUsageDashboardPage, { authRequired: true }),
  ),

  query(getAIUsageStats, { entities: ["AIAuditLog", "User"] }),
  query(getAIUsageLogs, { entities: ["AIAuditLog", "User"] }),
];
