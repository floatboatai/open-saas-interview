import { action, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { AnimationDetailPage } from "./AnimationDetailPage" with { type: "ref" };
import { AnimationsPage } from "./AnimationsPage" with { type: "ref" };
import { NewAnimationPage } from "./NewAnimationPage" with { type: "ref" };
import { refundStaleAnimationCredits } from "./creditRecovery" with { type: "ref" };
import { generateAnimationInBackground } from "./generationJob" with { type: "ref" };
import {
  deleteAnimation,
  generateAnimation,
  getAnimation,
  getAnimationDownloadUrls,
  getAnimations,
  renameAnimation,
  retryAnimationGeneration,
  retryAnimationRender,
} from "./operations" with { type: "ref" };

const animationEntities = ["User", "Animation", "AnimationRender"];

export const animationSpec: Spec = [
  route(
    "AnimationsRoute",
    "/animations",
    page(AnimationsPage, { authRequired: true }),
  ),
  route(
    "NewAnimationRoute",
    "/animations/new",
    page(NewAnimationPage, { authRequired: true }),
  ),
  route(
    "AnimationDetailRoute",
    "/animations/:id",
    page(AnimationDetailPage, { authRequired: true }),
  ),
  query(getAnimations, { entities: animationEntities }),
  query(getAnimation, { entities: animationEntities }),
  query(getAnimationDownloadUrls, { entities: animationEntities }),
  action(generateAnimation, { entities: animationEntities }),
  action(retryAnimationGeneration, { entities: animationEntities }),
  action(retryAnimationRender, { entities: animationEntities }),
  action(renameAnimation, { entities: animationEntities }),
  action(deleteAnimation, { entities: animationEntities }),
  job(generateAnimationInBackground, {
    executor: "PgBoss",
    entities: animationEntities,
    performExecutorOptions: {
      pgBoss: {
        retryLimit: 2,
        retryDelay: 30,
        retryBackoff: true,
        expireInSeconds: 300,
      },
    },
  }),
  job(refundStaleAnimationCredits, {
    executor: "PgBoss",
    schedule: { cron: "*/10 * * * *" },
    entities: ["User", "Animation"],
  }),
];
