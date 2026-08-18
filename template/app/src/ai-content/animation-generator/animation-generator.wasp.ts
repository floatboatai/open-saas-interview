import { action, query, route, page, type Spec } from '@wasp.sh/spec';
import { generateHtmlAnimation } from './operations' with { type: 'ref' };
import { getHtmlAnimations } from './operations' with { type: 'ref' };
import { deleteHtmlAnimation } from './operations' with { type: 'ref' };
import { AnimationGeneratorPage } from './AnimationGeneratorPage' with { type: 'ref' };

// ============================================================================
// Animation Generator Wasp Spec
// Defines routes and operations for the HTML Animation Generator feature
// ============================================================================

export const animationGeneratorSpec: Spec[] = [
  // Route: /animation-generator
  route('AnimationGeneratorRoute', '/animation-generator', page(AnimationGeneratorPage)),

  // Action: Generate an HTML animation using Claude API
  action(generateHtmlAnimation, {
    entities: ['HtmlAnimation', 'User', 'AIOperationLog'],
  }),

  // Query: Get all HTML animation records for the current user
  query(getHtmlAnimations, {
    entities: ['HtmlAnimation'],
  }),

  // Action: Delete an HTML animation record
  action(deleteHtmlAnimation, {
    entities: ['HtmlAnimation'],
  }),
];
