import { job, query, type Spec } from "@wasp.sh/spec";

import { purgeAiUsageDataJob } from "./cleanup" with { type: "ref" };
import {
  getAiUsageOverview,
  getMyAiUsage,
  getPaginatedAiUsageLogs,
} from "./operations" with { type: "ref" };

export const aiUsageSpec: Spec = [
  // Lets the client show remaining budget before a call is refused.
  query(getMyAiUsage, { entities: ["User", "AiUsageCounter"] }),

  // Admin cost and abuse reporting.
  query(getAiUsageOverview, { entities: ["User", "AiUsageLog"] }),
  query(getPaginatedAiUsageLogs, { entities: ["User", "AiUsageLog"] }),

  job(purgeAiUsageDataJob, {
    executor: "PgBoss",
    schedule: {
      // Every 15 minutes: frequent enough that an abandoned attempt clears up
      // on its own well before anyone files a support ticket, cheap enough that
      // it is four indexed bulk statements.
      cron: "*/15 * * * *",
    },
    entities: ["AiUsageLog", "AiUsageCounter"],
  }),
];
