const { defineConfig, devices } = require("@playwright/test");

module.exports = defineConfig({
  testDir: ".",
  workers: 1,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    ignoreHTTPSErrors: true,
    headless: false,
    launchOptions: { slowMo: Number(process.env.PWSLOWMO || 400) },
    viewport: { width: 1500, height: 950 },
  },
});
