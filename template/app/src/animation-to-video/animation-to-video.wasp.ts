import { action, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { AnimationToVideoPage } from "./AnimationToVideoPage" with { type: "ref" };
import { convertAnimationToVideoJob } from "./asynctask" with { type: "ref" };
import {
  createAnimationToVideoTask,
  getAsyncTask,
} from "./operations" with { type: "ref" };

export const animationToVideoSpec: Spec = [
  route(
    "AnimationToVideoRoute",
    "/animation-to-video",
    page(AnimationToVideoPage, { authRequired: true }),
  ),

  query(getAsyncTask, { entities: ["AsyncTask"] }),
  action(createAnimationToVideoTask, { entities: ["AsyncTask", "User"] }),

  job(convertAnimationToVideoJob, {
    executor: "PgBoss",
    entities: ["AsyncTask", "User", "File"],
    schedule: {
      cron: "* * * * * *",
    },
    performExecutorOptions: {
      pgBoss: { retryLimit: 2 },
    },
  }),
];
