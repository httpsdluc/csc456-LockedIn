import { defineConfig, devices } from "@playwright/test";

// BASE_URL points the demo-mode UI suite at an already-running site. Production
// heartbeat checks use playwright.heartbeat.config.ts instead. When BASE_URL is
// unset we start three Next.js apps from ../web ourselves: demo mode, mocked API
// and Workouts.
const externalUrl = process.env.BASE_URL;
const localPort = 3100;
const baseURL = externalUrl ?? `http://localhost:${localPort}`;
const webDir = process.env.WEB_DIR ?? "../web";
// The Workouts page needs an API base URL, and NEXT_PUBLIC_API_URL is fixed when the
// app starts, so workouts.spec.ts gets its own dev server. Its API calls are mocked
// with page.route, so the host never has to exist. Skipped against external sites.
const workoutsPort = 3102;
const workoutsURL = `http://localhost:${workoutsPort}`;
const workoutsSpec = /workouts\.spec\.ts/;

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
    { name: "desktop", testIgnore: [apiSpecs, workoutsSpec], use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", testIgnore: [apiSpecs, workoutsSpec], use: { ...devices["Pixel 5"] } },
    ...(externalUrl ? [] : [
      { name: "api-desktop", testMatch: apiSpecs, use: { ...devices["Desktop Chrome"], baseURL: apiURL } },
      { name: "api-mobile", testMatch: apiSpecs, use: { ...devices["Pixel 5"], baseURL: apiURL } },
      { name: "workouts-desktop", testMatch: workoutsSpec, use: { ...devices["Desktop Chrome"], baseURL: workoutsURL } },
      { name: "workouts-mobile", testMatch: workoutsSpec, use: { ...devices["Pixel 5"], baseURL: workoutsURL } },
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
      }, {
        command: `npm --prefix ${webDir} run dev -- --port ${workoutsPort}`,
        // Waiting on /workouts makes the dev server compile the page before tests start.
        url: `${workoutsURL}/workouts`,
        env: { NEXT_PUBLIC_API_URL: "http://api.e2e.test", NEXT_DIST_DIR: ".next-workouts" },
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
      }],
});
