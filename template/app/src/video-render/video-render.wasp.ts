import { action, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { VideoRenderPage } from "./VideoRenderPage" with { type: "ref" };
import {
  createVideoRender,
  getVideoDownloadUrl,
  getVideoRenders,
  retryVideoRender,
} from "./operations" with { type: "ref" };
import { renderVideoJob } from "./worker" with { type: "ref" };

export const videoRenderSpec: Spec = [
  route(
    "VideoRenderRoute",
    "/video-render",
    page(VideoRenderPage, { authRequired: true }),
  ),
  query(getVideoRenders, { entities: ["VideoRenderJob"] }),
  query(getVideoDownloadUrl, { entities: ["VideoRenderJob"] }),
  action(createVideoRender, { entities: ["VideoRenderJob"] }),
  action(retryVideoRender, { entities: ["VideoRenderJob"] }),
  job(renderVideoJob, {
    executor: "PgBoss",
    entities: ["VideoRenderJob"],
  }),
];
