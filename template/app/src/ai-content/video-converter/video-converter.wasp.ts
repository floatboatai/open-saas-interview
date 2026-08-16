import { action, query, route, page, job, type Spec } from '@wasp.sh/spec';
import { createVideoConversionTask } from './operations' with { type: 'ref' };
import { getVideoTaskStatus } from './operations' with { type: 'ref' };
import { getVideoTasks } from './operations' with { type: 'ref' };
import { cancelVideoTask } from './operations' with { type: 'ref' };
import { convertVideoJob } from './workers' with { type: 'ref' };
import { VideoConverterPage } from './VideoConverterPage' with { type: 'ref' };

// ============================================================================
// Video Converter Wasp Spec
// Defines routes, operations, and jobs for the Video Converter feature
// ============================================================================

export const videoConverterSpec: Spec[] = [
  // Route: /video-converter
  route('VideoConverterRoute', '/video-converter', page(VideoConverterPage)),

  // Job: Background video conversion worker
  job(convertVideoJob, {
    executor: 'PgBoss',
    entities: ['AnimationToVideoTask', 'HtmlAnimation', 'Logs', 'AIOperationLog'],
  }),

  // Action: Create a new video conversion task
  action(createVideoConversionTask, {
    entities: ['AnimationToVideoTask', 'User', 'HtmlAnimation', 'AIOperationLog'],
  }),

  // Query: Get status of a specific video task
  query(getVideoTaskStatus, {
    entities: ['AnimationToVideoTask'],
  }),

  // Query: Get all video tasks for the current user
  query(getVideoTasks, {
    entities: ['AnimationToVideoTask', 'HtmlAnimation'],
  }),

  // Action: Cancel a pending or processing video task
  action(cancelVideoTask, {
    entities: ['AnimationToVideoTask'],
  }),
];
