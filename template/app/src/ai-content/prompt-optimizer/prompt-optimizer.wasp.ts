import { action, query, route, page, type Spec } from '@wasp.sh/spec';
import { optimizePrompt } from './operations' with { type: 'ref' };
import { getPromptOptimizations } from './operations' with { type: 'ref' };
import { deletePromptOptimization } from './operations' with { type: 'ref' };
import { PromptOptimizerPage } from './PromptOptimizerPage' with { type: 'ref' };

// ============================================================================
// Prompt Optimizer Wasp Spec
// Defines routes and operations for the Prompt Optimizer feature
// ============================================================================

export const promptOptimizerSpec: Spec[] = [
  // Route: /prompt-optimizer
  route('PromptOptimizerRoute', '/prompt-optimizer', page(PromptOptimizerPage)),

  // Action: Optimize a prompt using Claude API with iterative improvement
  action(optimizePrompt, {
    entities: ['PromptOptimization', 'User', 'AIOperationLog'],
  }),

  // Query: Get all prompt optimization records for the current user
  query(getPromptOptimizations, {
    entities: ['PromptOptimization'],
  }),

  // Action: Delete a prompt optimization record
  action(deletePromptOptimization, {
    entities: ['PromptOptimization'],
  }),
];
