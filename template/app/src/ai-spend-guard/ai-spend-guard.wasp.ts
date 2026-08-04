import { action, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { AdminAiControlsPage } from "./AdminAiControlsPage" with { type: "ref" };
import {
  getAiSpendGuardDashboard,
  recoverStaleAiCallsJob,
  updateAiSpendPolicy,
} from "./operations" with { type: "ref" };

const aiControlEntities = [
  "User",
  "AiSpendPolicy",
  "AiSpendWindow",
  "AiCall",
  "AiControlAudit",
] as const;

export const aiSpendGuardSpec: Spec = [
  route(
    "AdminAiControlsRoute",
    "/admin/ai-controls",
    page(AdminAiControlsPage, { authRequired: true }),
  ),
  query(getAiSpendGuardDashboard, { entities: [...aiControlEntities] }),
  action(updateAiSpendPolicy, { entities: [...aiControlEntities] }),
  job(recoverStaleAiCallsJob, {
    executor: "PgBoss",
    schedule: { cron: "* * * * *" },
    entities: [...aiControlEntities],
  }),
];
