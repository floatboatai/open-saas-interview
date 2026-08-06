import { action, api, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { deleteUserControlled } from "./ai-control/controlledUserDeletionAction" with { type: "ref" };
import {
  cleanupAiInvocationAttemptsJob,
  reapExpiredAiInvocationsJob,
} from "./ai-control/jobs" with { type: "ref" };
import {
  getAdminAiInvocations,
  getAiInvocationStatus,
  getMyAiInvocations,
} from "./ai-control/queries" with { type: "ref" };
import { aiReadiness } from "./ai-control/readinessApi" with { type: "ref" };
import { DemoAppPage } from "./DemoAppPage" with { type: "ref" };
import {
  createTask,
  deleteTask,
  generateGptResponse,
  getAllTasksByUser,
  getGptResponses,
  updateTask,
} from "./operations" with { type: "ref" };

export const demoAiAppSpec: Spec = [
  route("DemoAppRoute", "/demo-app", page(DemoAppPage, { authRequired: true })),
  api("GET", "/internal/ai-readiness", aiReadiness),

  query(getGptResponses, { entities: ["User", "GptResponse"] }),
  action(generateGptResponse, {
    auth: true,
    entities: [
      "User",
      "Task",
      "GptResponse",
      "AiInvocation",
      "AiInvocationAttempt",
      "AiAttemptSuppressionBucket",
    ],
  }),
  query(getAiInvocationStatus, {
    entities: ["AiInvocation", "GptResponse"],
  }),
  query(getMyAiInvocations, { entities: ["AiInvocation"] }),
  query(getAdminAiInvocations, { entities: ["User", "AiInvocation"] }),
  action(deleteUserControlled, {
    auth: true,
    entities: [
      "User",
      "Task",
      "File",
      "ContactFormMessage",
      "GptResponse",
      "AiInvocation",
      "AiInvocationAttempt",
      "AiAttemptSuppressionBucket",
    ],
  }),

  job(reapExpiredAiInvocationsJob, {
    executor: "PgBoss",
    schedule: { cron: "* * * * *" },
    entities: ["User", "AiInvocation", "AiInvocationAttempt"],
  }),
  job(cleanupAiInvocationAttemptsJob, {
    executor: "PgBoss",
    schedule: { cron: "17 3 * * *" },
    entities: ["AiInvocationAttempt", "AiAttemptSuppressionBucket"],
  }),

  query(getAllTasksByUser, { entities: ["Task"] }),
  action(createTask, { entities: ["Task"] }),
  action(updateTask, { entities: ["Task"] }),
  action(deleteTask, { entities: ["Task"] }),
];
