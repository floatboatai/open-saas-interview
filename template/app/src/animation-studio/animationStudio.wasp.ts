import { action, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { AnimationStudioPage } from "./AnimationStudioPage" with { type: "ref" };
import { renderAnimationExportJob } from "./exportJob" with { type: "ref" };
import {
  cancelAnimationExport,
  createAnimationExport,
  deleteHtmlAnimation,
  generateHtmlAnimation,
  getAnimationExportDownloadUrl,
  getAnimationStudioData,
  getHtmlAnimation,
  retryAnimationExport,
} from "./operations" with { type: "ref" };

export const animationStudioSpec: Spec = [
  route(
    "AnimationStudioRoute",
    "/animation-studio",
    page(AnimationStudioPage, { authRequired: true }),
  ),
  query(getAnimationStudioData, {
    entities: ["User", "HtmlAnimation", "AnimationExport"],
  }),
  query(getHtmlAnimation, {
    entities: ["User", "HtmlAnimation", "AnimationExport"],
  }),
  action(generateHtmlAnimation, {
    entities: ["User", "HtmlAnimation"],
  }),
  action(deleteHtmlAnimation, {
    entities: ["User", "HtmlAnimation", "AnimationExport"],
  }),
  action(createAnimationExport, {
    entities: ["User", "HtmlAnimation", "AnimationExport"],
  }),
  action(retryAnimationExport, {
    entities: ["User", "HtmlAnimation", "AnimationExport"],
  }),
  action(cancelAnimationExport, {
    entities: ["User", "AnimationExport"],
  }),
  action(getAnimationExportDownloadUrl, {
    entities: ["User", "AnimationExport"],
  }),
  job(renderAnimationExportJob, {
    executor: "PgBoss",
    entities: ["User", "HtmlAnimation", "AnimationExport"],
  }),
];
