import { action, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { HtmlAnimationPage } from "./HtmlAnimationPage" with { type: "ref" };
import {
  generateHtmlAnimation,
  getHtmlAnimations,
} from "./operations" with { type: "ref" };
import { processAnimationRenderJobsJob } from "./renderJobs" with { type: "ref" };
import {
  getAnimationRenderDownload,
  getAnimationRenderJobs,
  queueAnimationRenderJob,
} from "./renderOperations" with { type: "ref" };

export const htmlAnimationSpec: Spec = [
  route(
    "HtmlAnimationRoute",
    "/html-animation",
    page(HtmlAnimationPage, { authRequired: true }),
  ),
  query(getHtmlAnimations, { entities: ["HtmlAnimation"] }),
  query(getAnimationRenderJobs, { entities: ["AnimationRenderJob"] }),
  action(generateHtmlAnimation, {
    entities: ["User", "HtmlAnimation", "AiUsageLog"],
  }),
  action(queueAnimationRenderJob, {
    entities: ["User", "HtmlAnimation", "AnimationRenderJob"],
  }),
  query(getAnimationRenderDownload, { entities: ["AnimationRenderJob"] }),
  job(processAnimationRenderJobsJob, {
    executor: "PgBoss",
    schedule: {
      cron: "* * * * *",
    },
    entities: ["User", "HtmlAnimation", "AnimationRenderJob"],
  }),
];
