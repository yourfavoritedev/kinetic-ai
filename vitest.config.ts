import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'eval/tests/**/*.test.ts',
      'src/agents/**/*.test.ts',
    ],
  },
});
