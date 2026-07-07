import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { PromptOptimizerPage } from "./PromptOptimizerPage" with { type: "ref" };
import {
  getPromptOptimizations,
  optimizePrompt,
} from "./operations" with { type: "ref" };

export const promptOptimizerSpec: Spec = [
  route(
    "PromptOptimizerRoute",
    "/prompt-optimizer",
    page(PromptOptimizerPage, { authRequired: true }),
  ),
  query(getPromptOptimizations, { entities: ["PromptOptimization"] }),
  action(optimizePrompt, {
    entities: ["User", "PromptOptimization", "AiUsageLog"],
  }),
];
