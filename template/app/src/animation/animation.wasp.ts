import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { AnimationGeneratorPage } from "./AnimationGeneratorPage" with { type: "ref" };
import {
  deleteHtmlAnimation,
  generateHtmlAnimation,
  getHtmlAnimations,
} from "./operations" with { type: "ref" };

export const animationSpec: Spec = [
  route(
    "AnimationRoute",
    "/animation",
    page(AnimationGeneratorPage, { authRequired: true }),
  ),

  query(getHtmlAnimations, { entities: ["HtmlAnimation"] }),
  action(generateHtmlAnimation, { entities: ["User", "HtmlAnimation"] }),
  action(deleteHtmlAnimation, { entities: ["HtmlAnimation"] }),
];
