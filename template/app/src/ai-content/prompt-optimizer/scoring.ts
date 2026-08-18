import { type PromptScore } from '../shared/types';

// ============================================================================
// Prompt Scoring Algorithm
// Multi-dimensional analysis of prompt quality
// ============================================================================

/**
 * Calculate comprehensive score for a prompt across 5 dimensions
 * Each dimension returns a score from 0-100
 * Overall score is weighted average
 */
export function calculatePromptScore(prompt: string): PromptScore {
  const length = scoreLength(prompt);
  const clarity = scoreClarity(prompt);
  const specificity = scoreSpecificity(prompt);
  const structure = scoreStructure(prompt);
  const creativity = scoreCreativity(prompt);

  // Weighted average calculation
  const overall = Math.round(
    length * 0.15 +      // Length: 15% weight
    clarity * 0.25 +     // Clarity: 25% weight (most important)
    specificity * 0.25 + // Specificity: 25% weight (most important)
    structure * 0.20 +   // Structure: 20% weight
    creativity * 0.15    // Creativity: 15% weight
  );

  return { length, clarity, specificity, structure, creativity, overall };
}

/**
 * Score prompt length (0-100)
 * Optimal range: 50-500 characters
 * Too short: unclear intent
 * Too long: may be overwhelming for AI
 */
function scoreLength(prompt: string): number {
  const len = prompt.length;

  if (len < 10) return 10;   // Way too short
  if (len < 20) return 30;   // Very short
  if (len < 50) return 60;   // Short but acceptable
  if (len <= 500) return 100; // Optimal range
  if (len <= 1000) return 80; // Long but acceptable
  if (len <= 2000) return 60; // Very long
  return 40;                  // Extremely long
}

/**
 * Score prompt clarity (0-100)
 * Penalizes vague, ambiguous, or filler words
 * Rewards clear, direct language
 */
function scoreClarity(prompt: string): number {
  const lowerPrompt = prompt.toLowerCase();

  // Vague words that reduce clarity
  const vagueWords = [
    'some', 'something', 'thing', 'things',
    'good', 'nice', 'better', 'stuff',
    'maybe', 'perhaps', 'probably',
    'very', 'really', 'quite', 'somewhat',
  ];

  // Count vague word occurrences
  const vagueCount = vagueWords.reduce((count, word) => {
    const regex = new RegExp(`\\b${word}\\b`, 'gi');
    const matches = lowerPrompt.match(regex);
    return count + (matches ? matches.length : 0);
  }, 0);

  // Each vague word reduces score by 10 points
  return Math.max(0, 100 - vagueCount * 10);
}

/**
 * Score prompt specificity (0-100)
 * Rewards concrete details: numbers, colors, sizes, time, measurements
 * More specific = better AI understanding
 */
function scoreSpecificity(prompt: string): number {
  let score = 50; // Base score

  // Check for numbers (e.g., "3 buttons", "100px")
  if (/\d+/.test(prompt)) {
    score += 15;
  }

  // Check for color mentions
  const colors = [
    'red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink',
    'black', 'white', 'gray', 'grey', 'brown', 'cyan', 'magenta',
  ];
  const hasColors = colors.some(color =>
    new RegExp(`\\b${color}\\b`, 'i').test(prompt)
  ) || /#[0-9a-f]{3,6}/i.test(prompt); // Hex colors

  if (hasColors) {
    score += 15;
  }

  // Check for size/measurement specifications
  if (/\d+(px|%|rem|em|vh|vw|pt|cm|mm|in)/i.test(prompt)) {
    score += 10;
  }

  // Check for time specifications
  if (/\d+(s|ms|seconds?|milliseconds?|minutes?|hours?)/i.test(prompt)) {
    score += 10;
  }

  // Check for font specifications
  if (/(font|text|size|weight|style)/i.test(prompt)) {
    score += 5;
  }

  // Check for animation/transition specifications
  if (/(animation|transition|duration|delay|easing|timing)/i.test(prompt)) {
    score += 5;
  }

  return Math.min(100, score);
}

/**
 * Score prompt structure (0-100)
 * Rewards organized formatting: line breaks, bullets, numbered lists
 * Better structure = easier for AI to parse requirements
 */
function scoreStructure(prompt: string): number {
  let score = 50; // Base score

  // Check for line breaks (multi-line prompts)
  const lineBreaks = (prompt.match(/\n/g) || []).length;
  if (lineBreaks > 0) {
    score += Math.min(20, lineBreaks * 5); // Up to 20 points for line breaks
  }

  // Check for bullet points (- or * or •)
  if (/^[\s]*[-*•]/m.test(prompt)) {
    score += 15;
  }

  // Check for numbered lists (1. 2. 3. etc)
  if (/^[\s]*\d+[.)]/m.test(prompt)) {
    score += 15;
  }

  // Check for sections/headers (e.g., "Requirements:", "Features:")
  if (/:$|:\n/m.test(prompt)) {
    score += 10;
  }

  // Check for commas separating items (basic list)
  const commaCount = (prompt.match(/,/g) || []).length;
  if (commaCount >= 2) {
    score += 5;
  }

  return Math.min(100, score);
}

/**
 * Score prompt creativity (0-100)
 * Rewards creative, innovative, or unique language
 * Creative prompts often lead to more interesting results
 */
function scoreCreativity(prompt: string): number {
  const lowerPrompt = prompt.toLowerCase();

  // Creative and descriptive words
  const creativeWords = [
    'unique', 'innovative', 'creative', 'dynamic', 'interactive',
    'animated', 'smooth', 'elegant', 'sophisticated', 'modern',
    'minimalist', 'vibrant', 'eye-catching', 'stunning', 'beautiful',
    'professional', 'polished', 'refined', 'sleek', 'futuristic',
  ];

  // Count creative word occurrences
  const creativeCount = creativeWords.reduce((count, word) => {
    if (lowerPrompt.includes(word)) {
      return count + 1;
    }
    return count;
  }, 0);

  // Base score of 50, plus 10 points per creative word (max 100)
  return Math.min(100, 50 + creativeCount * 10);
}

/**
 * Get detailed breakdown of prompt weaknesses
 * Returns specific suggestions for improvement
 */
export function getPromptWeaknesses(prompt: string, score: PromptScore): string[] {
  const weaknesses: string[] = [];

  if (score.length < 60) {
    if (prompt.length < 20) {
      weaknesses.push('Prompt is too short. Add more details about what you want.');
    } else {
      weaknesses.push('Prompt is very long. Consider simplifying or breaking it into parts.');
    }
  }

  if (score.clarity < 70) {
    weaknesses.push('Use more specific language. Avoid vague words like "some", "good", "nice".');
  }

  if (score.specificity < 70) {
    weaknesses.push('Add specific details: numbers, colors, sizes, measurements, or time durations.');
  }

  if (score.structure < 60) {
    weaknesses.push('Organize your prompt with line breaks, bullet points, or numbered lists.');
  }

  if (score.creativity < 60) {
    weaknesses.push('Use more descriptive and creative language (e.g., "elegant", "dynamic", "sleek").');
  }

  return weaknesses;
}
