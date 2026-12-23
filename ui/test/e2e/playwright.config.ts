import {defineConfig, devices} from '@playwright/test';

// End-to-end tests: real Argo CD, the real extension and real downscalers on
// Docker Desktop. They need the e2e setup, brought up once with
// make -C e2e-setup up. Before each run, global-setup.ts checks it is up and
// loads the current extension build into Argo CD if it has changed.
//
// Headless by default. HEADED=1 opens Chromium and slows each step down so you
// can watch (PWSLOWMO milliseconds, default 400).
const headed = process.env.HEADED === '1';
// VIDEO=1 records every test, slowed down in the same way, to show to others.
const video = process.env.VIDEO === '1';
const size = {width: 1500, height: 950};

export default defineConfig({
    globalSetup: './global-setup.ts',
    testDir: '.',
    testMatch: '*.spec.ts',
    projects: [{name: 'e2e · needs the e2e setup'}],
    workers: 1,
    reporter: [['list'], ['html', {open: 'never', outputFolder: 'playwright-report'}], ['junit', {outputFile: '../../../reports/e2e.xml', includeProjectInTestName: true}]],
    outputDir: '../../../reports/e2e-files',
    use: {
        ...devices['Desktop Chrome'],
        ignoreHTTPSErrors: true,
        headless: !headed,
        launchOptions: {slowMo: headed || video ? Number(process.env.PWSLOWMO || 400) : 0},
        viewport: size,
        // Kept when a test fails, to see what happened. Headed runs only keep the screenshot,
        // unless VIDEO=1.
        screenshot: 'only-on-failure',
        trace: headed ? 'off' : 'retain-on-failure',
        video: video ? {mode: 'on', size} : headed ? 'off' : 'retain-on-failure'
    }
});
