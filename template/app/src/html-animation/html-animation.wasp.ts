import { action, api, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { downloadExportJobVideo } from "./downloadExportApi" with { type: "ref" };
import { processAnimationExportJob } from "./exportJobWorker" with { type: "ref" };
import {
  createExportJob,
  deleteExportJob,
  getExportJobDownloadPayload,
  getExportJobsForAnimation,
  retryExportJob,
} from "./exportOperations" with { type: "ref" };
import { HtmlAnimationPage } from "./HtmlAnimationPage" with { type: "ref" };
import {
  deleteAnimationRecord,
  generateAnimation,
  getAnimationRecords,
} from "./operations" with { type: "ref" };

export const htmlAnimationSpec: Spec = [
  route(
    "HtmlAnimationRoute",
    "/html-animation",
    page(HtmlAnimationPage, { authRequired: true }),
  ),
  action(generateAnimation, { entities: ["User", "AnimationRecord"] }),
  query(getAnimationRecords, { entities: ["AnimationRecord"] }),
  action(deleteAnimationRecord, {
    entities: ["AnimationRecord", "ExportJob"],
  }),
  action(createExportJob, {
    entities: ["User", "AnimationRecord", "ExportJob"],
  }),
  action(retryExportJob, {
    entities: ["User", "AnimationRecord", "ExportJob"],
  }),
  action(deleteExportJob, { entities: ["ExportJob"] }),
  query(getExportJobsForAnimation, {
    entities: ["AnimationRecord", "ExportJob"],
  }),
  query(getExportJobDownloadPayload, { entities: ["ExportJob"] }),
  job(processAnimationExportJob, {
    executor: "PgBoss",
    entities: ["ExportJob", "AnimationRecord"],
    performExecutorOptions: {
      pgBoss: { retryLimit: 0 },
    },
  }),
  api("GET", "/export-jobs/:jobId/download", downloadExportJobVideo, {
    auth: true,
    entities: ["ExportJob"],
  }),
];
