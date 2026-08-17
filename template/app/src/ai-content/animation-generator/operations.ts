import { type GenerateHtmlAnimation, type GetHtmlAnimations, type DeleteHtmlAnimation } from 'wasp/server/operations';
import { type HtmlAnimation } from 'wasp/entities';
import { HttpError } from 'wasp/server';
import OpenAI from 'openai';
import { z } from 'zod';
import { env } from 'wasp/server';
import { ensureArgsSchemaOrThrowHttpError } from '../../server/validation';
import { validateHtmlCode } from './validation';
import {
  checkAndDecrementCredits,
  logAIOperation,
  isUserSubscribed,
} from '../shared/utils';
import { CREDITS_COST, LIMITS, DEFAULTS } from '../shared/constants';

// ============================================================================
// Animation Generator Operations
// Core business logic for HTML animation generation using [redacted] API (OpenAI-compatible)
// ============================================================================

// Initialize [redacted] client (OpenAI-compatible)
const openai = new OpenAI({
  apiKey: env.ANTHROPIC_API_KEY,
  baseURL: env.ANTHROPIC_BASE_URL || 'https://api.[redacted].com/v1',
  timeout: 60000,
  maxRetries: 2,
});

// ============================================================================
// Input Schemas (Zod validation)
// ============================================================================

const generateHtmlAnimationInputSchema = z.object({
  prompt: z.string()
    .min(1, 'Prompt cannot be empty')
    .max(LIMITS.MAX_PROMPT_LENGTH, `Prompt cannot exceed ${LIMITS.MAX_PROMPT_LENGTH} characters`),
  optimizationId: z.string().uuid('Invalid optimization ID format').optional(),
  title: z.string()
    .min(1, 'Title cannot be empty')
    .max(200, 'Title cannot exceed 200 characters'),
});

const deleteHtmlAnimationInputSchema = z.object({
  id: z.string().uuid('Invalid animation ID format'),
});

// ============================================================================
// Action: generateHtmlAnimation
// Generate an HTML animation from a text prompt using Claude API
// ============================================================================

export const generateHtmlAnimation: GenerateHtmlAnimation<
  z.infer<typeof generateHtmlAnimationInputSchema>,
  HtmlAnimation
> = async (rawArgs, context) => {
  // 1. Authentication check
  if (!context.user) {
    throw new HttpError(401, 'Not authenticated. Please log in to use this feature.');
  }

  // 2. Validate input
  const { prompt, optimizationId, title } = ensureArgsSchemaOrThrowHttpError(
    generateHtmlAnimationInputSchema,
    rawArgs
  );

  const startTime = Date.now();
  let creditsUsed = 0;

  try {
    // 3. Call Claude API to generate HTML animation
    const htmlCode = await generateHtmlFromClaude(prompt);

    // 4. Validate generated HTML for security and quality
    const validationResult = validateHtmlCode(htmlCode);
    if (!validationResult.safe) {
      throw new HttpError(
        422,
        `Generated HTML failed validation: ${validationResult.issues.join('; ')}`
      );
    }

    // 5. Check and decrement credits (only for non-subscribed users)
    if (!isUserSubscribed(context.user)) {
      await checkAndDecrementCredits(context.user.id, CREDITS_COST.ANIMATION_GENERATE);
      creditsUsed = CREDITS_COST.ANIMATION_GENERATE;
    }

    // 6. Save animation record to database
    const animation = await context.entities.HtmlAnimation.create({
      data: {
        userId: context.user.id,
        prompt,
        optimizationId: optimizationId ?? null,
        htmlCode,
        title,
        status: 'completed',
      },
    });

    // 7. Log successful operation
    await logAIOperation({
      userId: context.user.id,
      operation: 'animation_generate',
      status: 'success',
      creditsUsed,
      duration: Date.now() - startTime,
      metadata: {
        title,
        promptLength: prompt.length,
        htmlSize: Buffer.byteLength(htmlCode, 'utf-8'),
        optimizationId: optimizationId ?? null,
      },
    });

    return animation;

  } catch (error) {
    // 8. Log failed operation
    await logAIOperation({
      userId: context.user.id,
      operation: 'animation_generate',
      status: 'failed',
      creditsUsed,
      duration: Date.now() - startTime,
      errorMessage: error instanceof Error ? error.message : String(error),
      metadata: {
        title,
        promptLength: prompt.length,
        optimizationId: optimizationId ?? null,
      },
    });

    // Re-throw the error
    throw error;
  }
};

// ============================================================================
// [redacted] API: Generate HTML Animation
// Use [redacted] to generate clean, animated HTML from a text description
// ============================================================================

async function generateHtmlFromClaude(prompt: string): Promise<string> {
  try {
    const response = await Promise.race([
      openai.chat.completions.create({
        model: DEFAULTS.CLAUDE_MODEL,
        max_tokens: DEFAULTS.CLAUDE_MAX_TOKENS,
        temperature: DEFAULTS.CLAUDE_TEMPERATURE,
      messages: [
        {
          role: 'system',
          content:
            'You are an expert HTML/CSS/JavaScript developer. Generate clean, modern, animated HTML code based on the user\'s description.\n\n' +
            'Rules:\n' +
            '1. Output a complete, self-contained HTML document (starting with <!DOCTYPE html>)\n' +
            '2. Use inline <style> for CSS and inline <script> for JavaScript — no external dependencies\n' +
            '3. Use modern CSS animations and transitions for smooth effects\n' +
            '4. Make the animation responsive and visually appealing\n' +
            '5. Do NOT use any external CDN links, images, or resources\n' +
            '6. Return ONLY the HTML code, no explanations or markdown fences',
        },
        { role: 'user', content: prompt },
      ],
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('API timeout (60s)')), 60000))
    ]) as OpenAI.Chat.Completions.ChatCompletion;

    // Log full response for debugging
    console.log('[generateHtmlFromClaude] Full response:', JSON.stringify(response, null, 2).substring(0, 1000));

    // Extract text content from response (handle [redacted] reasoning models)
    const choice = response?.choices?.[0]?.message;
    console.log('[generateHtmlFromClaude] choice object:', JSON.stringify(choice, null, 2));

    // Try multiple possible content fields
    let htmlCode = '';
    if (choice?.content && typeof choice.content === 'string' && choice.content.trim()) {
      htmlCode = choice.content.trim();
    } else if ((choice as any)?.reasoning_content && typeof (choice as any).reasoning_content === 'string') {
      // For reasoning models, extract HTML from reasoning_content
      const reasoning = (choice as any).reasoning_content.trim();
      console.log('[generateHtmlFromClaude] Using reasoning_content:', reasoning.substring(0, 300));
      // Try to extract HTML code - look for <!DOCTYPE or <html tags
      const htmlMatch = reasoning.match(/<!DOCTYPE[\s\S]*?<\/html>/i) ||
                       reasoning.match(/<html[\s\S]*?<\/html>/i);
      if (htmlMatch) {
        htmlCode = htmlMatch[0];
      } else {
        htmlCode = reasoning;
      }
    }

    console.log('[generateHtmlFromClaude] Extracted HTML code (first 300 chars):', htmlCode.substring(0, 300));

    if (!htmlCode) {
      // Log full response for debugging
      console.error('[redacted] response:', JSON.stringify(response, null, 2).substring(0, 500));
      throw new Error('AI returned empty response');
    }

    // Strip markdown code fences if the model wraps the output in them
    const stripped = htmlCode
      .replace(/^```html\s*\n/i, '')
      .replace(/^```\s*\n/, '')
      .replace(/\n```\s*$/, '');

    if (!stripped) {
      throw new Error('AI returned empty HTML output');
    }

    return stripped;

  } catch (error) {
    console.error('Error generating HTML animation from AI:', error);
    throw new HttpError(
      502,
      'Failed to generate animation from AI. Please try again later.'
    );
  }
}

// ============================================================================
// Query: getHtmlAnimations
// Retrieve all animation records for the current user
// ============================================================================

export const getHtmlAnimations: GetHtmlAnimations<void, HtmlAnimation[]> =
  async (_args, context) => {
    // Authentication check
    if (!context.user) {
      throw new HttpError(401, 'Not authenticated');
    }

    // Get all animations for the current user, ordered by most recent first
    return context.entities.HtmlAnimation.findMany({
      where: { userId: context.user.id },
      orderBy: { createdAt: 'desc' },
    });
  };

// ============================================================================
// Action: deleteHtmlAnimation
// Delete a specific animation record (only if owned by user)
// ============================================================================

export const deleteHtmlAnimation: DeleteHtmlAnimation<
  z.infer<typeof deleteHtmlAnimationInputSchema>,
  void
> = async (rawArgs, context) => {
  // Authentication check
  if (!context.user) {
    throw new HttpError(401, 'Not authenticated');
  }

  // Validate input
  const { id } = ensureArgsSchemaOrThrowHttpError(
    deleteHtmlAnimationInputSchema,
    rawArgs
  );

  // Delete only if the record belongs to the current user
  const result = await context.entities.HtmlAnimation.deleteMany({
    where: {
      id,
      userId: context.user.id,
    },
  });

  // If no records were deleted, the record doesn't exist or doesn't belong to user
  if (result.count === 0) {
    throw new HttpError(404, 'Animation record not found or access denied');
  }
};
