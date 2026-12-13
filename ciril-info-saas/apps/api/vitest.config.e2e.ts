import { generateKeyPairSync } from 'node:crypto';
import { defineConfig } from 'vitest/config';

// A throwaway key for the AI assistant tokens, so their tests run without a real one.
const assistantKey = Buffer.from(
  generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
).toString('base64');

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Set before any module is imported (ConfigModule validates at import time).
    env: { THROTTLE_DISABLED: 'true', LOG_LEVEL: 'error', NODE_ENV: 'test', ASSISTANT_JWT_PRIVATE_KEY: assistantKey, GOOGLE_CLIENT_ID: 'test-google-client', GOOGLE_CLIENT_SECRET: 'test-google-secret' },
    // Suites share one database; run files one at a time for deterministic data.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
