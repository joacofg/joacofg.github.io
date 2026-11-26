import { defineConfig, devices } from '@playwright/test';

// A port of its own, so the tests never hit a dev server on 4321.
const port = 4329;

export default defineConfig({
  testDir: 'tests/e2e',
  use: {
    baseURL: `http://localhost:${port}`,
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      // A touch phone on Chromium (mobile viewport, touch events, phone user agent) at 375x812.
      name: 'phone',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 375, height: 812 },
        screen: { width: 375, height: 812 },
      },
    },
  ],
  webServer: {
    // --ignore-lock keeps `astro preview` in the foreground: when Astro detects a
    // coding agent it otherwise detaches into a background server that outlives
    // the test run and serves a stale build to the next one.
    command: `npm run build && npm run preview -- --port ${port} --ignore-lock`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
  },
});
