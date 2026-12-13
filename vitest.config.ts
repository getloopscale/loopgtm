import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The whole suite runs files in parallel, and a page under that load can take more than the
    // Testing Library default of one second to show what a test waits for.
    setupFiles: ['./vitest.setup.ts'],
    // The same load slows the integration tests, which wait on Postgres and on jobs: with every
    // core busy, a test that takes well under a second alone went past the 5 second default (#14).
    testTimeout: 30_000,
    hookTimeout: 30_000,
    globalSetup: ['./vitest.global-setup.ts'],
  },
})
