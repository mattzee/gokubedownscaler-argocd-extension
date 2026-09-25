// @ts-check
const { defineConfig, devices } = require("@playwright/test");

// Tier 2 serves the host harness over a local static server so the extension's
// fetch() to /extensions/parking/... can be intercepted with page.route().
module.exports = defineConfig({
  testDir: "./specs",
  timeout: 15_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:5178",
    trace: "on-first-retry",
  },
  webServer: {
    // Serve this test dir (harness.html + ../src/extension-parking.js are reachable).
    command: "npx --yes http-server .. -p 5178 -c-1 --silent",
    url: "http://127.0.0.1:5178/test/harness.html",
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
