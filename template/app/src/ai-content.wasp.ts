import { type Spec, route, page } from '@wasp.sh/spec';
import { DashboardPage } from './DashboardPage' with { type: 'ref' };
import { promptOptimizerSpec } from './prompt-optimizer/prompt-optimizer.wasp';
import { animationGeneratorSpec } from './animation-generator/animation-generator.wasp';
import { videoConverterSpec } from './video-converter/video-converter.wasp';
import { pipelineSpec } from './pipeline/pipeline.wasp';

// ============================================================================
// AI Content Platform - Combined Spec
// Aggregates all AI content feature specs into a single export
// ============================================================================

// Combine all AI content specs into one array
export const aiContentSpec: Spec[] = [
  // Dashboard route: main entry point for AI Content Platform
  route('AiContentDashboardRoute', '/ai-content', page(DashboardPage, { authRequired: true })),
  ...pipelineSpec,
  ...promptOptimizerSpec,
  ...animationGeneratorSpec,
  ...videoConverterSpec,
];
