import { defineConfig, devices } from "@playwright/test";

// BASE_URL points the demo-mode UI suite at an already-running site. Production
// heartbeat checks use playwright.heartbeat.config.ts instead. When BASE_URL is
// unset we start the Next.js app from ../web ourselves.
const externalUrl = process.env.BASE_URL;
const localPort = 3100;
const baseURL = externalUrl ?? `http://localhost:${localPort}`;
const webDir = process.env.WEB_DIR ?? "../web";

// API mode is fixed at startup. Use a separate app with a fake origin for
// intercepted requests, and never run these specs against an external site.
const apiPort = 3101;
const apiURL = `http://localhost:${apiPort}`;
const apiSpecs = /profile-api\.spec\.ts$/;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  failOnFlakyTests: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ["list"],
    ["json", { outputFile: "results/results.json" }],
    ["html", { open: "never" }],
  ],
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", testIgnore: apiSpecs, use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", testIgnore: apiSpecs, use: { ...devices["Pixel 5"] } },
    ...(externalUrl ? [] : [
      { name: "api-desktop", testMatch: apiSpecs, use: { ...devices["Desktop Chrome"], baseURL: apiURL } },
      { name: "api-mobile", testMatch: apiSpecs, use: { ...devices["Pixel 5"], baseURL: apiURL } },
    ]),
  ],
  webServer: externalUrl
    ? undefined
    : [{
        // CI builds first (see .github/workflows/ci.yml), so `start` is enough there.
        command: process.env.CI
          ? `npm --prefix ${webDir} run start -- --port ${localPort}`
          : `npm --prefix ${webDir} run dev -- --port ${localPort}`,
        url: baseURL,
        env: { NEXT_PUBLIC_API_URL: "" },
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      }, {
        command: `npm --prefix ${webDir} run dev -- --port ${apiPort}`,
        // Waiting on /profile makes the dev server compile the page before tests start.
        url: `${apiURL}/profile`,
        env: { NEXT_PUBLIC_API_URL: "http://api.e2e.test", NEXT_DIST_DIR: ".next-api" },
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
      }],
});
