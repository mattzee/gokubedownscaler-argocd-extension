import {defineConfig} from '@playwright/test';
import integration from '../integration/playwright.config';

// Screen tests: every screen, in both themes, compared with the approved picture in
// approved/. They use the integration tests' page and fake Argo CD API.
//
// Fonts look a little different on each system, so the pictures are made and compared
// in Playwright's own container, on a laptop and on GitHub alike: make test-screens.
export default defineConfig({
    ...integration,
    globalSetup: '../integration/global-setup.ts',
    testDir: '.',
    reporter: [['list'], ['html', {open: 'never', outputFolder: 'playwright-report'}], ['junit', {outputFile: '../../../reports/screens.xml', includeProjectInTestName: true}]],
    outputDir: '../../../reports/screens-files',
    snapshotPathTemplate: '{testDir}/approved/{arg}{ext}',
    expect: {
        ...integration.expect,
        // Playwright's usual 0.2 lets a slightly different green through.
        toHaveScreenshot: {threshold: 0.02, animations: 'disabled'}
    },
    projects: (integration.projects || []).map(p => ({...p, name: (p.name || '').replace('integration', 'screens'), metadata: {...p.metadata, styles: 'argo'}}))
});
