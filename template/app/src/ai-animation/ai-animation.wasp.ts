import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { AiAnimationPage } from "./AiAnimationPage" with { type: "ref" };
import {
  generateHtmlAnimation,
  getHtmlAnimations,
} from "./operations" with { type: "ref" };

export const aiAnimationSpec: Spec = [
  route(
    "AiAnimationRoute",
    "/ai-animation",
    page(AiAnimationPage, { authRequired: true }),
  ),

  query(getHtmlAnimations, { entities: ["HtmlAnimation"] }),
  action(generateHtmlAnimation, { entities: ["User", "HtmlAnimation"] }),
];
