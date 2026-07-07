import { job, query, type Spec } from "@wasp.sh/spec";

import { getAiUsageLogs, getAiUsageSummary } from "./adminOperations" with { type: "ref" };
import { cleanupStuckPendingAiUsageLogsJob } from "./jobs" with { type: "ref" };

export const aiSpec: Spec = [
  query(getAiUsageLogs, { entities: ["User", "AiUsageLog"] }),
  query(getAiUsageSummary, { entities: ["AiUsageLog"] }),
  job(cleanupStuckPendingAiUsageLogsJob, {
    executor: "PgBoss",
    schedule: {
      cron: "*/15 * * * *",
    },
    entities: ["User", "AiUsageLog", "Logs"],
  }),
];
