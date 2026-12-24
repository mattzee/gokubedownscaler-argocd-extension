// Clicks the real extension in the e2e setup's Argo CD, then checks with kubectl what
// the downscaler really did to the pods. Run it with make test-e2e.
import {expect, test} from '@playwright/test';
import {clickAction, demo, exceptionCard, expectCard, FORCE_DOWN, FORCE_UP, openApp, openFlyout, picture} from './demo';

const APP = process.env.ARGO_APP_NAME || 'pause-demo-fork';
// The demo's 5 pods plus the 7 data-service pods; the e2e setup's Makefile sets it.
const ns = demo(process.env.PAUSE_NS || APP, Number(process.env.WANT_UP || 12));

test.describe.configure({mode: 'serial'});
test.setTimeout(20 * 60_000);

test.beforeAll(() => ns.clearWindows());
test.afterAll(() => ns.clearWindows());

test('pause, resume and go back to the schedule by clicking the extension in Argo CD', async ({page}) => {
    await test.step('the namespace is up before the test', async () => {
        await ns.allReady(10 * 60_000);
    });

    await test.step('the PAUSE panel shows Running', async () => {
        const s = await openApp(page, APP);
        await expect(s).toContainText(/Running/);
        await picture(page, 'Running');
    });

    await test.step('click PAUSE in the flyout', async () => {
        await openFlyout(page);
        await expect(exceptionCard(page)).toHaveCount(0);
        await clickAction(page, /^PAUSE (FOR|UNTIL|INDEFINITELY)/);
        await expect(page.getByText(/pause saved|paused until someone resumes it/i)).toBeVisible({timeout: 30_000});
    });

    await test.step('the exception card says it was paused by hand', async () => {
        await expectCard(page, 'Paused by hand');
        await picture(page, 'Paused by hand');
    });

    await test.step('the downscaler drains every pod, data tier included', async () => {
        await ns.noPods(8 * 60_000);
    });

    await test.step('the PAUSE panel shows Paused', async () => {
        const s = await openApp(page, APP);
        await expect(s).toContainText(/Paused/, {timeout: 60_000});
        await picture(page, 'Paused');
    });

    await test.step('click RESUME in the flyout', async () => {
        await openFlyout(page);
        await clickAction(page, /^RESUME/);
        await expect(page.getByText(/resume saved/i)).toBeVisible({timeout: 30_000});
    });

    await test.step('the exception card says it was started by hand', async () => {
        await expectCard(page, 'Started by hand');
        await picture(page, 'Started by hand');
    });

    await test.step('every pod comes back, data tier included', async () => {
        await ns.allReady(10 * 60_000);
    });

    await test.step('the PAUSE panel shows Running again', async () => {
        const s = await openApp(page, APP);
        await expect(s).toContainText(/Running/, {timeout: 60_000});
        await picture(page, 'Running on demand');
    });

    await test.step('click "Put it back on its schedule" in the exception card', async () => {
        await openFlyout(page);
        await clickAction(page, /^Put it back on its schedule/);
        await expect(page.getByText(/back on its normal schedule/i)).toBeVisible({timeout: 30_000});
        await expect(exceptionCard(page)).toHaveCount(0);
        await picture(page, 'Back on its schedule');
    });

    await test.step('the namespace follows its schedule again, with every pod still up', async () => {
        const annotations = ns.annotations();
        expect(annotations).not.toHaveProperty([FORCE_UP]);
        expect(annotations).not.toHaveProperty([FORCE_DOWN]);
        await expect(await openApp(page, APP)).toContainText(/On schedule/, {timeout: 60_000});
        await ns.allReady(60_000);
    });
});
