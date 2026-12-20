// UI tests. Each serves a cluster fixture through a fake Argo CD API
// (fake-argo.ts), mounts one component of the built extension in the harness
// host, and asserts what it renders and which Argo resource actions it runs.
// No cluster.

import {expect, test, type Page} from '@playwright/test';
import type {StatusInput} from '../../src/core/status';
import type {KubeObject} from '../../src/types/argo';
import {ANN, application, deploy, fixtures, HOUR, iso, JUL_NOW, MIN, NS, pausedDeploy, pod, span, sts} from '../fixtures';
import {fakeArgo, type FakeCluster, type FakeOptions} from './fake-argo';

type Kind = 'statusPanel' | 'flyout' | 'appView';

// The harness globals, as the specs read them inside the page.
interface HarnessWindow {
    React: {version: string};
    ReactJSXRuntime?: unknown;
    __pause?: {loaded: boolean; registered: Record<Kind, unknown>};
    __mountPause(kind: Kind, application: unknown): void;
}

async function open(page: Page, kind: Kind) {
    const {react, framing} = test.info().project.metadata;
    await page.goto(`/test/integration/harness.html?react=${react}&framing=${framing}`);
    await page.waitForFunction(k => {
        const w = window as unknown as HarnessWindow;
        return !!(w.__pause && w.__pause.registered[k]);
    }, kind);
    await page.evaluate(({kind, application}) => (window as unknown as HarnessWindow).__mountPause(kind, application), {kind, application});
}

// Serve `cluster`, mount `kind`, return the fake's state (calls, cluster).
async function mount(page: Page, kind: Kind, cluster: FakeCluster, opts?: FakeOptions) {
    const fake = await fakeArgo(page, cluster, opts);
    await open(page, kind);
    return fake;
}

// Fail any test that logs a console error or warning, React's included. A
// failed request is logged by the browser too; the specs that fail requests on
// purpose assert on what the extension shows instead.
let consoleProblems: string[] = [];
test.beforeEach(async ({page}) => {
    consoleProblems = [];
    page.on('console', msg => {
        if ((msg.type() === 'error' || msg.type() === 'warning') && !/^Failed to load resource/.test(msg.text())) {
            consoleProblems.push(`${msg.type()}: ${msg.text()}`);
        }
    });
    page.on('pageerror', err => consoleProblems.push(`pageerror: ${err.message}`));
});
test.afterEach(() => {
    expect(consoleProblems, 'console errors or warnings').toEqual([]);
});

// ---- harness --------------------------------------------------------------------
test('the harness runs the React version and globals Argo CD ships for this project', async ({page}) => {
    await mount(page, 'statusPanel', fixtures.paused);
    const got = await page.evaluate(() => {
        const w = window as unknown as HarnessWindow;
        return {version: w.React.version, jsxRuntime: 'ReactJSXRuntime' in w};
    });
    const want = test.info().project.metadata.react === '16' ? {version: '16.14.0', jsxRuntime: false} : {version: '19.2.6', jsxRuntime: true};
    expect(got).toEqual(want);
});

// ---- timezone formatting ----------------------------------------------------------
test('scheduled time renders in the policy zone with an NZ abbreviation (DST)', async ({page}) => {
    await mount(page, 'flyout', fixtures.scheduled);
    const body = page.locator('#root');
    // Pauses at 20:00 on a January day: NZDT.
    await expect(body).toContainText('20:00 NZDT');
    await expect(body).not.toContainText('undefined');
});

test('paused resume time uses NZST in July and never renders unlabelled', async ({page}) => {
    await mount(page, 'flyout', fixtures.paused); // Wed 22:00 → resumes Thu 08:00
    await expect(page.locator('#root')).toContainText(/Thu.*08:00 NZST/);
});

test('with no schedule zone, times still render labelled (viewer zone)', async ({page}) => {
    await mount(page, 'flyout', fixtures.noTimezone);
    // Some zone label is present (GMT±, or a named abbreviation), never a bare time.
    await expect(page.locator('#root')).toContainText(/\d{2}:\d{2}\s+\S/);
});

// ---- AppView enabled guard --------------------------------------------------------
test('AppView shows an empty state when pause is not enabled', async ({page}) => {
    await mount(page, 'appView', fixtures.notEnabled);
    const body = page.locator('#root');
    await expect(body).toContainText(/not turned on/i);
    // And it must not render the live START control.
    await expect(page.getByRole('button', {name: /RESUME/})).toHaveCount(0);
});

test("a Namespace missing from the Application's Git source says how to fix it", async ({page}) => {
    await mount(page, 'appView', fixtures.untracked);
    const body = page.locator('#root');
    await expect(body).toContainText(/isn't part of this Application in Git/i);
    await expect(page.getByRole('button', {name: /RESUME/})).toHaveCount(0);
});

// ---- AppView ON DEMAND card is phase-driven ---------------------------------------
test('End of day buttons say UNTIL, not FOR, in the flyout and the AppView', async ({page}) => {
    await mount(page, 'flyout', fixtures.paused);
    await page.getByRole('radio', {name: 'End of day'}).click();
    await expect(page.getByRole('button', {name: 'RESUME UNTIL END OF DAY'})).toBeVisible();
    await mount(page, 'appView', fixtures.ondemand);
    await page.getByRole('radio', {name: 'End of day'}).click();
    await expect(page.getByRole('button', {name: 'KEEP RUNNING UNTIL END OF DAY'})).toBeVisible();
});

test('on an on-demand namespace, AppView offers to extend the window', async ({page}) => {
    await mount(page, 'appView', fixtures.ondemand);
    await expect(page.locator('#root')).toContainText('Running on demand');
    await expect(page.getByRole('button', {name: 'KEEP RUNNING FOR 2H'})).toBeVisible();
});

test('AppView offers RESUME only when the phase allows it (paused)', async ({page}) => {
    await mount(page, 'appView', fixtures.paused);
    await expect(page.getByRole('button', {name: 'RESUME FOR 2H'})).toBeVisible();
});

test('AppView hides RESUME on a misconfigured namespace', async ({page}) => {
    await mount(page, 'appView', fixtures.misconfigured);
    await expect(page.locator('#root')).toContainText('Needs attention');
    await expect(page.getByRole('button', {name: /RESUME/})).toHaveCount(0);
    await expect(page.getByRole('button')).toHaveCount(0);
});

// ---- action feedback and the double-click guard --------------------------------------
test('two clicks in one task while a resume is in flight fire exactly one resume action', async ({page}) => {
    // Both clicks are dispatched before React re-renders, so the second one
    // still finds the control live and only the in-flight guard can stop it.
    const fake = await mount(page, 'appView', fixtures.paused, {actionDelayMs: 500});
    await page.getByRole('button', {name: /RESUME FOR 2H/}).evaluate(el => {
        (el as HTMLElement).click();
        (el as HTMLElement).click();
    });
    await expect(page.locator('#root')).toContainText('Resume saved.');
    expect(fake.calls.resume).toBe(1);
});

test('AppView renders the action feedback banner after RESUME', async ({page}) => {
    await mount(page, 'appView', fixtures.paused);
    await page.getByRole('button', {name: /RESUME FOR 2H/}).click();
    await expect(page.locator('#root')).toContainText('Resume saved. Its services start within a minute or two.');
});

// ---- actions: what each control asks Argo to run ------------------------------------
test('actions: RESUME FOR 2h runs resume with the 2h preset on the Namespace', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.paused);
    await page.getByRole('button', {name: /RESUME FOR 2H/i}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0]).toEqual({action: 'resume', params: {duration: '2h'}, resourceName: 'team-a-dev', kind: 'Namespace'});
});

test("actions: End of day runs resume until midnight in the schedule's zone", async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.paused); // Wed 22:00 NZST
    await page.getByRole('radio', {name: 'End of day'}).click();
    await page.getByRole('button', {name: 'RESUME UNTIL END OF DAY'}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    // Thu 00:00 NZST = Wed 12:00 UTC.
    expect(fake.calls.actions[0].params).toEqual({until: String(Date.parse('2026-07-15T12:00:00Z') / 1000)});
});

test('actions: PAUSE NOW on schedule holds it down until the schedule next resumes it', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.scheduled); // Thu 10:00 NZDT, up until 20:00
    await page.getByRole('button', {name: 'PAUSE UNTIL FRI, 08:00 NZDT'}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    // Next wake: Fri 08:00 NZDT = Thu 19:00 UTC.
    expect(fake.calls.actions[0]).toMatchObject({action: 'pause', params: {until: String(Date.parse('2026-01-15T19:00:00Z') / 1000)}});
    await expect(page.locator('#root')).toContainText(/Pause saved/i);
});

test('actions: on demand, the link goes back to the normal schedule, replacing "Pause it now instead"', async ({page}) => {
    await mount(page, 'flyout', fixtures.ondemand);
    await expect(page.getByRole('button', {name: /back on its normal schedule/i})).toBeVisible();
    await expect(page.getByRole('button', {name: /Pause it now instead/i})).toHaveCount(0);
});

test('actions: with no scheduled resume, pause offers the durations and pauses for the one chosen', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.alwaysUp);
    await expect(page.getByText('Pausing stops every service in this namespace.')).toBeVisible();
    await expect(page.getByRole('radio', {name: /^Until /})).toHaveCount(0);
    await page.getByRole('button', {name: 'PAUSE FOR 2H'}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0]).toMatchObject({action: 'pause', params: {duration: '2h'}});
    await expect(page.locator('#root')).toContainText(/Pause saved/i);
    await expect(page.locator('#root')).not.toContainText(/Nothing to pause/i);
});

test('actions: paused by a pause window, it can go back to the schedule or resume on demand', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.pausedWindow);
    await expect(page.getByRole('button', {name: /RESUME FOR 2H/i})).toBeVisible();
    await page.getByRole('button', {name: /back on its normal schedule/i}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0].action).toBe('clear');
    await expect(page.locator('#root')).toContainText('Back on its normal schedule.');
});

test('actions: running on demand, it can go back to the schedule', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.ondemand);
    await page.getByRole('button', {name: /back on its normal schedule/i}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0].action).toBe('clear');
});

test('actions: paused by its schedule, there is no window to go back from', async ({page}) => {
    await mount(page, 'flyout', fixtures.paused);
    await expect(page.getByRole('button', {name: /RESUME FOR 2H/i})).toBeVisible();
    await expect(page.getByRole('button', {name: /back on its normal schedule/i})).toHaveCount(0);
});

test('actions: pause indefinitely writes an open-ended pause', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.scheduled);
    await expect(page.getByRole('radio', {name: /^Until /})).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('radio', {name: 'Indefinitely'}).click();
    await page.getByRole('button', {name: 'PAUSE INDEFINITELY'}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0]).toMatchObject({action: 'pause', params: {duration: 'open'}});
    // Written; the fake scales nothing, as before the downscaler's next scan.
    await expect(page.locator('#root')).toContainText('Paused until someone resumes it. Its services stop within a minute or two.');
    await expect(page.locator('#root')).not.toContainText('Pause saved');
    await expect(page.locator('#root')).toContainText('Pausing');
});

test('actions: paused open-ended, it can be resumed or sent back to the schedule', async ({page}) => {
    await mount(page, 'flyout', fixtures.pausedOpen);
    await expect(page.locator('#root')).toContainText('All services are stopped until someone resumes it.');
    await expect(page.getByRole('button', {name: /RESUME FOR 2H/i})).toBeVisible();
    await expect(page.getByRole('button', {name: /back on its normal schedule/i})).toBeVisible();
    await expect(page.locator('#root')).not.toContainText('Locked');
});

test('actions: CLEAR BOTH SETTINGS runs clear', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.misconfigured);
    await page.getByRole('button', {name: /CLEAR BOTH SETTINGS/i}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0].action).toBe('clear');
});

test("actions: an action Argo refuses shows Argo's message", async ({page}) => {
    await fakeArgo(page, fixtures.paused);
    await page.route('**/resource/actions/v2', route =>
        route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({error: 'permission denied', message: 'permission denied: applications, action//Namespace/resume, default/demo'})
        })
    );
    await open(page, 'flyout');
    await page.getByRole('button', {name: /RESUME FOR 2H/i}).click();
    await expect(page.locator('#root')).toContainText('permission denied: applications, action//Namespace/resume');
});

test('actions: an action Argo never answers times out instead of showing Applying… forever', async ({page}) => {
    test.setTimeout(45_000);
    await fakeArgo(page, fixtures.paused);
    // The request arrives but no response ever comes back, as when argocd-server restarts mid-call.
    await page.route('**/resource/actions/v2', () => {});
    await open(page, 'flyout');
    await page.getByRole('button', {name: /RESUME FOR 2H/i}).click();
    await expect(page.locator('#root')).toContainText('Applying…');
    await expect(page.locator('#root')).toContainText("Argo CD didn't answer within 15 seconds. The change may still have gone through", {timeout: 25_000});
    await expect(page.locator('#root')).not.toContainText('Applying…');
});

// ---- StatusPanel stale cue on poll failure --------------------------------------------
test('StatusPanel shows a stale cue when the poll starts failing after data', async ({page}) => {
    const fake = await mount(page, 'statusPanel', fixtures.paused);
    await expect(page.locator('#root')).toContainText('Paused');
    fake.failReads = true;
    // The poll interval is 5s; wait for a failing poll to land.
    await expect(page.locator('#root')).toContainText(/out of date/i, {timeout: 8000});
});

// ---- accessibility: controls are keyboard reachable ---------------------------------
test('flyout duration pills expose radio semantics', async ({page}) => {
    await mount(page, 'flyout', fixtures.paused);
    const radios = page.locator("#root [role='radio']");
    await expect(radios.first()).toBeVisible();
    expect(await radios.count()).toBeGreaterThan(0);
    expect(await page.locator("#root [role='radio'][aria-checked='true']").count()).toBe(1);
});

test('the primary action is a keyboard-activatable button', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.paused);
    const btn = page.getByRole('button', {name: /RESUME FOR/i});
    await btn.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => fake.calls.actions.length).toBeGreaterThan(0);
});

// ---- no missing-key React warnings ----------------------------------------------------
test('mounting the AppView logs no React key warnings', async ({page}) => {
    await mount(page, 'appView', fixtures.paused);
    await expect(page.locator('#root')).toContainText('Paused');
    expect(consoleProblems.join('\n')).not.toMatch(/unique "key" prop/i);
});

// ---- a no-op clear reports the right thing -----------------------------------------------
test('clearing a still-misconfigured namespace reports the clear failed, not a pause no-op', async ({page}) => {
    // The action answers OK but changes nothing, so act() hits the no-op branch;
    // it must use the clear-specific message.
    await mount(page, 'flyout', fixtures.misconfigured, {noop: true});
    await page.getByRole('button', {name: /CLEAR BOTH SETTINGS/i}).click();
    await expect(page.locator('#root')).toContainText(/still needs attention/i);
    await expect(page.locator('#root')).not.toContainText(/always running/i);
});

// ---- pinned gets its own action label -------------------------------------------------
test('a locked namespace shows CLEAR THE SETTING, not CLEAR BOTH SETTINGS', async ({page}) => {
    await mount(page, 'flyout', fixtures.pinned);
    const body = page.locator('#root');
    await expect(body).toContainText('CLEAR THE SETTING');
    await expect(body).not.toContainText('CLEAR BOTH SETTINGS');
    // Says what is pinned and why.
    await expect(body).toContainText('A setting keeps it running until someone clears it (force-uptime is "true").');
});

// ---- the poll is not recreated on parent re-render ------------------------------------
test('re-rendering the panel with a fresh application object does not multiply polls', async ({page}) => {
    const fake = await mount(page, 'statusPanel', fixtures.paused);
    await expect(page.locator('#root')).toContainText('Paused');
    // Re-render the same root 5 more times with a new Application object each
    // time, as Argo's watch stream does. An effect keyed on object identity would
    // refresh on every render.
    await page.evaluate(app => {
        for (let i = 0; i < 5; i++) (window as unknown as HarnessWindow).__mountPause('statusPanel', JSON.parse(JSON.stringify(app)));
    }, application);
    // Well inside one 5s poll interval: only the first read happened.
    await page.waitForTimeout(1500);
    expect(fake.calls.namespaceReads).toBe(1);
});

// ---- the action sits right under its choices, above the schedule ------------------
for (const [name, fixture, button] of [
    ['pause', fixtures.alwaysUp, 'PAUSE FOR 2H'],
    ['resume', fixtures.paused, 'RESUME FOR 2H'],
    ['clear', fixtures.misconfigured, 'CLEAR BOTH SETTINGS']
] as const) {
    test(`the ${name} action is placed above the schedule, not in a footer`, async ({page}) => {
        await mount(page, 'flyout', fixture);
        const action = page.getByRole('button', {name: button});
        await expect(action).toBeVisible();
        const aboveSchedule = await action.evaluate(el => {
            const heading = [...document.querySelectorAll('#root div')].find(d => d.textContent === 'SCHEDULE');
            return !!heading && !!(el.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING);
        });
        expect(aboveSchedule).toBe(true);
    });
}

// ---- the flyout's schedule section --------------------------------------------------
test('the flyout schedule shows running hours, zone, next change and where it is defined', async ({page}) => {
    await mount(page, 'flyout', fixtures.paused);
    const schedule = page.getByRole('region', {name: 'Schedule'});
    await expect(schedule).toContainText('Mon-Fri 08:00-20:00 Pacific/Auckland');
    await expect(schedule).toContainText('TIMEZONE');
    await expect(schedule).toContainText(/NEXT CHANGE\s*Thu, 08:00 NZST, starts again/);
    await expect(schedule).toContainText('Git (read only here)');
});

test('running hours set on the cluster, not in Git, say so', async ({page}) => {
    await mount(page, 'flyout', {...fixtures.paused, gitUptime: 'Mon-Fri 09:00-17:00 Pacific/Auckland'});
    const schedule = page.getByRole('region', {name: 'Schedule'});
    await expect(schedule).toContainText(/DEFINED IN\s*The cluster, not Git/);
    await expect(schedule).not.toContainText('Git (read only here)');
});

test('running hours that Git does not have at all are on the cluster too', async ({page}) => {
    await mount(page, 'flyout', {...fixtures.paused, gitUptime: ''});
    await expect(page.getByRole('region', {name: 'Schedule'})).toContainText(/DEFINED IN\s*The cluster, not Git/);
});

test('when Argo CD will not show the Git manifest, the DEFINED IN row is left out', async ({page}) => {
    await mount(page, 'flyout', {...fixtures.paused, gitUnreadable: true});
    const schedule = page.getByRole('region', {name: 'Schedule'});
    await expect(schedule).toContainText('RUNNING HOURS');
    await expect(schedule).not.toContainText('DEFINED IN');
});

test('an answer that is not JSON leaves the DEFINED IN row out, not "The cluster"', async ({page}) => {
    await mount(page, 'flyout', {...fixtures.paused, gitNotJson: true});
    const schedule = page.getByRole('region', {name: 'Schedule'});
    await expect(schedule).toContainText('RUNNING HOURS');
    await expect(schedule).not.toContainText('DEFINED IN');
});

test('the app view schedule shows where it is defined too', async ({page}) => {
    await mount(page, 'appView', {...fixtures.paused, gitUptime: ''});
    await expect(page.getByRole('region', {name: 'Schedule'})).toContainText(/DEFINED IN\s*The cluster, not Git/);
});

// ---- a success banner clears once the state moves on ----------------------------------
test('the action banner clears after the state changes', async ({page}) => {
    // Start: the fake writes force-uptime and the banner says so. Then the window
    // goes away (as if it expired): the next poll reads paused, a different
    // state, and the banner retires.
    const fake = await mount(page, 'flyout', fixtures.paused);
    await page.getByRole('button', {name: /RESUME FOR/i}).click();
    await expect(page.locator('#root')).toContainText(/Resume saved/i, {timeout: 10000});
    delete fake.cluster.annotations!['downscaler/force-uptime'];
    await expect(page.locator('#root')).not.toContainText(/Resume saved/i, {timeout: 15000});
});

// ---- no runtime webfont fetch -------------------------------------------------------
test('the extension makes no request to fonts.googleapis.com', async ({page}) => {
    const fontReqs: string[] = [];
    page.on('request', r => {
        if (r.url().includes('fonts.googleapis.com') || r.url().includes('fonts.gstatic.com')) fontReqs.push(r.url());
    });
    await mount(page, 'flyout', fixtures.paused);
    await page.waitForTimeout(500);
    expect(fontReqs, 'no webfont fetch (air-gapped clusters block it)').toEqual([]);
});

// ---- every call goes to Argo's own API ----------------------------------------------
test("the extension calls only Argo's API, marked as its own, and nothing else", async ({page}) => {
    // Every request apart from the harness page, its host and the bundle itself.
    const seen: {url: string; ext: string | undefined}[] = [];
    page.on('request', r => {
        const path = new URL(r.url()).pathname;
        if (!path.startsWith('/test/integration/') && !path.startsWith('/dist/')) seen.push({url: r.url(), ext: r.headers()['x-argo-extension']});
    });
    await mount(page, 'flyout', fixtures.paused);
    await page.getByRole('button', {name: /RESUME FOR/i}).click();
    await expect(page.locator('#root')).toContainText(/Resume saved/i);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(s => new URL(s.url).pathname.startsWith('/api/v1/applications/demo/') && s.ext === 'parking')).toBe(true);
});

// ---- resuming and pausing --------------------------------------------------------------
async function panelItem(page: Page, cluster: StatusInput) {
    await mount(page, 'statusPanel', cluster);
    const item = page.locator('#root .application-status-panel__item');
    await expect(item).not.toContainText('…');
    return item;
}

test('told to be up with workloads not ready shows Resuming, not Running', async ({page}) => {
    const item = await panelItem(page, fixtures.starting);
    await expect(item).toContainText('Resuming');
    await expect(item).toContainText('1 of 3 services ready.');
    await expect(item).not.toContainText('Running');
    await expect(item.locator('i.fa-arrows-rotate')).toHaveCount(1);
});

test('pods waiting for a node show Resuming with the hourglass, told apart from an ordinary resume', async ({page}) => {
    const item = await panelItem(page, fixtures.resumingCapacity);
    await expect(item).toContainText('Resuming');
    await expect(item).toContainText('Waiting for the cluster to start a service.');
    await expect(item.locator('i.fa-hourglass-half')).toHaveCount(1);
    await expect(item.locator('i.fa-arrows-rotate')).toHaveCount(0);
});

test('once every workload is ready the panel says Running on demand', async ({page}) => {
    const item = await panelItem(page, fixtures.settledOnDemand);
    await expect(item).toContainText('Running on demand');
    await expect(item).not.toContainText('Resuming');
});

test('Resuming offers no RESUME in the AppView, and says why', async ({page}) => {
    await mount(page, 'appView', fixtures.starting);
    await expect(page.locator('#root')).toContainText('Resuming');
    await expect(page.locator('#root')).toContainText("You can't resume on demand while the namespace is resuming.");
    await expect(page.getByRole('button')).toHaveCount(0);
});

test('pausing: right after PAUSE NOW, before the downscaler scans, it shows Pausing and says so', async ({page}) => {
    // The fake writes the pause window but scales nothing, as before the
    // downscaler's next scan: the workloads still want their replicas.
    await mount(page, 'flyout', fixtures.scheduled);
    await page.getByRole('button', {name: 'PAUSE UNTIL FRI, 08:00 NZDT'}).click();
    await expect(page.locator('#root')).toContainText(/Pause saved/i);
    await expect(page.locator('#root')).toContainText('Pausing');
    await expect(page.locator('#root')).toContainText('Stopping 1 service. Started a few seconds ago.');
    await expect(page.locator('#root')).not.toContainText('still shutting down');
});

test('pausing: pods still terminating after the pause show Pausing', async ({page}) => {
    const item = await panelItem(page, fixtures.pausing);
    await expect(item).toContainText('Pausing');
    await expect(item).toContainText('Stopping. Some services are still shutting down.');
});

// The Pausing and Resuming glyphs must keep turning under the OS "Reduce
// Motion" setting. Font Awesome's fa-spin is switched off by its own
// prefers-reduced-motion rule, and a frozen spinner reads as stuck, so the
// extension animates it itself and only slows it down.
for (const [name, fixture] of [
    ['pausing', fixtures.pausing],
    ['resuming', fixtures.starting]
] as const) {
    test(`spinner: the ${name} glyph is animated even with Reduce Motion on`, async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        const item = await panelItem(page, fixture);
        const glyph = item.locator('i.fa-arrows-rotate');
        await expect(glyph).toHaveCount(1);
        await expect(glyph).toHaveClass(/pause-spin/);
        await expect(glyph).not.toHaveClass(/fa-spin/);
        const anim = await glyph.evaluate(el => {
            const cs = getComputedStyle(el);
            return {name: cs.animationName, duration: cs.animationDuration, count: cs.animationIterationCount};
        });
        expect(anim.name).toBe('pauseSpin');
        expect(anim.count).toBe('infinite');
        expect(anim.duration).toBe('2s'); // slowed, not stopped, when the OS asks for less motion
    });
}

test('spinner: at full motion the glyph turns once a second', async ({page}) => {
    await page.emulateMedia({reducedMotion: 'no-preference'});
    const item = await panelItem(page, fixtures.pausing);
    const duration = await item.locator('i.fa-arrows-rotate').evaluate(el => getComputedStyle(el).animationDuration);
    expect(duration).toBe('1s');
});

// ---- the design: services list, who paused it, two columns, TODAY bar, themes ----------
const pausedAnn = fixtures.paused.annotations as Record<string, string>;

// A StatefulSet run by an operator resource, and that resource.
const ownedBy = (w: KubeObject, apiVersion: string, kind: string, name: string): KubeObject => ({
    ...w,
    metadata: {...w.metadata!, ownerReferences: [{apiVersion, kind, name, controller: true}]}
});
const operator = (apiVersion: string, kind: string, name: string, ann?: Record<string, string>): KubeObject => ({
    apiVersion,
    kind,
    metadata: {name, namespace: NS, annotations: ann || {}}
});
const pgCluster = (name: string, instances: number, ready: number, hibernated: boolean): KubeObject => ({
    apiVersion: 'postgresql.cnpg.io/v1',
    kind: 'Cluster',
    metadata: {name, namespace: NS, annotations: hibernated ? {'cnpg.io/hibernation': 'on'} : {}},
    spec: {instances},
    status: {readyInstances: ready}
});
const REDIS = 'redis.redis.opstreelabs.in/v1beta2',
    ES = 'elasticsearch.k8s.elastic.co/v1';

// Pausing: two services still stopping, three already paused, one of them run by an operator.
const pausingMix: FakeCluster = {
    now: JUL_NOW,
    annotations: {...pausedAnn, [ANN.fd]: span(JUL_NOW - 40_000, JUL_NOW + HOUR)},
    workloads: [
        deploy('web', 0, 1, {[ANN.orig]: '2'}),
        deploy('worker', 0, 1, {[ANN.orig]: '1'}),
        pausedDeploy('api', 2),
        ownedBy(sts('cache-redis', 0, 0), REDIS, 'RedisReplication', 'cache'),
        pgCluster('orders-db', 1, 0, true)
    ],
    owners: [operator(REDIS, 'RedisReplication', 'cache', {[ANN.orig]: '3'})],
    pods: [pod('web-1', 'Running'), pod('worker-1', 'Running')]
};

// Resuming: an Elasticsearch waiting for a node, one service starting, eight running.
const running = Array.from({length: 8}, (_, i) => deploy(`svc-${i + 1}`, 2, 2));
const resumingStuck: FakeCluster = {
    now: JUL_NOW,
    annotations: {...pausedAnn, [ANN.fu]: span(JUL_NOW - 9 * MIN, JUL_NOW + 2 * HOUR)},
    workloads: [ownedBy(sts('search-es-default', 3, 0), ES, 'Elasticsearch', 'search'), deploy('reports', 1, 0), ...running],
    owners: [operator(ES, 'Elasticsearch', 'search')],
    pods: [
        {
            ...pod('search-es-default-0', 'Pending', ''),
            parentRefs: [{group: 'apps', kind: 'StatefulSet', namespace: NS, name: 'search-es-default'}],
            createdAt: iso(JUL_NOW - 6 * MIN)
        },
        pod('reports-1', 'ContainerCreating')
    ]
};

const servicesBox = (page: Page) => page.getByRole('region', {name: 'Services'});

test('when Argo CD stops showing the services, the flyout keeps its last answer and says why', async ({page}) => {
    const fake = await mount(page, 'flyout', pausingMix);
    const root = page.locator('#root');
    await expect(root).toContainText('Stopping 2 services.');
    fake.failTree = true;
    await expect(root).toContainText("Couldn't read the services in namespace team-a-dev from Argo CD", {timeout: 8000});
    // Not an empty namespace: the last answer stays.
    await expect(root).toContainText('Stopping 2 services.');
    await expect(servicesBox(page).locator('li')).toHaveCount(5);
});

test("a service Argo CD won't show is counted as left out, not dropped quietly", async ({page}) => {
    await fakeArgo(page, pausingMix).then(f => f.failWorkloads.push('Deployment/api'));
    await open(page, 'flyout');
    await expect(servicesBox(page)).toContainText("Argo CD couldn't show one service, so it's left out here.");
});

test('pausing: the flyout lists each service, stopping ones first, with counts', async ({page}) => {
    await mount(page, 'flyout', pausingMix);
    const root = page.locator('#root');
    await expect(root).toContainText('Pausing');
    await expect(root).toContainText('Stopping 2 services. Started 40 seconds ago.');
    const rows = servicesBox(page).locator('li');
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(0)).toContainText(/Stopping\s*web \(Deployment\)\s*1 of 2/);
    await expect(rows.nth(1)).toContainText(/Stopping\s*worker \(Deployment\)\s*1 of 1/);
    await expect(rows.nth(2)).toContainText(/Paused\s*api \(Deployment\)\s*0 of 2/);
    await expect(servicesBox(page)).toContainText('Updates every 5 seconds.');
    await expect(rows.nth(0).locator('i.fa-arrows-rotate.pause-spin')).toHaveCount(1);
});

test("pausing: an operator's service is one row, with the count read from the operator's own resource", async ({page}) => {
    await mount(page, 'flyout', pausingMix);
    await expect(servicesBox(page).locator('li', {hasText: 'cache (Redis)'})).toContainText('0 of 3');
    await expect(servicesBox(page)).not.toContainText('cache-redis');
});

test('pausing: a paused PostgreSQL shows Paused with no count, never Hibernated', async ({page}) => {
    await mount(page, 'flyout', pausingMix);
    const row = servicesBox(page).locator('li', {hasText: 'orders-db (PostgreSQL)'});
    await expect(row).toContainText('Paused');
    await expect(row).not.toContainText(/\d of \d/);
    await expect(servicesBox(page)).not.toContainText(/hibernat/i);
});

test('resuming, one service stuck: it sorts first and says how long it has waited', async ({page}) => {
    await mount(page, 'flyout', resumingStuck);
    const root = page.locator('#root');
    await expect(root).toContainText('8 of 10 services ready. Started 9 minutes ago. One service is waiting for the cluster to start it.');
    const first = servicesBox(page).locator('li').first();
    await expect(first).toContainText(/Waiting\s*search \(Elasticsearch\)/);
    await expect(first).toContainText('Waiting 6 minutes for the cluster to start it.');
    await expect(first).toContainText('0 of 3');
    await expect(first.locator('i.fa-hourglass-half')).toHaveCount(1);
    await expect(servicesBox(page).locator('li').nth(1)).toContainText(/Starting\s*reports \(Deployment\)\s*0 of 1/);
});

test('more than six services: the list stops at six, says what the rest are doing, and Show all opens them', async ({page}) => {
    await mount(page, 'flyout', resumingStuck);
    const rows = servicesBox(page).locator('li');
    await expect(rows).toHaveCount(6);
    await expect(servicesBox(page)).toContainText('4 more services, all running.');
    await servicesBox(page)
        .getByRole('button', {name: /Show all/})
        .click();
    await expect(rows).toHaveCount(10);
    await expect(servicesBox(page)).not.toContainText('more services');
});

test('the services list is announced politely as it changes', async ({page}) => {
    await mount(page, 'flyout', resumingStuck);
    await expect(servicesBox(page).locator('ul')).toHaveAttribute('aria-live', 'polite');
});

test('steady: the services fold into one line, and Show services opens the list', async ({page}) => {
    await mount(page, 'flyout', fixtures.scheduled);
    await expect(page.locator('#root')).toContainText('Its one service is running.');
    await expect(servicesBox(page)).toHaveCount(0);
    await page.getByRole('button', {name: /Show services/}).click();
    await expect(servicesBox(page).locator('li')).toHaveCount(1);
    await expect(servicesBox(page).locator('li')).toContainText(/Running\s*web \(Deployment\)\s*2 of 2/);
});

// Paused by a person 25 minutes ago.
const byPerson = (events: FakeCluster['events']): FakeCluster => ({
    ...fixtures.paused,
    annotations: {...pausedAnn, [ANN.fd]: span(JUL_NOW - 25 * MIN, JUL_NOW + HOUR)},
    events
});

test('who paused it: while Argo CD still has the event, the flyout and status panel name them', async ({page}) => {
    const cluster = byPerson([{reason: 'ResourceActionRan', message: `sam.lee ran action pause on resource /Namespace/${NS}`, lastTimestamp: iso(JUL_NOW - 25 * MIN + 1000)}]);
    await mount(page, 'flyout', cluster);
    await expect(page.locator('#root')).toContainText(/PAUSED\s*By sam\.lee, 25 minutes ago/);
    await mount(page, 'statusPanel', cluster);
    await expect(page.locator('#root')).toContainText('By sam.lee 25 min ago.');
});

test('who paused it: once the event is gone, only the time shows, with no name and no platform team line', async ({page}) => {
    await mount(page, 'flyout', byPerson([]));
    const root = page.locator('#root');
    await expect(root).toContainText(/PAUSED\s*Wed, 21:35 NZST/);
    await expect(root).not.toContainText(/By |platform team/);
});

test('two columns: the schedule sits beside the state on a wide panel', async ({page}) => {
    await page.setViewportSize({width: 1400, height: 900});
    await mount(page, 'flyout', fixtures.paused);
    const state = await page.getByRole('region', {name: 'Pause', exact: true}).boundingBox();
    const schedule = await page.getByRole('region', {name: 'Schedule'}).boundingBox();
    expect(schedule!.x).toBeGreaterThan(state!.x + state!.width);
    expect(Math.abs(schedule!.y - state!.y)).toBeLessThan(5);
});

test('two columns: on a narrow panel they stack, the schedule under the actions', async ({page}) => {
    await page.setViewportSize({width: 760, height: 1200});
    await mount(page, 'flyout', fixtures.paused);
    const state = await page.getByRole('region', {name: 'Pause', exact: true}).boundingBox();
    const schedule = await page.getByRole('region', {name: 'Schedule'}).boundingBox();
    expect(schedule!.y).toBeGreaterThan(state!.y + state!.height);
    expect(Math.abs(schedule!.x - state!.x)).toBeLessThan(5);
});

test('primary buttons are dark grey pills, left-aligned under their choices', async ({page}) => {
    await mount(page, 'flyout', fixtures.paused);
    const btn = page.getByRole('button', {name: 'RESUME FOR 2H'});
    expect(await btn.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(91, 106, 117)');
    const box = await page.getByRole('region', {name: 'RESUME IT NOW FOR'}).boundingBox();
    const b = await btn.boundingBox();
    expect(b!.x - box!.x).toBeLessThan(40);
});

// The TODAY bar is the viewer's day. The harness runs in UTC; these also run
// as a viewer in Toronto and one in Auckland.
const todayBar = (page: Page) => page.getByRole('region', {name: 'Today'});

test("TODAY bar: a viewer in UTC sees Auckland's running hours moved into their day, with a zone note", async ({page}) => {
    await mount(page, 'flyout', fixtures.paused);
    await expect(todayBar(page)).toContainText('Times in your zone, UTC. The schedule is set in Pacific/Auckland.');
    await expect(todayBar(page).getByRole('img')).toHaveAttribute('aria-label', 'Today: on schedule 00:00 to 08:00, on schedule 20:00 to 24:00');
});

test.describe('TODAY bar for a viewer in Toronto', () => {
    test.use({timezoneId: 'America/Toronto'});
    test("shows the Toronto day and says the schedule's zone", async ({page}) => {
        await mount(page, 'flyout', fixtures.paused);
        await expect(todayBar(page)).toContainText('Times in your zone, EDT. The schedule is set in Pacific/Auckland.');
        await expect(todayBar(page).getByRole('img')).toHaveAttribute('aria-label', 'Today: on schedule 00:00 to 04:00, on schedule 16:00 to 24:00');
        // Running hours and next change stay in the schedule's zone, labelled.
        await expect(page.getByRole('region', {name: 'Schedule'})).toContainText('NZST');
    });
});

test.describe('TODAY bar for a viewer in Auckland', () => {
    test.use({timezoneId: 'Pacific/Auckland'});
    test('shows the schedule as written, with no zone note', async ({page}) => {
        await mount(page, 'flyout', fixtures.paused);
        await expect(todayBar(page).getByRole('img')).toHaveAttribute('aria-label', 'Today: on schedule 08:00 to 20:00');
        await expect(todayBar(page)).not.toContainText('Times in your zone');
    });
});

test("themes: the flyout follows Argo CD's dark theme class, and is light without it", async ({page}) => {
    await mount(page, 'flyout', fixtures.paused);
    const schedule = page.getByRole('region', {name: 'Schedule'});
    const colours = () => schedule.evaluate(el => ({bg: getComputedStyle(el).backgroundColor, text: getComputedStyle(el).color}));
    expect(await colours()).toEqual({bg: 'rgb(255, 255, 255)', text: 'rgb(73, 87, 99)'});
    await page.evaluate(() => document.body.classList.add('theme-dark'));
    expect(await colours()).toEqual({bg: 'rgb(48, 50, 55)', text: 'rgb(222, 230, 235)'});
});

test('status panel captions follow the design wording', async ({page}) => {
    await mount(page, 'statusPanel', fixtures.scheduled);
    await expect(page.locator('#root')).toContainText('On schedule · pauses at 20:00 NZDT');
    await mount(page, 'statusPanel', fixtures.paused);
    await expect(page.locator('#root')).toContainText('Paused by schedule');
    await mount(page, 'statusPanel', fixtures.misconfigured);
    await expect(page.locator('#root')).toContainText('Two settings conflict. Nothing will change.');
});

test('app view: LAST CHANGE, and a services table with what is really running', async ({page}) => {
    await mount(page, 'appView', fixtures.paused);
    await expect(page.getByRole('region', {name: 'Schedule'})).toContainText(/LAST CHANGE\s*Paused by schedule, Wed, 20:00 NZST/);
    const table = page.getByRole('table', {name: `Services in ${NS}`});
    await expect(table.getByRole('row').nth(1)).toContainText(/Deployment\s*web\s*0 \/ 0\s*Paused/);
    await expect(page.locator('#root')).toContainText('While paused, Argo CD still shows the Application as Healthy. This list shows what is really running.');
});
