// Every situation the design shows, on real Argo CD with a real downscaler: running
// hours, on demand, and what goes wrong. The tests run at the same time, each on a small
// demo of its own that stock GoKubeDownscaler scales. docs/test-scenarios.md lists them.
import {expect, test, type Locator, type Page} from '@playwright/test';
import {
    argoPanel,
    box,
    clickAction,
    demo,
    endsAt,
    exceptionCard,
    expectCard,
    FORCE_DOWN,
    FORCE_UP,
    kubectl,
    openApp,
    openArgo,
    openFlyout,
    pausePanel,
    picture,
    scheduleCard,
    until
} from './demo';
import {smallDemo} from './cluster';

// Playwright numbers the tests running at the same time from 0.
const APP = smallDemo(Number(process.env.TEST_PARALLEL_INDEX || 0));
const ALWAYS_ON = 'Mon-Sun 00:00-24:00 UTC';
const MIN = 60_000;
// The downscaler looks every 30 seconds; the rest is for pods to start or stop.
const SETTLE = 3 * MIN;
const ns = demo(APP, 5);

const service = (page: Page) => box(page, 'Services').getByRole('listitem').filter({hasText: 'worker'});

// Running hours come from Git, so set them where Argo CD reads them: it would undo a
// change made on the namespace. null goes back to the demo's own, always on; 'never' is only on demand.
async function setHours(hours: string | null) {
    kubectl('-n', 'argocd', 'patch', 'applications.argoproj.io', APP, '--type=merge', '-p', JSON.stringify({spec: {source: {helm: {valuesObject: {uptime: hours}}}}}));
    const want = hours ?? ALWAYS_ON;
    await until(
        `${APP}: running hours are ${want}`,
        () => {
            const now = ns.annotations()['downscaler/uptime'] || '';
            return {ok: now === want, now};
        },
        2 * MIN
    );
}

// Every day between two times, in a zone where it is about noon now, so that running
// hours a few hours either side never cross midnight.
function daily(from: number, to: number): string {
    const offset = 12 - new Date().getUTCHours();
    const at = (ms: number) => new Date(ms + offset * 60 * MIN).toISOString().slice(11, 16);
    // Etc/GMT names have their sign the other way round.
    const zone = offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
    return `Mon-Sun ${at(from)}-${at(to)} ${zone}`;
}

const wholeMinute = (ms: number) => Math.ceil(ms / MIN) * MIN;
// The time as the panel shows it to whoever is looking.
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'});
const timed = (from: number, to: number) => [from, to].map(ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z')).join(' - ');
const windowEnd = (annotation: string) => Date.parse(annotation.split(' - ')[1]);

// Hours that ended an hour ago, so it is outside them until this time tomorrow, less two hours.
async function closeForToday() {
    const now = wholeMinute(Date.now());
    const opened = now - 120 * MIN;
    await setHours(daily(opened, now - 60 * MIN));
    await ns.noPods(SETTLE);
    return {opensAt: clock(opened)};
}

const placeWorker = (nodeSelector: Record<string, string | null>) =>
    kubectl('-n', APP, 'patch', 'deployment', 'worker', '--type=merge', '-p', JSON.stringify({spec: {template: {spec: {nodeSelector}}}}));

// Back to how the demo starts, whatever an earlier run left behind.
async function reset() {
    ns.clearWindows();
    placeWorker({'pause-demo/nowhere': null});
    await setHours(null);
}

test.describe.configure({mode: 'parallel'});
test.setTimeout(15 * MIN);

test.beforeEach(async () => {
    await reset();
    await ns.allReady(5 * MIN);
});
test.afterAll(async () => {
    test.setTimeout(3 * MIN);
    await reset();
});

test.describe('schedule', () => {
    test('outside its running hours it is paused, and says when it starts again', async ({page}) => {
        const {opensAt} = await closeForToday();
        const status = await openApp(page, APP);
        await expect(status).toContainText('Paused by schedule', {timeout: MIN});
        await expect(status).toContainText(new RegExp(`Starts again .*${opensAt}`));

        await openFlyout(page);
        await expect(box(page, 'Pause')).toContainText(new RegExp(`Outside its running hours\\. Starts again .*${opensAt}`));
        await expect(scheduleCard(page)).toContainText(new RegExp(`${opensAt}.*starts again`));
        await expect(exceptionCard(page)).toHaveCount(0);
        await picture(page, 'Paused by schedule');
    });

    test('it starts and pauses by itself when its running hours begin and end', async ({page}) => {
        const opens = wholeMinute(Date.now()) + 2 * MIN;
        const closes = opens + 3 * MIN;
        await test.step('before its hours it is paused', async () => {
            await setHours(daily(opens, closes));
            await ns.noPods(opens - Date.now());
            await expect(await openApp(page, APP)).toContainText('Paused by schedule', {timeout: 30_000});
            await picture(page, 'Before its running hours');
        });
        await test.step('its hours begin and it starts', async () => {
            await ns.allReady(opens - Date.now() + 2 * MIN);
            await expect(pausePanel(page)).toContainText(`On schedule · pauses at ${clock(closes)}`, {timeout: 30_000});
            await picture(page, 'Running hours began');
        });
        await test.step('its hours end and it pauses', async () => {
            await ns.noPods(closes - Date.now() + SETTLE);
            await expect(pausePanel(page)).toContainText('Paused by schedule', {timeout: 30_000});
            await picture(page, 'Running hours ended');
        });
    });
});

// Paused, with no running hours: how a namespace that only runs on demand rests.
async function onDemandOnly() {
    await setHours('never');
    await ns.noPods(SETTLE);
}

test.describe('by hand', () => {
    test('run on demand outside its hours, keep it running longer, then put it back', async ({page}) => {
        await closeForToday();
        await openApp(page, APP);
        await openFlyout(page);
        let firstEnd = 0;

        await test.step('resume it for two hours', async () => {
            await clickAction(page, /^RESUME FOR 2H/);
            await expect(page.getByText(/resume saved/i)).toBeVisible({timeout: 30_000});
            await expectCard(page, 'Started by hand');
            firstEnd = windowEnd(ns.annotations()[FORCE_UP]);
            await ns.allReady(SETTLE);
            await expect(pausePanel(page)).toContainText('Running on demand', {timeout: MIN});
            await picture(page, 'Running on demand');
        });
        await test.step('keep it running for four hours instead', async () => {
            // While its services start, the flyout offers a pause, which has a 4h too.
            await page.getByRole('radiogroup', {name: 'Keep running for'}).getByRole('radio', {name: '4h'}).click({timeout: MIN});
            await clickAction(page, /^KEEP RUNNING FOR 4H/);
            await expect.poll(() => windowEnd(ns.annotations()[FORCE_UP]), {timeout: 30_000}).toBeGreaterThan(firstEnd + 60 * MIN);
            await expect(page.getByText('Applying…')).toHaveCount(0);
            await picture(page, 'Kept running for longer');
        });
        await test.step('put it back, and it pauses because it is outside its hours', async () => {
            await clickAction(page, /^Put it back on its schedule/);
            await expect(page.getByText(/back on its normal schedule/i)).toBeVisible({timeout: 30_000});
            await expect(exceptionCard(page)).toHaveCount(0);
            await ns.noPods(SETTLE);
            await expect(pausePanel(page)).toContainText('Paused by schedule', {timeout: MIN});
            await picture(page, 'Back on its schedule');
        });
    });

    test('a timed pause ends by itself', async ({page}) => {
        // The shortest pause the flyout offers is an hour, so this one is set with kubectl.
        const ends = Date.now() + 2 * MIN;
        ns.annotate(`${FORCE_DOWN}=${timed(Date.now() - MIN, ends)}`);
        await openApp(page, APP);
        await openFlyout(page);
        await expectCard(page, 'Paused by hand');
        await ns.noPods(ends - Date.now());
        await expect(pausePanel(page)).toContainText('Paused', {timeout: 30_000});
        await picture(page, 'Paused for a set time');

        await ns.allReady(ends - Date.now() + SETTLE);
        await expect(pausePanel(page)).toContainText('On schedule', {timeout: MIN});
        await expect(exceptionCard(page)).toHaveCount(0);
        await expect(box(page, 'Pause')).toContainText('Running on its normal schedule', {timeout: 30_000});
        await picture(page, 'The pause ended by itself');
    });

    test('paused indefinitely, it stays paused until someone resumes it', async ({page}) => {
        await openApp(page, APP);
        await openFlyout(page);
        await page.getByRole('radio', {name: 'Indefinitely'}).click();
        await clickAction(page, /^PAUSE INDEFINITELY/);
        await expect(page.getByText(/paused until someone resumes it\. its services stop/i)).toBeVisible({timeout: 30_000});
        await expectCard(page, 'Paused by hand', 'Until someone resumes it.');
        expect(ns.annotations()[FORCE_DOWN]).toBe('true');
        await ns.noPods(SETTLE);
        await expect(pausePanel(page)).toContainText('Paused until someone resumes it.', {timeout: MIN});
        await picture(page, 'Paused until someone resumes it');

        await clickAction(page, /^RESUME FOR 2H/);
        await expect(page.getByText(/resume saved/i)).toBeVisible({timeout: 30_000});
        await ns.allReady(SETTLE);
        await expect(pausePanel(page)).toContainText('Running on demand', {timeout: MIN});
        await picture(page, 'Resumed');
        expect(ns.annotations()).not.toHaveProperty([FORCE_DOWN]);
    });
});

test.describe('by hand, and then the schedule', () => {
    test('paused until its running hours next begin, it starts by itself when they do', async ({page}) => {
        // Two spells of running hours today, a minute apart: this one ends soon.
        const opens = wholeMinute(Date.now()) + 5 * MIN;
        await setHours(`${daily(opens - 120 * MIN, opens - MIN)}, ${daily(opens, opens + 120 * MIN)}`);
        await openApp(page, APP);
        await openFlyout(page);
        // The choice already made for you when a namespace has running hours.
        await clickAction(page, new RegExp(`^PAUSE UNTIL .*${clock(opens)}`));
        await expectCard(page, 'Paused by hand', new RegExp(`Until .*${clock(opens)}.*Then it goes back to its schedule`));
        expect(windowEnd(ns.annotations()[FORCE_DOWN])).toBe(opens);
        await ns.noPods(opens - Date.now());
        await picture(page, 'Paused until its running hours begin');

        await ns.allReady(opens - Date.now() + SETTLE);
        await expect(pausePanel(page)).toContainText('On schedule', {timeout: MIN});
        await expect(exceptionCard(page)).toHaveCount(0);
        await picture(page, 'Its running hours began');
    });

    test('a timed pause that ends outside its running hours: it stays paused', async ({page}) => {
        const closes = wholeMinute(Date.now()) + 4 * MIN;
        const ends = closes + MIN;
        await setHours(daily(closes - 120 * MIN, closes));
        await openApp(page, APP);
        await openFlyout(page);
        await page.getByRole('radio', {name: '2h'}).click();
        await endsAt(page, ends);
        await clickAction(page, /^PAUSE FOR 2H/);
        await expectCard(page, 'Paused by hand', new RegExp(`Until .*${clock(ends)}`));
        await ns.noPods(ends - Date.now());

        await expect(pausePanel(page)).toContainText('Paused by schedule', {timeout: ends - Date.now() + MIN});
        await expect(exceptionCard(page)).toHaveCount(0);
        await ns.stays('down');
        await picture(page, 'The pause ended, and it is outside its running hours');
    });

    for (const {choice, button} of [
        {choice: '2h', button: /^PAUSE FOR 2H/},
        {choice: 'Indefinitely', button: /^PAUSE INDEFINITELY/}
    ]) {
        test(`paused (${choice}), then put back on its schedule: it starts again`, async ({page}) => {
            await openApp(page, APP);
            await openFlyout(page);
            await page.getByRole('radio', {name: choice}).click();
            await clickAction(page, button);
            await expectCard(page, 'Paused by hand', choice === 'Indefinitely' ? 'Until someone resumes it.' : undefined);
            await ns.noPods(SETTLE);
            await expect(pausePanel(page)).toContainText('Paused', {timeout: MIN});

            await clickAction(page, /^Put it back on its schedule/);
            await expect(page.getByText(/back on its normal schedule/i)).toBeVisible({timeout: 30_000});
            await expect(exceptionCard(page)).toHaveCount(0);
            expect(ns.annotations()).not.toHaveProperty([FORCE_DOWN]);
            await ns.allReady(SETTLE);
            await expect(pausePanel(page)).toContainText('On schedule', {timeout: MIN});
            await picture(page, 'Back on its schedule');
        });
    }

    test('resumed outside its running hours, it pauses by itself when the time is up', async ({page}) => {
        await closeForToday();
        await openApp(page, APP);
        await openFlyout(page);
        const ends = Date.now() + 3 * MIN;
        await endsAt(page, ends);
        await clickAction(page, /^RESUME FOR 2H/);
        await expectCard(page, 'Started by hand');
        await ns.allReady(ends - Date.now());
        await expect(pausePanel(page)).toContainText('Running on demand', {timeout: 30_000});
        await picture(page, 'Running on demand');

        await ns.noPods(ends - Date.now() + SETTLE);
        await expect(pausePanel(page)).toContainText('Paused by schedule', {timeout: MIN});
        await expect(exceptionCard(page)).toHaveCount(0);
        await picture(page, 'The time was up, so it paused');
    });

    test('resumed inside its running hours, it keeps running when the time is up', async ({page}) => {
        ns.annotate(`${FORCE_DOWN}=true`);
        await ns.noPods(SETTLE);
        await openApp(page, APP);
        await openFlyout(page);
        const ends = Date.now() + 3 * MIN;
        await endsAt(page, ends);
        await clickAction(page, /^RESUME FOR 2H/);
        await expectCard(page, 'Started by hand');
        await ns.allReady(ends - Date.now());

        await expect(pausePanel(page)).toContainText('On schedule', {timeout: ends - Date.now() + MIN});
        await expect(exceptionCard(page)).toHaveCount(0);
        await ns.stays('up');
        await picture(page, 'The time was up, and it is still running');
    });
});

test.describe('changing it again', () => {
    test('put back on its schedule while it is still stopping, it starts again', async ({page}) => {
        await openApp(page, APP);
        await openFlyout(page);
        await page.getByRole('radio', {name: '2h'}).click();
        await clickAction(page, /^PAUSE FOR 2H/);
        await expect(pausePanel(page)).toContainText('Pausing', {timeout: 30_000});
        // Something that never stops must not leave anyone unable to start it again.
        await expect(page.getByRole('button', {name: /^RESUME FOR/})).toBeVisible();
        await picture(page, 'Still pausing');
        await clickAction(page, /^Put it back on its schedule/);
        await expect(page.getByText(/back on its normal schedule/i)).toBeVisible({timeout: 30_000});
        await ns.allReady(SETTLE);
        await expect(pausePanel(page)).toContainText('On schedule', {timeout: MIN});
        await ns.stays('up');
        await picture(page, 'Running again');
    });

    test('a pause planned for later: it runs until then, then pauses', async ({page}) => {
        const begins = wholeMinute(Date.now()) + 2 * MIN;
        ns.annotate(`${FORCE_DOWN}=${timed(begins, begins + 60 * MIN)}`);
        await openApp(page, APP);
        await expect(pausePanel(page)).toContainText(`pauses at ${clock(begins)}`, {timeout: 30_000});
        await openFlyout(page);
        await expect(exceptionCard(page)).toContainText('Pause planned');
        await expect(exceptionCard(page).getByRole('button', {name: /Cancel the planned pause/})).toBeVisible();
        expect(ns.pods().ready).toBeGreaterThanOrEqual(5);
        await picture(page, 'Pause planned');

        await ns.noPods(begins - Date.now() + SETTLE);
        await expectCard(page, 'Paused by hand');
        await expect(pausePanel(page)).toContainText('Paused', {timeout: 30_000});
        await picture(page, 'The planned pause began');
    });
});

test.describe('no running hours, only on demand', () => {
    test('paused, it can be resumed', async ({page}) => {
        await onDemandOnly();
        await openApp(page, APP);
        await openFlyout(page);
        await expect(scheduleCard(page)).toContainText('None, only on demand');
        await picture(page, 'Paused, with no running hours');

        await clickAction(page, /^RESUME FOR 2H/);
        await expect(exceptionCard(page)).toContainText('Started by hand', {timeout: 30_000});
        await expect(exceptionCard(page)).toContainText(/Until .+\. Then it pauses again\./);
        await ns.allReady(SETTLE);
        await expect(pausePanel(page)).toContainText('Running on demand', {timeout: MIN});
        await picture(page, 'Running on demand, with no running hours');
    });

    test('running on demand, "Pause it now" pauses it', async ({page}) => {
        await setHours('never');
        ns.annotate(`${FORCE_UP}=${timed(Date.now() - MIN, Date.now() + 60 * MIN)}`);
        await openApp(page, APP);
        await openFlyout(page);
        await clickAction(page, /^Pause it now/);
        await expect(exceptionCard(page)).toContainText('Paused by hand', {timeout: 30_000});
        await expect(exceptionCard(page)).toContainText('Until someone resumes it.');
        await ns.noPods(SETTLE);
        await expect(pausePanel(page)).toContainText('Paused until someone resumes it.', {timeout: MIN});
        await picture(page, 'Paused now');
        expect(ns.annotations()).not.toHaveProperty([FORCE_UP]);
    });

    test('resumed, it pauses by itself when the time is up', async ({page}) => {
        await onDemandOnly();
        await openApp(page, APP);
        await openFlyout(page);
        const ends = Date.now() + 3 * MIN;
        await endsAt(page, ends);
        await clickAction(page, /^RESUME FOR 2H/);
        await expect(exceptionCard(page)).toContainText(/Then it pauses again\./, {timeout: 30_000});
        await ns.allReady(ends - Date.now());

        await ns.noPods(ends - Date.now() + SETTLE);
        await expect(pausePanel(page)).toContainText('Resume it when you need it.', {timeout: MIN});
        await expect(exceptionCard(page)).toHaveCount(0);
        await picture(page, 'The time was up, so it paused');
    });
});

test.describe('problems', () => {
    test('two settings conflict: it needs attention until both are cleared', async ({page}) => {
        const both = timed(Date.now() - MIN, Date.now() + 60 * MIN);
        ns.annotate(`${FORCE_DOWN}=${both}`, `${FORCE_UP}=${both}`);

        await openArgo(page, APP, 'Pause');
        await expect(box(page, 'Resume on demand')).toContainText('Two settings on this namespace conflict.', {timeout: MIN});
        await picture(page, 'Needs attention, in the Pause view');

        await expect(await openApp(page, APP)).toContainText('Needs attention');
        await openFlyout(page);
        await expect(box(page, 'Two settings conflict')).toBeVisible();
        await picture(page, 'Needs attention');
        await clickAction(page, /^CLEAR BOTH SETTINGS/);
        await expect(page.getByText(/back on its normal schedule/i)).toBeVisible({timeout: 30_000});
        await expect(pausePanel(page)).toContainText('On schedule', {timeout: 30_000});
        await picture(page, 'Cleared');
        expect(ns.annotations()).not.toHaveProperty([FORCE_DOWN]);
        expect(ns.annotations()).not.toHaveProperty([FORCE_UP]);
    });

    test('locked: it says which setting holds it, and clears it', async ({page}) => {
        ns.annotate(`${FORCE_UP}=true`);

        await openArgo(page, APP, 'Pause');
        await expect(box(page, 'Resume on demand')).toContainText('A setting on this namespace keeps it as it is.', {timeout: MIN});
        await picture(page, 'Locked, in the Pause view');

        await expect(await openApp(page, APP)).toContainText('Locked');
        await openFlyout(page);
        await expect(box(page, 'Pause')).toContainText('A setting keeps it running until someone clears it (force-uptime is "true").');
        await picture(page, 'Locked');
        await clickAction(page, /^CLEAR THE SETTING/);
        await expect(page.getByText(/back on its normal schedule/i)).toBeVisible({timeout: 30_000});
        await expect(pausePanel(page)).toContainText('On schedule', {timeout: 30_000});
        await picture(page, 'Cleared');
        expect(ns.annotations()).not.toHaveProperty([FORCE_UP]);
    });

    test('locked while paused: it says which setting holds it, and clears it', async ({page}) => {
        ns.annotate(`${FORCE_DOWN}=${ALWAYS_ON}`);
        await ns.noPods(SETTLE);
        await expect(await openApp(page, APP)).toContainText('Locked');
        await openFlyout(page);
        await expect(box(page, 'Pause')).toContainText(`A setting keeps it paused until someone clears it (force-downtime is "${ALWAYS_ON}").`);
        await picture(page, 'Locked while paused');
        await clickAction(page, /^CLEAR THE SETTING/);
        await expect(page.getByText(/back on its normal schedule/i)).toBeVisible({timeout: 30_000});
        await ns.allReady(SETTLE);
        await expect(pausePanel(page)).toContainText('On schedule', {timeout: MIN});
        await picture(page, 'Cleared, and running');
        expect(ns.annotations()).not.toHaveProperty([FORCE_DOWN]);
    });

    test('a service the cluster has no room for shows as waiting, and recovers', async ({page}) => {
        await test.step('pause it, and ask for a node that does not exist', async () => {
            ns.annotate(`${FORCE_DOWN}=true`);
            await ns.noPods(SETTLE);
            placeWorker({'pause-demo/nowhere': 'true'});
        });
        await test.step('resume it: one service waits', async () => {
            await openApp(page, APP);
            await openFlyout(page);
            await clickAction(page, /^RESUME FOR 2H/);
            await expect(box(page, 'Pause')).toContainText('One service is waiting for the cluster to start it.', {timeout: SETTLE});
            await expect(box(page, 'Pause')).toContainText('2 of 3 services ready.', {timeout: MIN});
            await expect(service(page)).toContainText('Waiting');
            await expect(pausePanel(page)).toContainText('Resuming');
            await picture(page, 'One service waiting');
        });
        await test.step('the Pause view says the same', async () => {
            await openArgo(page, APP, 'Pause');
            const row = page
                .getByRole('table', {name: `Services in ${APP}`})
                .getByRole('row')
                .filter({hasText: 'worker'});
            await expect(row).toContainText('Waiting', {timeout: MIN});
            await picture(page, 'One service waiting, in the Pause view');
        });
        await test.step('once there is a node, it starts', async () => {
            placeWorker({'pause-demo/nowhere': null});
            await ns.allReady(SETTLE);
            await expect(await openApp(page, APP)).toContainText('Running on demand', {timeout: MIN});
            await picture(page, 'Every service running');
        });
    });

    test('when Argo CD cannot be reached, it says it may be out of date, then recovers', async ({page, context}) => {
        const status = await openApp(page, APP);
        await context.setOffline(true);
        await expect(status).toContainText("Can't reach Argo CD, so this may be out of date.", {timeout: 30_000});
        await expect(status).toContainText('Running');
        await picture(page, "Can't reach Argo CD");
        await context.setOffline(false);
        await expect(status).toContainText('On schedule', {timeout: 30_000});
        await picture(page, 'Argo CD is back');
    });

    test("when Argo CD refuses an action, it shows Argo CD's reason and nothing changes", async ({page}) => {
        // The flyout never sends a bad time, so change the request on its way. The refusal is real.
        await endsAt(page, 1000);
        await openApp(page, APP);
        await openFlyout(page);
        await clickAction(page, /^PAUSE FOR 2H/);
        await expect(page.getByText(/until must be more than a minute from now/).first()).toBeVisible({timeout: 30_000});
        await picture(page, 'Argo CD refused it');
        expect(ns.annotations()).not.toHaveProperty([FORCE_DOWN]);
        await expect(pausePanel(page)).toContainText('On schedule');
        await expect(exceptionCard(page)).toHaveCount(0);
    });

    test('where pause is not turned on, there is no PAUSE item and the Pause view says so', async ({page}) => {
        await openArgo(page, 'pause-demo-optout', 'Pause');
        await expect(page.getByText('Pause is not turned on for namespace pause-demo-optout.')).toBeVisible({timeout: MIN});
        await expect(pausePanel(page)).toHaveCount(0);
        await picture(page, 'Pause is not turned on');
    });
});

// The PAUSE panel must look like the Argo CD panels beside it. This compares it with
// the real APP HEALTH panel, so it also notices when Argo CD changes its own look.
test.describe('looks like Argo CD', () => {
    // The icon and the word beside it, as the browser draws them.
    const lookOf = (item: Locator) =>
        item.locator('.application-status-panel__item-value').evaluate(value => {
            const pick = (el: Element) => {
                const {color, fontFamily, fontSize, fontWeight} = getComputedStyle(el);
                return {color, fontFamily, fontSize, fontWeight};
            };
            const icon = value.querySelector('i')!;
            const word = [...value.children].find(el => el.tagName === 'SPAN') || value;
            return {icon: pick(icon), word: pick(word)};
        });

    for (const theme of ['light', 'dark']) {
        test(`running looks like Argo CD's own Healthy, in the ${theme} theme`, async ({page}) => {
            // Argo CD keeps its theme setting here.
            await page.addInitScript(t => localStorage.setItem('view_preferences', JSON.stringify({version: 5, theme: t})), theme);
            const pause = await openApp(page, APP);
            await expect(page.locator(`.theme-${theme} .application-status-panel`).first()).toBeVisible();
            const health = argoPanel(page, 'APP HEALTH');
            await expect(health).toContainText('Healthy', {timeout: MIN});
            await expect(pause).toContainText('Running', {timeout: MIN});
            await picture(page, `Beside Argo CD's own panels, ${theme}`);

            expect(await lookOf(pause)).toEqual(await lookOf(health));
        });
    }
});
