// Compares every screen with its approved picture. If one was meant to change, look at
// the difference in the report, then run make approve-screens and commit the new picture.
import {expect, test, type Page} from '@playwright/test';
import {ANN, deploy, fixtures, iso, JUL_NOW, MIN, NS, span} from '../fixtures';
import type {FakeCluster} from '../integration/fake-argo';
import {byPerson, mount, pausedAnn, pausingMix, resumingStuck, type Kind} from '../integration/harness';

test.skip(process.platform !== 'linux', 'The approved pictures are made on Linux. Run make test-screens.');
test.use({timezoneId: 'Pacific/Auckland', viewport: {width: 1200, height: 900}});

const ran = (action: string, at: number) => [{reason: 'ResourceActionRan', message: `sam.lee ran action ${action} on resource /Namespace/${NS}`, lastTimestamp: iso(at)}];

const clusters: Record<string, FakeCluster> = {
    'on-schedule': fixtures.scheduled,
    'always-running': fixtures.alwaysUp,
    'paused-by-schedule': fixtures.paused,
    'paused-by-someone': byPerson(ran('pause', JUL_NOW - 25 * MIN)),
    'paused-until-resumed': fixtures.pausedOpen,
    'started-by-someone': {
        ...fixtures.settledOnDemand,
        annotations: {...pausedAnn, [ANN.fu]: span(JUL_NOW - 25 * MIN, JUL_NOW + 95 * MIN)},
        events: ran('resume', JUL_NOW - 25 * MIN)
    },
    'on-demand-only': fixtures.noTimezone,
    'hours-unreadable': fixtures.hoursUnreadable,
    'pause-planned': fixtures.pausePlanned,
    'pausing': pausingMix,
    'starting': fixtures.starting,
    'resuming': resumingStuck,
    'needs-attention': fixtures.misconfigured,
    'locked': fixtures.pinned,
    'unknown': {now: JUL_NOW, annotations: {[ANN.enabled]: 'true'}, workloads: [deploy('web', 2, 2)]}
};

// Waits for the screen to load, then compares it.
async function compare(page: Page, kind: Kind, name: string, theme: string) {
    await page.evaluate(c => document.body.classList.add(...c), [`theme-${theme}`, `screen-${kind}`]);
    await expect(page.locator('#root i.fa').first()).toBeVisible();
    const picture = `${kind}-${name}-${theme}.png`;
    await expect(page.locator('#root')).toHaveScreenshot(picture);
    // It matches, so show the approved picture in the report.
    await test.info().attach(picture, {path: test.info().snapshotPath(picture, {kind: 'screenshot'})});
}

for (const theme of ['light', 'dark']) {
    for (const kind of ['statusPanel', 'flyout', 'appView'] as Kind[]) {
        for (const [name, cluster] of Object.entries(clusters)) {
            test(`${kind}, ${name}, ${theme}`, async ({page}) => {
                await mount(page, kind, cluster, name === 'unknown' ? {failWorkloads: ['Deployment/web']} : undefined);
                await compare(page, kind, name, theme);
            });
        }
    }
    test(`statusPanel, argo-unreachable, ${theme}`, async ({page}) => {
        const fake = await mount(page, 'statusPanel', fixtures.paused);
        await expect(page.locator('#root')).toContainText('Paused');
        fake.failReads = true;
        await expect(page.locator('#root')).toContainText(/out of date/i, {timeout: 8000});
        await compare(page, 'statusPanel', 'argo-unreachable', theme);
    });
}
