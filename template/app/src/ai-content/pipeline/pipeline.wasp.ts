import { type Spec, route, page } from '@wasp.sh/spec';
import { PipelinePage } from './PipelinePage' with { type: 'ref' };

// ============================================================================
// AI Content Pipeline Wasp Spec
// Unified wizard: Prompt → Animation → Video
// Only defines the route — reuses actions/queries from individual feature specs
// ============================================================================

export const pipelineSpec: Spec[] = [
  route('PipelineRoute', '/ai-content/pipeline', page(PipelinePage, { authRequired: true })),
];
