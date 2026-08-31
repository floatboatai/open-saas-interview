import { action, page, query, route, type Spec } from "@wasp.sh/spec";

import {
  cancelVideoRenderJob,
  createVideoRenderJob,
  deleteVideoRenderJob,
  getVideoRenderJobById,
  getVideoRenderJobs,
  retryVideoRenderJob,
} from "./operations" with { type: "ref" };
import { VideoRenderPage } from "./VideoRenderPage" with { type: "ref" };

export const videoRenderSpec: Spec = [
  route(
    "VideoRenderRoute",
    "/video-render",
    page(VideoRenderPage, { authRequired: true }),
  ),

  query(getVideoRenderJobs, { entities: ["VideoRenderJob"] }),
  query(getVideoRenderJobById, { entities: ["VideoRenderJob"] }),
  action(createVideoRenderJob, { entities: ["VideoRenderJob"] }),
  action(retryVideoRenderJob, { entities: ["VideoRenderJob"] }),
  action(cancelVideoRenderJob, { entities: ["VideoRenderJob"] }),
  action(deleteVideoRenderJob, { entities: ["VideoRenderJob"] }),
];
