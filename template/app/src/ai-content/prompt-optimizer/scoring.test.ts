import { describe, it, expect } from 'vitest';
import { calculatePromptScore, getPromptWeaknesses } from './scoring';

describe('calculatePromptScore', () => {
  describe('length scoring', () => {
    it('should give low score for very short prompts', () => {
      const score = calculatePromptScore('Hi');
      expect(score.length).toBeLessThan(40);
    });

    it('should give medium score for short prompts', () => {
      // 20-50 characters falls into "Short but acceptable" range (score 60)
      const score = calculatePromptScore('Create a button with rounded corners');
      expect(score.length).toBeGreaterThanOrEqual(60);
      expect(score.length).toBeLessThan(100);
    });

    it('should give high score for optimal length prompts', () => {
      const prompt = 'Create a beautiful red button with rounded corners, a hover effect that makes it scale up slightly, and a shadow that appears on click';
      const score = calculatePromptScore(prompt);
      expect(score.length).toBe(100);
    });

    it('should give lower score for very long prompts', () => {
      const prompt = 'a'.repeat(1500);
      const score = calculatePromptScore(prompt);
      expect(score.length).toBeLessThan(100);
    });
  });

  describe('clarity scoring', () => {
    it('should penalize vague words', () => {
      const score = calculatePromptScore('Make something good and nice');
      expect(score.clarity).toBeLessThan(80);
    });

    it('should reward clear, direct language', () => {
      const score = calculatePromptScore('Create a 200px wide red button');
      expect(score.clarity).toBe(100);
    });

    it('should handle multiple vague words', () => {
      const score = calculatePromptScore('I want some really good stuff that is very nice');
      expect(score.clarity).toBeLessThan(50);
    });
  });

  describe('specificity scoring', () => {
    it('should reward numbers', () => {
      const score = calculatePromptScore('Create 3 buttons');
      expect(score.specificity).toBeGreaterThan(60);
    });

    it('should reward color mentions', () => {
      const score = calculatePromptScore('Make it red and blue');
      expect(score.specificity).toBeGreaterThan(60);
    });

    it('should reward hex colors', () => {
      const score = calculatePromptScore('Use color #FF5733');
      expect(score.specificity).toBeGreaterThan(60);
    });

    it('should reward size specifications', () => {
      const score = calculatePromptScore('Width: 200px, height: 50px');
      expect(score.specificity).toBeGreaterThan(70);
    });

    it('should reward time specifications', () => {
      const score = calculatePromptScore('Animation duration: 2s');
      expect(score.specificity).toBeGreaterThan(60);
    });

    it('should combine multiple specific details', () => {
      const prompt = 'Create a 200px wide red button with 50px height and 2s animation';
      const score = calculatePromptScore(prompt);
      expect(score.specificity).toBeGreaterThan(90);
    });
  });

  describe('structure scoring', () => {
    it('should reward line breaks', () => {
      // 3+ line breaks gives score > 60: base 50 + min(20, 3*5) = 65
      const prompt = 'Line 1\nLine 2\nLine 3\nLine 4';
      const score = calculatePromptScore(prompt);
      expect(score.structure).toBeGreaterThan(60);
    });

    it('should reward bullet points', () => {
      const prompt = '- Item 1\n- Item 2\n- Item 3';
      const score = calculatePromptScore(prompt);
      expect(score.structure).toBeGreaterThan(70);
    });

    it('should reward numbered lists', () => {
      const prompt = '1. First\n2. Second\n3. Third';
      const score = calculatePromptScore(prompt);
      expect(score.structure).toBeGreaterThan(70);
    });

    it('should reward section headers', () => {
      const prompt = 'Requirements:\n- Item 1\nFeatures:\n- Item 2';
      const score = calculatePromptScore(prompt);
      expect(score.structure).toBeGreaterThan(80);
    });
  });

  describe('creativity scoring', () => {
    it('should reward creative words', () => {
      const score = calculatePromptScore('Create an elegant, dynamic button');
      expect(score.creativity).toBeGreaterThan(60);
    });

    it('should combine multiple creative words', () => {
      const prompt = 'Design a stunning, modern, minimalist interface with sleek animations';
      const score = calculatePromptScore(prompt);
      expect(score.creativity).toBeGreaterThan(80);
    });
  });

  describe('overall scoring', () => {
    it('should give high score for well-structured prompts', () => {
      const prompt = `Create a red button with:
- Width: 200px
- Height: 50px
- Rounded corners: 8px
- Smooth hover animation (2s)`;
      const score = calculatePromptScore(prompt);
      expect(score.overall).toBeGreaterThan(80);
    });

    it('should give low score for vague prompts', () => {
      const score = calculatePromptScore('Make something nice');
      expect(score.overall).toBeLessThan(60);
    });

    it('should give medium score for average prompts', () => {
      const prompt = 'Create a button that looks good and has some animation';
      const score = calculatePromptScore(prompt);
      expect(score.overall).toBeGreaterThanOrEqual(50);
      expect(score.overall).toBeLessThan(80);
    });
  });
});

describe('getPromptWeaknesses', () => {
  it('should identify short prompts', () => {
    const prompt = 'Hi';
    const score = calculatePromptScore(prompt);
    const weaknesses = getPromptWeaknesses(prompt, score);
    expect(weaknesses.some(w => w.includes('too short'))).toBe(true);
  });

  it('should identify vague language', () => {
    // Need 4+ vague words to trigger clarity < 70 which adds "specific language" weakness
    const prompt = 'Make something good and really nice, very good stuff';
    const score = calculatePromptScore(prompt);
    const weaknesses = getPromptWeaknesses(prompt, score);
    expect(weaknesses.some(w => w.includes('specific language'))).toBe(true);
  });

  it('should identify lack of specificity', () => {
    const prompt = 'Create a button';
    const score = calculatePromptScore(prompt);
    const weaknesses = getPromptWeaknesses(prompt, score);
    expect(weaknesses.some(w => w.includes('specific details'))).toBe(true);
  });

  it('should identify poor structure', () => {
    const prompt = 'Create a button that is red and has animation';
    const score = calculatePromptScore(prompt);
    const weaknesses = getPromptWeaknesses(prompt, score);
    expect(weaknesses.some(w => w.includes('Organize'))).toBe(true);
  });

  it('should return empty array for excellent prompts', () => {
    const prompt = `Create a stunning red button with:
- Width: 200px
- Height: 50px
- Rounded corners: 8px
- Smooth hover animation (2s duration)`;
    const score = calculatePromptScore(prompt);
    const weaknesses = getPromptWeaknesses(prompt, score);
    expect(weaknesses.length).toBe(0);
  });
});
