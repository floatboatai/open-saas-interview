import { api, apiNamespace, type Spec } from "@wasp.sh/spec";

import {
  adminSetAiQuota,
  generateProtectedSchedule,
  getAiCallLogs,
  getAiQuota,
} from "./api" with { type: "ref" };
import {
  adminAiApiMiddleware,
  aiApiMiddleware,
} from "./middleware" with { type: "ref" };

export const aiUsageSpec: Spec = [
  apiNamespace("/ai", { middlewareConfigFn: aiApiMiddleware }),
  apiNamespace("/admin/ai", { middlewareConfigFn: adminAiApiMiddleware }),
  api("POST", "/ai/generate-schedule", generateProtectedSchedule, {
    entities: ["Task", "GptResponse", "AiCallLog"],
    auth: true,
  }),
  api("GET", "/ai/quota", getAiQuota, { auth: true }),
  api("GET", "/ai/call-logs", getAiCallLogs, {
    entities: ["AiCallLog"],
    auth: true,
  }),
  api("PUT", "/admin/ai/users/:userId/quota", adminSetAiQuota, {
    entities: ["User"],
    auth: true,
  }),
];
