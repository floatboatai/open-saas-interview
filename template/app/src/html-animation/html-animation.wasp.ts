import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import { HtmlAnimationPage } from "./HtmlAnimationPage" with { type: "ref" };
import {
  generateHtmlAnimation,
  getHtmlAnimations,
} from "./operations" with { type: "ref" };

export const htmlAnimationSpec: Spec = [
  route(
    "HtmlAnimationRoute",
    "/html-animation",
    page(HtmlAnimationPage, { authRequired: true }),
  ),

  query(getHtmlAnimations, { entities: ["User", "HtmlAnimation"] }),
  action(generateHtmlAnimation, {
    entities: ["User", "HtmlAnimation"],
  }),
];
