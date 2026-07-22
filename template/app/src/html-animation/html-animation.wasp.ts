import { action, page, route, type Spec } from "@wasp.sh/spec";

import { HtmlAnimationPage } from "./HtmlAnimationPage" with { type: "ref" };
import { generateAnimation } from "./operations" with { type: "ref" };

export const htmlAnimationSpec: Spec = [
  route(
    "HtmlAnimationRoute",
    "/html-animation",
    page(HtmlAnimationPage, { authRequired: true }),
  ),
  action(generateAnimation, { entities: ["User", "AnimationRecord"] }),
];
