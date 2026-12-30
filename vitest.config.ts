import { defineConfig } from 'vitest/config';

// There is no tsconfig.json, so there are no path aliases to mirror. If one is
// added with "paths", repeat them here under `resolve.alias`.
export default defineConfig({
  test: {
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'https://app.test/' } },
    include: ['tests/**/*.test.{js,jsx,ts,tsx}'],
    setupFiles: ['tests/helpers/setup.js'],
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx,ts,tsx}'],
      reporter: ['text', 'html', 'json-summary', 'json'],
      reportsDirectory: 'coverage',
      reportOnFailure: true,
      thresholds: { functions: 100 },
    },
  },
});
