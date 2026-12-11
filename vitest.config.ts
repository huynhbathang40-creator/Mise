import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const domGlobs = [
  'src/app/**/*.test.{ts,tsx}',
  'src/ui/**/*.test.{ts,tsx}',
  'src/agents/**/*.test.{ts,tsx}',
  'src/locales/**/*.test.{ts,tsx}',
  'tests/unit/{app,ui,agents,locales}/**/*.test.{ts,tsx}',
];

export default defineConfig({
  plugins: [react()],
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: domGlobs,
          setupFiles: ['./vitest.setup.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          // Fake salt so the Function tests can hash rate-limit keys (a real one is a Netlify secret; ratelimit.ts fails safe without it).
          env: { RATE_LIMIT_SALT: 'vitest-only-rate-limit-salt' },
          include: ['src/**/*.test.ts', 'tests/**/*.test.ts', 'netlify/**/*.test.ts'],
          exclude: [...domGlobs, 'tests/e2e/**', 'node_modules/**'],
        },
      },
    ],
  },
});
