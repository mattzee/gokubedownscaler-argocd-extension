import {defineConfig, devices} from '@playwright/test';

// Integration tests: the built extension in a harness page with a fake Argo CD
// API (fake-argo.ts), no cluster. Once per React version Argo CD ships, each
// loaded through that version's concatenation framing. The end-to-end tests,
// against a real Argo CD and downscalers, are in ../e2e.
export default defineConfig({
    // Builds the extension first, however the tests are started.
    globalSetup: './global-setup.ts',
    testDir: '.',
    testMatch: '*.spec.ts',
    timeout: 15_000,
    expect: {timeout: 5_000},
    fullyParallel: true,
    reporter: [['list'], ['html', {open: 'never', outputFolder: 'playwright-report'}], ['junit', {outputFile: '../../../reports/integration.xml', includeProjectInTestName: true}]],
    outputDir: '../../../reports/integration-files',
    use: {
        baseURL: 'http://127.0.0.1:5179',
        // Kept when a test fails, to see what happened.
        screenshot: 'only-on-failure',
        trace: 'retain-on-failure',
        timezoneId: 'UTC',
        locale: 'en-US'
    },
    webServer: {
        // Serves ui/: the harness, the host bundles and the built extension.
        command: 'npx http-server ../.. -p 5179 -c-1 -s',
        url: 'http://127.0.0.1:5179/test/integration/harness.html',
        reuseExistingServer: !process.env.CI,
        timeout: 30_000
    },
    projects: [
        {name: 'integration · react16', use: {...devices['Desktop Chrome']}, metadata: {react: '16', framing: 'raw', argocd: '3.4'}},
        {name: 'integration · react19', use: {...devices['Desktop Chrome']}, metadata: {react: '19', framing: 'try', argocd: '3.5'}}
    ]
});
