import { type OptimizePrompt, type GetPromptOptimizations, type DeletePromptOptimization } from 'wasp/server/operations';
import { type PromptOptimization } from 'wasp/entities';
import { HttpError } from 'wasp/server';
import OpenAI from 'openai';
import { z } from 'zod';
import { env } from 'wasp/server';
import { ensureArgsSchemaOrThrowHttpError } from '../../server/validation';
import { calculatePromptScore } from './scoring';
import {
  checkAndDecrementCredits,
  logAIOperation,
  isUserSubscribed,
} from '../shared/utils';
import { CREDITS_COST, LIMITS, SCORE_THRESHOLDS, DEFAULTS } from '../shared/constants';
import { type OptimizationResult } from '../shared/types';

// ============================================================================
// Prompt Optimizer Operations
// Core business logic for prompt optimization using [redacted] API (OpenAI-compatible)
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

const optimizePromptInputSchema = z.object({
  prompt: z.string()
    .min(1, 'Prompt cannot be empty')
    .max(LIMITS.MAX_PROMPT_LENGTH, `Prompt cannot exceed ${LIMITS.MAX_PROMPT_LENGTH} characters`),
});

const deletePromptOptimizationInputSchema = z.object({
  id: z.string().uuid('Invalid optimization ID format'),
});

// ============================================================================
// Action: optimizePrompt
// Iteratively optimize a prompt using Claude API
// ============================================================================

export const optimizePrompt: OptimizePrompt<
  z.infer<typeof optimizePromptInputSchema>,
  PromptOptimization
> = async (rawArgs, context) => {
  // 1. Authentication check
  if (!context.user) {
    throw new HttpError(401, 'Not authenticated. Please log in to use this feature.');
  }

  // 2. Validate input
  const { prompt } = ensureArgsSchemaOrThrowHttpError(optimizePromptInputSchema, rawArgs);

  const startTime = Date.now();
  let creditsUsed = 0;

  try {
    // 3. Calculate initial score
    const initialScore = calculatePromptScore(prompt);

    // 4. Perform iterative optimization
    const result = await iterativeOptimize(prompt, LIMITS.MAX_OPTIMIZATION_ITERATIONS);

    // 5. Check and decrement credits (only for non-subscribed users)
    if (!isUserSubscribed(context.user)) {
      await checkAndDecrementCredits(context.user.id, CREDITS_COST.PROMPT_OPTIMIZE);
      creditsUsed = CREDITS_COST.PROMPT_OPTIMIZE;
    }

    // 6. Save optimization record to database
    const optimization = await context.entities.PromptOptimization.create({
      data: {
        userId: context.user.id,
        originalPrompt: prompt,
        optimizedPrompt: result.optimized,
        scoreBefore: initialScore.overall,
        scoreAfter: result.score,
        suggestions: result.suggestions,
        iterations: result.iterations,
      },
    });

    // 7. Log successful operation
    await logAIOperation({
      userId: context.user.id,
      operation: 'prompt_optimize',
      status: 'success',
      creditsUsed,
      duration: Date.now() - startTime,
      metadata: {
        scoreBefore: initialScore.overall,
        scoreAfter: result.score,
        scoreImprovement: result.score - initialScore.overall,
        iterations: result.iterations,
        originalLength: prompt.length,
        optimizedLength: result.optimized.length,
      },
    });

    return optimization;

  } catch (error) {
    // 8. Log failed operation
    await logAIOperation({
      userId: context.user.id,
      operation: 'prompt_optimize',
      status: 'failed',
      creditsUsed,
      duration: Date.now() - startTime,
      errorMessage: error instanceof Error ? error.message : String(error),
      metadata: {
        promptLength: prompt.length,
      },
    });

    // Re-throw the error
    throw error;
  }
};

// ============================================================================
// Iterative Optimization Algorithm
// Optimize prompt in multiple rounds until target score is reached
// ============================================================================

async function iterativeOptimize(
  prompt: string,
  maxIterations: number
): Promise<OptimizationResult> {
  let current = prompt;
  let score = calculatePromptScore(current).overall;
  let iterations = 0;
  const allSuggestions: string[] = [];

  // Continue optimizing until we reach the target score or max iterations
  while (score < SCORE_THRESHOLDS.OPTIMIZATION_TARGET && iterations < maxIterations) {
    // Get optimization suggestions from Claude
    const suggestions = await getOptimizationSuggestions(current);
    allSuggestions.push(...suggestions);

    // Apply suggestions to generate improved prompt
    current = await applySuggestions(current, suggestions);

    // Recalculate score
    score = calculatePromptScore(current).overall;
    iterations++;
  }

  return {
    optimized: current,
    score,
    iterations,
    suggestions: allSuggestions,
  };
}

// ============================================================================
// [redacted] API: Get Optimization Suggestions
// Ask [redacted] to analyze the prompt and suggest improvements
// ============================================================================

async function getOptimizationSuggestions(prompt: string): Promise<string[]> {
  try {
    const response = await Promise.race([
      openai.chat.completions.create({
        model: DEFAULTS.CLAUDE_MODEL,
        max_tokens: 500,
        temperature: DEFAULTS.CLAUDE_TEMPERATURE,
      messages: [
        {
          role: 'system',
          content: `You are a prompt engineering expert. Your task is to analyze prompts and suggest specific improvements to make them clearer, more specific, and more effective for AI code generation.

Focus on:
1. Adding specific details (numbers, colors, sizes, measurements)
2. Improving clarity and removing vague language
3. Better structure and organization
4. More descriptive and creative language

Always provide exactly 3 actionable suggestions.`,
        },
        {
          role: 'user',
          content: `Analyze this prompt and suggest 3 specific improvements:\n\n"${prompt}"\n\nProvide your suggestions as a numbered list (1. 2. 3.).`,
        },
      ],
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('API timeout (60s)')), 60000))
    ]) as OpenAI.Chat.Completions.ChatCompletion;

    // Log full response for debugging
    console.log('[getOptimizationSuggestions] Full response:', JSON.stringify(response, null, 2).substring(0, 1000));

    // Extract text content from response (handle [redacted] reasoning models)
    const choice = response?.choices?.[0]?.message;
    console.log('[getOptimizationSuggestions] choice object:', JSON.stringify(choice, null, 2));

    // Try multiple possible content fields
    let content = '';
    if (choice?.content && typeof choice.content === 'string' && choice.content.trim()) {
      content = choice.content.trim();
    } else if ((choice as any)?.reasoning_content && typeof (choice as any).reasoning_content === 'string') {
      // For reasoning models, try to extract the final answer from reasoning_content
      const reasoning = (choice as any).reasoning_content.trim();
      console.log('[getOptimizationSuggestions] Using reasoning_content:', reasoning.substring(0, 200));
      // Try to extract numbered suggestions from reasoning
      content = reasoning;
    }

    console.log('[getOptimizationSuggestions] Extracted content:', content.substring(0, 300));

    // Parse numbered suggestions
    const suggestions = content
      .split('\n')
      .map((line: string) => line.trim())
      .filter((line: string) => line.match(/^\d+[.)]/))
      .map((line: string) => line.replace(/^\d+[.)]\s*/, '').trim())
      .slice(0, 3);

    return suggestions.length > 0 ? suggestions : ['Add more specific details', 'Improve clarity', 'Better structure'];

  } catch (error) {
    console.error('Error getting optimization suggestions:', error);
    if (error instanceof Error && error.message.includes('timeout')) {
      throw new Error('API request timed out. Please try again.');
    }
    return ['Add more specific details', 'Improve clarity', 'Better structure'];
  }
}

// ============================================================================
// [redacted] API: Apply Suggestions to Improve Prompt
// Use [redacted] to rewrite the prompt incorporating the suggestions
// ============================================================================

async function applySuggestions(prompt: string, suggestions: string[]): Promise<string> {
  try {
    const response = await Promise.race([
      openai.chat.completions.create({
        model: DEFAULTS.CLAUDE_MODEL,
        max_tokens: 1000,
        temperature: DEFAULTS.CLAUDE_TEMPERATURE,
      messages: [
        {
          role: 'system',
          content: `You are a prompt engineering expert. Your task is to improve prompts by incorporating specific suggestions while maintaining the original intent.

Rules:
1. Keep the original intent and purpose
2. Incorporate ALL suggestions naturally
3. Make the prompt clearer, more specific, and better structured
4. Use descriptive and professional language
5. Return ONLY the improved prompt, no explanations`,
        },
        {
          role: 'user',
          content: `Original prompt:\n"${prompt}"\n\nSuggestions for improvement:\n${suggestions.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nPlease provide an improved version of the prompt that incorporates these suggestions.`,
        },
      ],
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('API timeout (60s)')), 60000))
    ]) as OpenAI.Chat.Completions.ChatCompletion;

    // Log full response for debugging
    console.log('[applySuggestions] Full response:', JSON.stringify(response, null, 2).substring(0, 1000));

    // Extract text content from response (handle [redacted] reasoning models)
    const choice = response.choices[0]?.message;
    console.log('[applySuggestions] choice object:', JSON.stringify(choice, null, 2));

    // Try multiple possible content fields
    let improvedPrompt = '';
    if (choice?.content && typeof choice.content === 'string' && choice.content.trim()) {
      improvedPrompt = choice.content.trim();
    } else if ((choice as any)?.reasoning_content && typeof (choice as any).reasoning_content === 'string') {
      // For reasoning models, extract the final answer from reasoning_content
      const reasoning = (choice as any).reasoning_content.trim();
      console.log('[applySuggestions] Using reasoning_content:', reasoning.substring(0, 300));
      // Try to extract the improved prompt - look for patterns like "improved prompt:" or just take the last substantial part
      const lines = reasoning.split('\n');
      // Find lines that look like an improved prompt (longer lines, not numbered suggestions)
      const promptLines = lines.filter((line: string) => line.trim().length > 20 && !line.trim().match(/^\d+[.)]/));
      if (promptLines.length > 0) {
        improvedPrompt = promptLines.join('\n').trim();
      } else {
        improvedPrompt = reasoning;
      }
    }

    console.log('[applySuggestions] Extracted improved prompt:', improvedPrompt.substring(0, 300));
    return improvedPrompt || prompt;

  } catch (error) {
    console.error('Error applying suggestions:', error);
    if (error instanceof Error && error.message.includes('timeout')) {
      throw new Error('API request timed out. Please try again.');
    }
    return prompt;
  }
}

// ============================================================================
// Query: getPromptOptimizations
// Retrieve all optimization records for the current user
// ============================================================================

export const getPromptOptimizations: GetPromptOptimizations<void, PromptOptimization[]> =
  async (_args, context) => {
    // Authentication check
    if (!context.user) {
      throw new HttpError(401, 'Not authenticated');
    }

    // Get all optimizations for the current user, ordered by most recent first
    return context.entities.PromptOptimization.findMany({
      where: { userId: context.user.id },
      orderBy: { createdAt: 'desc' },
    });
  };

// ============================================================================
// Action: deletePromptOptimization
// Delete a specific optimization record (only if owned by user)
// ============================================================================

export const deletePromptOptimization: DeletePromptOptimization<
  z.infer<typeof deletePromptOptimizationInputSchema>,
  void
> = async (rawArgs, context) => {
  // Authentication check
  if (!context.user) {
    throw new HttpError(401, 'Not authenticated');
  }

  // Validate input
  const { id } = ensureArgsSchemaOrThrowHttpError(deletePromptOptimizationInputSchema, rawArgs);

  // Delete only if the record belongs to the current user
  const result = await context.entities.PromptOptimization.deleteMany({
    where: {
      id,
      userId: context.user.id,
    },
  });

  // If no records were deleted, the record doesn't exist or doesn't belong to user
  if (result.count === 0) {
    throw new HttpError(404, 'Optimization record not found or access denied');
  }
};
