import { GoogleGenerativeAI } from '@google/generative-ai';
import type { JudgeResult } from '../judges/prompts.ts';

export async function callJudge(
  apiKey: string,
  prompt: string,
): Promise<JudgeResult> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-pro',
    generationConfig: { responseMimeType: 'application/json' },
  });
  const result = await model.generateContent(prompt);
  const text = result.response.text();
  return JSON.parse(text) as JudgeResult;
}
