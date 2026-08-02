import { action, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { getAdminAiUsage } from "./ai-usage/adminOperations" with { type: "ref" };
import { DemoAppPage } from "./DemoAppPage" with { type: "ref" };
import {
  createTask,
  deleteTask,
  generateGptResponse,
  getAllTasksByUser,
  getGptResponses,
  updateTask,
} from "./operations" with { type: "ref" };
import { recoverStaleAiCallsJob } from "./recoverStaleAiCalls" with { type: "ref" };

export const demoAiAppSpec: Spec = [
  route("DemoAppRoute", "/demo-app", page(DemoAppPage, { authRequired: true })),

  query(getGptResponses, { entities: ["User", "GptResponse"] }),
  query(getAdminAiUsage, { entities: ["User", "AiCall", "AiBudget"] }),
  action(generateGptResponse, {
    entities: ["User", "Task", "GptResponse", "AiCall", "AiBudget"],
  }),

  job(recoverStaleAiCallsJob, {
    executor: "PgBoss",
    schedule: { cron: "* * * * *" },
    entities: ["User", "GptResponse", "AiCall", "AiBudget"],
  }),

  query(getAllTasksByUser, { entities: ["Task"] }),
  action(createTask, { entities: ["Task"] }),
  action(updateTask, { entities: ["Task"] }),
  action(deleteTask, { entities: ["Task"] }),
];
