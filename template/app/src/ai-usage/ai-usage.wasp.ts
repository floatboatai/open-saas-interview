import { api, type Spec } from "@wasp.sh/spec";

import {
  adminSetAiQuota,
  generateProtectedSchedule,
  getAiCallLogs,
  getAiQuota,
} from "./api" with { type: "ref" };

export const aiUsageSpec: Spec = [
  api("POST", "/ai/generate-schedule", generateProtectedSchedule, {
    entities: ["Task", "GptResponse", "AiCallLog"],
  }),
  api("GET", "/ai/quota", getAiQuota),
  api("GET", "/ai/call-logs", getAiCallLogs, { entities: ["AiCallLog"] }),
  api("PUT", "/admin/ai/users/:userId/quota", adminSetAiQuota, {
    entities: ["User"],
  }),
];
