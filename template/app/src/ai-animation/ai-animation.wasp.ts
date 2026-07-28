import {
  action,
  api,
  apiNamespace,
  job,
  page,
  query,
  route,
  type Spec,
} from "@wasp.sh/spec";

import { AiAnimationPage } from "./AiAnimationPage" with { type: "ref" };
import {
  generateHtmlAnimation,
  getHtmlAnimations,
  getVideoExportTasks,
  requestVideoExport,
} from "./operations" with { type: "ref" };
import {
  downloadVideoExport,
  videoExportNamespaceMiddleware,
} from "./videoDownloadApi" with { type: "ref" };
import {
  EXPORT_JOB_EXPIRE_IN_MINUTES,
  EXPORT_JOB_RETRY_BACKOFF,
  EXPORT_JOB_RETRY_DELAY_SECONDS,
  EXPORT_JOB_RETRY_LIMIT,
} from "./videoExportConstants";
import { exportAnimationVideoJob } from "./videoExportJob" with { type: "ref" };

export const aiAnimationSpec: Spec = [
  route(
    "AiAnimationRoute",
    "/ai-animation",
    page(AiAnimationPage, { authRequired: true }),
  ),

  query(getHtmlAnimations, { entities: ["HtmlAnimation"] }),
  action(generateHtmlAnimation, { entities: ["User", "HtmlAnimation"] }),

  query(getVideoExportTasks, { entities: ["VideoExportTask"] }),
  action(requestVideoExport, {
    entities: ["HtmlAnimation", "VideoExportTask"],
  }),

  job(exportAnimationVideoJob, {
    executor: "PgBoss",
    entities: ["HtmlAnimation", "VideoExportTask"],
    // All four pg-boss settings are given explicitly and none as a literal:
    // pg-boss coerces them against each other whenever one is left at its
    // default, so a partial declaration takes effect with values other than
    // the ones written here (design document §1.2).
    performExecutorOptions: {
      pgBoss: {
        retryLimit: EXPORT_JOB_RETRY_LIMIT,
        retryDelay: EXPORT_JOB_RETRY_DELAY_SECONDS,
        retryBackoff: EXPORT_JOB_RETRY_BACKOFF,
        expireInMinutes: EXPORT_JOB_EXPIRE_IN_MINUTES,
      },
    },
  }),

  api("GET", "/video-export/:taskId/download", downloadVideoExport, {
    auth: true,
    entities: ["VideoExportTask"],
  }),

  // Applies Wasp's default middleware (CORS included) to the download path;
  // see videoExportNamespaceMiddleware for why custom APIs need this.
  apiNamespace("/video-export", {
    middlewareConfigFn: videoExportNamespaceMiddleware,
  }),
];
