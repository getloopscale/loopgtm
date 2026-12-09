import { defineConfig } from 'vitest/config'

/** The evaluations: real model calls, left out of `npm test`. */
export default defineConfig({
  test: {
    include: ['src/**/*.eval.ts'],
    testTimeout: 60 * 60_000,
  },
})
