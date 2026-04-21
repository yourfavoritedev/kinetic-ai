import { describe, it, expect, vi } from 'vitest';
import { callJudge } from '../runner/judge.ts';

vi.mock('@google/generative-ai', () => {
  const generateContent = vi.fn();
  return {
    GoogleGenerativeAI: vi.fn(function() {
      return {
        getGenerativeModel: vi.fn().mockReturnValue({ generateContent }),
      };
    }),
    _generateContent: generateContent,
  };
});

describe('callJudge', () => {
  it('parses a pass result from the judge model', async () => {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const instance = new (GoogleGenerativeAI as any)('key');
    const model = instance.getGenerativeModel({});
    model.generateContent.mockResolvedValueOnce({
      response: {
        text: () => JSON.stringify({ pass: true, score: 0.9, reasoning: 'notes cited weight correctly' }),
      },
    });

    const result = await callJudge('fake-key', 'some prompt');
    expect(result.pass).toBe(true);
    expect(result.score).toBe(0.9);
    expect(result.reasoning).toBe('notes cited weight correctly');
  });

  it('parses a fail result from the judge model', async () => {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const instance = new (GoogleGenerativeAI as any)('key');
    const model = instance.getGenerativeModel({});
    model.generateContent.mockResolvedValueOnce({
      response: {
        text: () => JSON.stringify({ pass: false, score: 0.1, reasoning: 'no weight cited' }),
      },
    });

    const result = await callJudge('fake-key', 'some prompt');
    expect(result.pass).toBe(false);
    expect(result.score).toBe(0.1);
  });
});
