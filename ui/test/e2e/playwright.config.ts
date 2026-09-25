import {defineConfig, devices} from '@playwright/test';

// The built extension in the harness host, once per React version Argo CD
// ships, each loaded through that version's concatenation framing.
export default defineConfig({
    testDir: '.',
    testMatch: '*.spec.ts',
    timeout: 15_000,
    expect: {timeout: 5_000},
    fullyParallel: true,
    reporter: [['list'], ['html', {open: 'never', outputFolder: 'playwright-report'}]],
    outputDir: 'test-results',
    use: {
        baseURL: 'http://127.0.0.1:5179',
        trace: 'retain-on-failure',
        timezoneId: 'UTC',
        locale: 'en-US'
    },
    webServer: {
        // Serves ui/: the harness, the host bundles and the built extension.
        command: 'npx http-server ../.. -p 5179 -c-1 -s',
        url: 'http://127.0.0.1:5179/test/e2e/harness.html',
        reuseExistingServer: !process.env.CI,
        timeout: 30_000
    },
    projects: [
        {name: 'react16', use: {...devices['Desktop Chrome']}, metadata: {react: '16', framing: 'raw', argocd: '3.4'}},
        {name: 'react19', use: {...devices['Desktop Chrome']}, metadata: {react: '19', framing: 'try', argocd: '3.5'}}
    ]
});
