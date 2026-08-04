import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { DemoAppPage } from "./DemoAppPage" with { type: "ref" };
import {
  convertAnimationToVideo,
  createTask,
  deleteTask,
  generateGptResponse,
  generateHtmlAnimation,
  getAllTasksByUser,
  getGptResponses,
  getUserCredits,
  getVideoTaskStatus,
  optimizePrompt,
  retryVideoConversion,
  updateTask,
} from "./operations" with { type: "ref" };

export const demoAiAppSpec: Spec = [
  route("DemoAppRoute", "/demo-app", page(DemoAppPage, { authRequired: true })),

  query(getGptResponses, { entities: ["User", "GptResponse"] }),
  query(getUserCredits, { entities: ["User", "CreditAccount"] }),
  action(generateGptResponse, { entities: ["User", "Task", "GptResponse", "CreditAccount", "AiUsageLog"] }),
  action(generateHtmlAnimation, { entities: ["User", "Animation", "CreditAccount", "AiUsageLog"] }),
  action(optimizePrompt, { entities: ["User", "CreditAccount", "AiUsageLog"] }),

  action(convertAnimationToVideo, { entities: ["User", "Animation", "VideoTask", "CreditAccount", "AiUsageLog"] }),
  action(retryVideoConversion, { entities: ["User", "VideoTask"] }),
  query(getVideoTaskStatus, { entities: ["User", "VideoTask"] }),

  query(getAllTasksByUser, { entities: ["Task"] }),
  action(createTask, { entities: ["Task"] }),
  action(updateTask, { entities: ["Task"] }),
  action(deleteTask, { entities: ["Task"] }),
];
