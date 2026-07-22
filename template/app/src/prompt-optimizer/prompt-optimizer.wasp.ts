import { action, page, route, type Spec } from "@wasp.sh/spec";

import { PromptOptimizerPage } from "./PromptOptimizerPage" with { type: "ref" };
import { optimizePrompt } from "./operations" with { type: "ref" };

export const promptOptimizerSpec: Spec = [
  route(
    "PromptOptimizerRoute",
    "/prompt-optimizer",
    page(PromptOptimizerPage, { authRequired: true }),
  ),
  action(optimizePrompt, { entities: ["User"] }),
];
