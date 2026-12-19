const { defineConfig, devices } = require("@playwright/test");

// Headless by default. HEADED=1 opens Chromium and slows each step down so you
// can watch it (PWSLOWMO milliseconds, default 400). make -C rig e2e HEADED=1
const headed = process.env.HEADED === "1";

module.exports = defineConfig({
  testDir: ".",
  // End-to-end: real Argo CD, the real extension and downscalers on Docker
  // Desktop. Needs the rig (make -C rig up), or use make test-e2e from the root.
  projects: [{ name: "e2e · needs the rig" }],
  workers: 1,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    ignoreHTTPSErrors: true,
    headless: !headed,
    launchOptions: { slowMo: headed ? Number(process.env.PWSLOWMO || 400) : 0 },
    viewport: { width: 1500, height: 950 },
    // Headless runs keep a trace and video when a test fails, to see what happened.
    trace: headed ? "off" : "retain-on-failure",
    video: headed ? "off" : "retain-on-failure",
  },
});
