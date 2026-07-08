import { job, query, type Spec } from "@wasp.sh/spec";

import { getAiUsageSummary } from "./adminOperations" with { type: "ref" };
import { cleanupPendingAiCallsJob } from "./jobs" with { type: "ref" };

export const aiUsageSpec: Spec = [
  query(getAiUsageSummary, { entities: ["AiCallLedger"] }),
  job(cleanupPendingAiCallsJob, {
    executor: "PgBoss",
    schedule: {
      cron: "*/15 * * * *",
    },
    entities: ["AiCallLedger", "User"],
  }),
];
