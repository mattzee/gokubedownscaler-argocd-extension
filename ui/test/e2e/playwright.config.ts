import {defineConfig, devices} from '@playwright/test';

// End-to-end tests: real Argo CD, the real extension and real downscalers on
// Docker Desktop. They need the e2e setup: make test-e2e from the repo root brings it
// up, runs these and takes it down again.
//
// Headless by default. HEADED=1 opens Chromium and slows each step down so you
// can watch (PWSLOWMO milliseconds, default 400).
const headed = process.env.HEADED === '1';

export default defineConfig({
    testDir: '.',
    testMatch: '*.spec.ts',
    projects: [{name: 'e2e · needs the e2e setup'}],
    workers: 1,
    reporter: [['list']],
    outputDir: 'test-results',
    use: {
        ...devices['Desktop Chrome'],
        ignoreHTTPSErrors: true,
        headless: !headed,
        launchOptions: {slowMo: headed ? Number(process.env.PWSLOWMO || 400) : 0},
        viewport: {width: 1500, height: 950},
        // Headless runs keep a trace and video when a test fails, to see what happened.
        trace: headed ? 'off' : 'retain-on-failure',
        video: headed ? 'off' : 'retain-on-failure'
    }
});
