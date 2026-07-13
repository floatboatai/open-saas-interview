import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { DemoAppPage } from "./DemoAppPage" with { type: "ref" };
import { PromptOptimizerPage } from "./PromptOptimizerPage" with { type: "ref" };
import {
  createTask,
  deleteTask,
  generateGptResponse,
  getAllTasksByUser,
  getGptResponses,
  getPromptOptimizations,
  optimizePrompt,
  updateTask,
} from "./operations" with { type: "ref" };

export const demoAiAppSpec: Spec = [
  route("DemoAppRoute", "/demo-app", page(DemoAppPage, { authRequired: true })),
  route(
    "PromptOptimizerRoute",
    "/prompt-optimizer",
    page(PromptOptimizerPage, { authRequired: true }),
  ),

  query(getGptResponses, { entities: ["User", "GptResponse"] }),
  query(getPromptOptimizations, {
    entities: ["User", "PromptOptimization"],
  }),
  action(generateGptResponse, { entities: ["User", "Task", "GptResponse"] }),
  action(optimizePrompt, {
    entities: ["User", "PromptOptimization"],
  }),

  query(getAllTasksByUser, { entities: ["Task"] }),
  action(createTask, { entities: ["Task"] }),
  action(updateTask, { entities: ["Task"] }),
  action(deleteTask, { entities: ["Task"] }),
];
