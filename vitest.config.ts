import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The whole suite runs files in parallel, and a page under that load can take more than the
    // Testing Library default of one second to show what a test waits for.
    setupFiles: ['./vitest.setup.ts'],
    globalSetup: ['./vitest.global-setup.ts'],
  },
})
