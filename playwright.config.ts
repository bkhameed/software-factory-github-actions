import { defineConfig } from '@playwright/test';

const port = Number(process.env.SITE_PORT ?? 4173);

// Tests run against the production build, so run `npm run build` first.
export default defineConfig({
  testDir: './tests',
  forbidOnly: true,
  retries: 0,
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 1000, height: 500 } },
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --strictPort --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
