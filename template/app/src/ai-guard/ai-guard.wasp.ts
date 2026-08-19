import { page, query, route, type Spec } from "@wasp.sh/spec";

import { AiUsageDashboardPage } from "./dashboard/AiUsageDashboardPage" with { type: "ref" };
import { getAiQuotaStatus, getPaginatedAiUsageLogs } from "./operations" with {
  type: "ref",
};

export const aiGuardSpec: Spec = [
  route(
    "AdminAiUsageRoute",
    "/admin/ai-usage",
    page(AiUsageDashboardPage, { authRequired: true }),
  ),
  query(getAiQuotaStatus, { entities: ["User", "RateLimitBucket"] }),
  query(getPaginatedAiUsageLogs, {
    entities: ["User", "AiUsageLog"],
  }),
];
