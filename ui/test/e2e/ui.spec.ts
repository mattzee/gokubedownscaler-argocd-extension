// UI tests. Each serves a cluster fixture through a fake Argo CD API
// (fake-argo.ts), mounts one component of the built extension in the harness
// host, and asserts what it renders and which Argo resource actions it runs.
// No cluster.

import {expect, test, type Page} from '@playwright/test';
import type {StatusInput} from '../../src/core/status';
import {application, fixtures} from '../fixtures';
import {fakeArgo, type FakeOptions} from './fake-argo';

type Kind = 'statusPanel' | 'flyout' | 'appView';

// The harness globals, as the specs read them inside the page.
interface HarnessWindow {
    React: {version: string};
    ReactJSXRuntime?: unknown;
    __parking?: {loaded: boolean; registered: Record<Kind, unknown>};
    __mountParking(kind: Kind, application: unknown): void;
}

async function open(page: Page, kind: Kind) {
    const {react, framing} = test.info().project.metadata;
    await page.goto(`/test/e2e/harness.html?react=${react}&framing=${framing}`);
    await page.waitForFunction(k => {
        const w = window as unknown as HarnessWindow;
        return !!(w.__parking && w.__parking.registered[k]);
    }, kind);
    await page.evaluate(({kind, application}) => (window as unknown as HarnessWindow).__mountParking(kind, application), {kind, application});
}

// Serve `cluster`, mount `kind`, return the fake's state (calls, cluster).
async function mount(page: Page, kind: Kind, cluster: StatusInput, opts?: FakeOptions) {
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
    await mount(page, 'statusPanel', fixtures.parked);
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
    // Parks at 20:00 on a January day: NZDT.
    await expect(body).toContainText('20:00 NZDT');
    await expect(body).not.toContainText('undefined');
});

test('parked wake time uses NZST in July and never renders unlabelled', async ({page}) => {
    await mount(page, 'flyout', fixtures.parked); // Wed 22:00 → wakes Thu 08:00
    await expect(page.locator('#root')).toContainText(/Thu.*08:00 NZST/);
});

test('with no schedule zone, times still render labelled (viewer zone)', async ({page}) => {
    await mount(page, 'flyout', fixtures.noTimezone);
    // Some zone label is present (GMT±, or a named abbreviation), never a bare time.
    await expect(page.locator('#root')).toContainText(/\d{2}:\d{2}\s+\S/);
});

// ---- AppView enabled guard --------------------------------------------------------
test('AppView shows an empty state when parking is not enabled', async ({page}) => {
    await mount(page, 'appView', fixtures.notEnabled);
    const body = page.locator('#root');
    await expect(body).toContainText(/not enabled/i);
    // And it must not render the live START control.
    await expect(body).not.toContainText('START');
});

test("a Namespace missing from the Application's Git source says how to fix it", async ({page}) => {
    await mount(page, 'appView', fixtures.untracked);
    const body = page.locator('#root');
    await expect(body).toContainText(/not declared in this Application's Git source/i);
    await expect(body).not.toContainText('START');
});

// ---- AppView ON DEMAND card is phase-driven ---------------------------------------
test('on an on-demand namespace, AppView offers to extend the window', async ({page}) => {
    await mount(page, 'appView', fixtures.ondemand);
    await expect(page.locator('#root')).toContainText('Running on demand');
    await expect(page.getByRole('button', {name: 'EXTEND TO 2H'})).toBeVisible();
});

test('AppView offers START only when the phase allows it (parked)', async ({page}) => {
    await mount(page, 'appView', fixtures.parked);
    await expect(page.getByRole('button', {name: 'START IT NOW FOR 2H'})).toBeVisible();
});

test('AppView hides START on a misconfigured namespace', async ({page}) => {
    await mount(page, 'appView', fixtures.misconfigured);
    await expect(page.locator('#root')).toContainText('Misconfigured');
    await expect(page.locator('#root')).not.toContainText('START');
    await expect(page.getByRole('button')).toHaveCount(0);
});

// ---- action feedback and the double-click guard --------------------------------------
test('two clicks in one task while a start is in flight fire exactly one start action', async ({page}) => {
    // Both clicks are dispatched before React re-renders, so the second one
    // still finds the control live and only the in-flight guard can stop it.
    const fake = await mount(page, 'appView', fixtures.parked, {actionDelayMs: 500});
    await page.getByRole('button', {name: /START IT NOW FOR/}).evaluate(el => {
        (el as HTMLElement).click();
        (el as HTMLElement).click();
    });
    await expect(page.locator('#root')).toContainText('On-demand window written.');
    expect(fake.calls.start).toBe(1);
});

test('AppView renders the action feedback banner after START', async ({page}) => {
    await mount(page, 'appView', fixtures.parked);
    await page.getByRole('button', {name: /START IT NOW FOR/}).click();
    await expect(page.locator('#root')).toContainText('On-demand window written. The downscaler wakes the tier on its next scan — nothing has scaled yet.');
});

// ---- actions: what each control asks Argo to run ------------------------------------
test('actions: START FOR 2h runs start with the 2h preset on the Namespace', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.parked);
    await page.getByRole('button', {name: /START FOR 2H/i}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0]).toEqual({action: 'start', params: {duration: '2h'}, resourceName: 'demo-parking', kind: 'Namespace'});
});

test("actions: End of day runs start until midnight in the schedule's zone", async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.parked); // Wed 22:00 NZST
    await page.getByRole('radio', {name: 'End of day'}).click();
    await page.getByRole('button', {name: /START FOR END OF DAY/i}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    // Thu 00:00 NZST = Wed 12:00 UTC.
    expect(fake.calls.actions[0].params).toEqual({until: String(Date.parse('2026-07-15T12:00:00Z') / 1000)});
});

test('actions: PARK NOW on schedule holds it down until the schedule next wakes it', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.scheduled); // Thu 10:00 NZDT, up until 20:00
    await page.getByRole('button', {name: 'PARK UNTIL IT WAKES'}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    // Next wake: Fri 08:00 NZDT = Thu 19:00 UTC.
    expect(fake.calls.actions[0]).toMatchObject({action: 'park', params: {until: String(Date.parse('2026-01-15T19:00:00Z') / 1000)}});
    await expect(page.locator('#root')).toContainText(/Park window written/i);
});

test("actions: 'Park it now instead' on demand parks until the schedule next wakes it", async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.ondemand); // Wed 22:00 NZST, schedule down
    await page.getByRole('button', {name: /Park it now instead/i}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    // Next wake: Thu 08:00 NZST = Wed 20:00 UTC.
    expect(fake.calls.actions[0]).toMatchObject({action: 'park', params: {until: String(Date.parse('2026-07-15T20:00:00Z') / 1000)}});
    await expect(page.locator('#root')).toContainText(/Park window written/i);
});

test('actions: with no scheduled wake, park offers the durations and parks for the one chosen', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.alwaysUp);
    await expect(page.getByText('Its schedule never parks it, so choose how long to park it for.')).toBeVisible();
    await expect(page.getByRole('radio', {name: 'Until it wakes'})).toHaveCount(0);
    await page.getByRole('button', {name: 'PARK FOR 2H'}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0]).toMatchObject({action: 'park', params: {duration: '2h'}});
    await expect(page.locator('#root')).toContainText(/Park window written/i);
    await expect(page.locator('#root')).not.toContainText(/Nothing to park/i);
});

test('actions: parked by a park window, it can go back to the schedule or start on demand', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.parkedWindow);
    await expect(page.getByRole('button', {name: /START FOR 2H/i})).toBeVisible();
    await page.getByRole('button', {name: /Back to the schedule/i}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0].action).toBe('clear');
    await expect(page.locator('#root')).toContainText(/schedule now decides/i);
});

test('actions: running on demand, it can go back to the schedule', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.ondemand);
    await page.getByRole('button', {name: /Back to the schedule/i}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0].action).toBe('clear');
});

test('actions: parked by its schedule, there is no window to go back from', async ({page}) => {
    await mount(page, 'flyout', fixtures.parked);
    await expect(page.getByRole('button', {name: /START FOR 2H/i})).toBeVisible();
    await expect(page.getByRole('button', {name: /Back to the schedule/i})).toHaveCount(0);
});

test('actions: park indefinitely writes an open-ended park', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.scheduled);
    await expect(page.getByRole('radio', {name: 'Until it wakes'})).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('radio', {name: 'Indefinitely'}).click();
    await page.getByRole('button', {name: 'PARK INDEFINITELY'}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0]).toMatchObject({action: 'park', params: {duration: 'open'}});
    // Written; the fake scales nothing, as before the downscaler's next scan.
    await expect(page.locator('#root')).toContainText('Parked indefinitely. The downscaler parks the tier on its next scan — nothing has scaled yet.');
    await expect(page.locator('#root')).not.toContainText('Park window written');
    await expect(page.locator('#root')).toContainText('Parking');
});

test('actions: parked open-ended, it can be started or sent back to the schedule', async ({page}) => {
    await mount(page, 'flyout', fixtures.parkedOpen);
    await expect(page.locator('#root')).toContainText('It stays parked until someone starts it or sends it back to the schedule.');
    await expect(page.getByRole('button', {name: /START FOR 2H/i})).toBeVisible();
    await expect(page.getByRole('button', {name: /Back to the schedule/i})).toBeVisible();
    await expect(page.locator('#root')).not.toContainText('Pinned');
});

test('actions: CLEAR BOTH WINDOWS runs clear', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.misconfigured);
    await page.getByRole('button', {name: /CLEAR BOTH WINDOWS/i}).click();
    await expect.poll(() => fake.calls.actions.length).toBe(1);
    expect(fake.calls.actions[0].action).toBe('clear');
});

test("actions: an action Argo refuses shows Argo's message", async ({page}) => {
    await fakeArgo(page, fixtures.parked);
    await page.route('**/resource/actions/v2', route =>
        route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({error: 'permission denied', message: 'permission denied: applications, action//Namespace/start, default/demo'})
        })
    );
    await open(page, 'flyout');
    await page.getByRole('button', {name: /START FOR 2H/i}).click();
    await expect(page.locator('#root')).toContainText('permission denied: applications, action//Namespace/start');
});

test('actions: an action Argo never answers times out instead of showing Applying… forever', async ({page}) => {
    test.setTimeout(45_000);
    await fakeArgo(page, fixtures.parked);
    // The request arrives but no response ever comes back, as when argocd-server restarts mid-call.
    await page.route('**/resource/actions/v2', () => {});
    await open(page, 'flyout');
    await page.getByRole('button', {name: /START FOR 2H/i}).click();
    await expect(page.locator('#root')).toContainText('Applying…');
    await expect(page.locator('#root')).toContainText('No answer from Argo CD within 15 seconds. The action may still have been applied', {timeout: 25_000});
    await expect(page.locator('#root')).not.toContainText('Applying…');
});

// ---- StatusPanel stale cue on poll failure --------------------------------------------
test('StatusPanel shows a stale cue when the poll starts failing after data', async ({page}) => {
    const fake = await mount(page, 'statusPanel', fixtures.parked);
    await expect(page.locator('#root')).toContainText('Parked');
    fake.failReads = true;
    // The poll interval is 5s; wait for a failing poll to land.
    await expect(page.locator('#root')).toContainText(/stale/i, {timeout: 8000});
});

// ---- accessibility: controls are keyboard reachable ---------------------------------
test('flyout duration pills expose radio semantics', async ({page}) => {
    await mount(page, 'flyout', fixtures.parked);
    const radios = page.locator("#root [role='radio']");
    await expect(radios.first()).toBeVisible();
    expect(await radios.count()).toBeGreaterThan(0);
    expect(await page.locator("#root [role='radio'][aria-checked='true']").count()).toBe(1);
});

test('the primary action is a keyboard-activatable button', async ({page}) => {
    const fake = await mount(page, 'flyout', fixtures.parked);
    const btn = page.getByRole('button', {name: /START FOR/i});
    await btn.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => fake.calls.actions.length).toBeGreaterThan(0);
});

// ---- no missing-key React warnings ----------------------------------------------------
test('mounting the AppView logs no React key warnings', async ({page}) => {
    await mount(page, 'appView', fixtures.parked);
    await expect(page.locator('#root')).toContainText('Parked');
    expect(consoleProblems.join('\n')).not.toMatch(/unique "key" prop/i);
});

// ---- a no-op clear reports the right thing -----------------------------------------------
test('clearing a still-misconfigured namespace reports the clear failed, not a park no-op', async ({page}) => {
    // The action answers OK but changes nothing, so act() hits the no-op branch;
    // it must use the clear-specific message.
    await mount(page, 'flyout', fixtures.misconfigured, {noop: true});
    await page.getByRole('button', {name: /CLEAR BOTH WINDOWS/i}).click();
    await expect(page.locator('#root')).toContainText(/still set|did not take|still misconfigured/i);
    await expect(page.locator('#root')).not.toContainText(/around the clock/i);
});

// ---- pinned gets its own action label -------------------------------------------------
test('a pinned namespace shows CLEAR FORCE VALUE, not CLEAR BOTH WINDOWS', async ({page}) => {
    await mount(page, 'flyout', fixtures.pinned);
    const body = page.locator('#root');
    await expect(body).toContainText('CLEAR FORCE VALUE');
    await expect(body).not.toContainText('CLEAR BOTH WINDOWS');
    // Says what is pinned and why.
    await expect(body).toContainText('force-uptime is set to "true", so it stays up until someone clears it.');
});

// ---- the poll is not recreated on parent re-render ------------------------------------
test('re-rendering the panel with a fresh application object does not multiply polls', async ({page}) => {
    const fake = await mount(page, 'statusPanel', fixtures.parked);
    await expect(page.locator('#root')).toContainText('Parked');
    // Re-render the same root 5 more times with a new Application object each
    // time, as Argo's watch stream does. An effect keyed on object identity would
    // refresh on every render.
    await page.evaluate(app => {
        for (let i = 0; i < 5; i++) (window as unknown as HarnessWindow).__mountParking('statusPanel', JSON.parse(JSON.stringify(app)));
    }, application);
    // Well inside one 5s poll interval: only the first read happened.
    await page.waitForTimeout(1500);
    expect(fake.calls.namespaceReads).toBe(1);
});

// ---- the action sits right under its choices, above the schedule ------------------
for (const [name, fixture, button] of [
    ['park', fixtures.alwaysUp, 'PARK FOR 2H'],
    ['start', fixtures.parked, 'START FOR 2H'],
    ['clear', fixtures.misconfigured, 'CLEAR BOTH WINDOWS']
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
test('the flyout schedule shows the uptime and next transition, and no source row', async ({page}) => {
    await mount(page, 'flyout', fixtures.parked);
    await expect(page.locator('#root')).toContainText('Mon-Fri 08:00-20:00 Pacific/Auckland');
    await expect(page.locator('#root')).toContainText('Next transition');
    await expect(page.locator('#root')).not.toContainText('Source');
    await expect(page.locator('#root')).not.toContainText('defined in Git');
});

// ---- a success banner clears once the state moves on ----------------------------------
test('the action banner clears after the state changes', async ({page}) => {
    // Start: the fake writes force-uptime and the banner says so. Then the window
    // goes away (as if it expired): the next poll reads parked, a different
    // state, and the banner retires.
    const fake = await mount(page, 'flyout', fixtures.parked);
    await page.getByRole('button', {name: /START FOR/i}).click();
    await expect(page.locator('#root')).toContainText(/window written/i, {timeout: 10000});
    delete fake.cluster.annotations!['downscaler/force-uptime'];
    await expect(page.locator('#root')).not.toContainText(/window written/i, {timeout: 15000});
});

// ---- no runtime webfont fetch -------------------------------------------------------
test('the extension makes no request to fonts.googleapis.com', async ({page}) => {
    const fontReqs: string[] = [];
    page.on('request', r => {
        if (r.url().includes('fonts.googleapis.com') || r.url().includes('fonts.gstatic.com')) fontReqs.push(r.url());
    });
    await mount(page, 'flyout', fixtures.parked);
    await page.waitForTimeout(500);
    expect(fontReqs, 'no webfont fetch (air-gapped clusters block it)').toEqual([]);
});

// ---- every call goes to Argo's own API ----------------------------------------------
test("the extension calls only Argo's API, marked as its own, and nothing else", async ({page}) => {
    // Every request apart from the harness page, its host and the bundle itself.
    const seen: {url: string; ext: string | undefined}[] = [];
    page.on('request', r => {
        const path = new URL(r.url()).pathname;
        if (!path.startsWith('/test/e2e/') && !path.startsWith('/dist/')) seen.push({url: r.url(), ext: r.headers()['x-argo-extension']});
    });
    await mount(page, 'flyout', fixtures.parked);
    await page.getByRole('button', {name: /START FOR/i}).click();
    await expect(page.locator('#root')).toContainText(/window written/i);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(s => new URL(s.url).pathname.startsWith('/api/v1/applications/demo/') && s.ext === 'parking')).toBe(true);
});

// ---- starting and parking --------------------------------------------------------------
async function panelItem(page: Page, cluster: StatusInput) {
    await mount(page, 'statusPanel', cluster);
    const item = page.locator('#root .application-status-panel__item');
    await expect(item).not.toContainText('…');
    return item;
}

test('told to be up with workloads not ready shows Starting, not Running', async ({page}) => {
    const item = await panelItem(page, fixtures.starting);
    await expect(item).toContainText('Starting');
    await expect(item).toContainText('1 of 3 workloads ready.');
    await expect(item).not.toContainText('Running');
    await expect(item.locator('i.fa-circle-notch')).toHaveCount(1);
});

test('pods waiting for a node show Starting with the hourglass, told apart from an ordinary start', async ({page}) => {
    const item = await panelItem(page, fixtures.startingCapacity);
    await expect(item).toContainText('Starting');
    await expect(item).toContainText('2 pods waiting for a node.');
    await expect(item.locator('i.fa-hourglass-half')).toHaveCount(1);
    await expect(item.locator('i.fa-circle-notch')).toHaveCount(0);
});

test('once every workload is ready the panel says Running on demand', async ({page}) => {
    const item = await panelItem(page, fixtures.settledOnDemand);
    await expect(item).toContainText('Running on demand');
    await expect(item).not.toContainText('Starting');
});

test('Starting offers no START in the AppView, and says why', async ({page}) => {
    await mount(page, 'appView', fixtures.starting);
    await expect(page.locator('#root')).toContainText('Starting');
    await expect(page.locator('#root')).toContainText('On-demand start is not available while starting.');
    await expect(page.getByRole('button')).toHaveCount(0);
});

test('parking: right after PARK NOW, before the downscaler scans, it shows Parking and says so', async ({page}) => {
    // The fake writes the park window but scales nothing, as before the
    // downscaler's next scan: the workloads still want their replicas.
    await mount(page, 'flyout', fixtures.scheduled);
    await page.getByRole('button', {name: 'PARK UNTIL IT WAKES'}).click();
    await expect(page.locator('#root')).toContainText(/Park window written/i);
    await expect(page.locator('#root')).toContainText('Parking');
    await expect(page.locator('#root')).toContainText('The downscaler scales the workloads to zero on its next scan');
    await expect(page.locator('#root')).not.toContainText('still terminating');
});

test('parking: pods still terminating after the park show Parking', async ({page}) => {
    const item = await panelItem(page, fixtures.parking);
    await expect(item).toContainText('Parking');
    await expect(item).toContainText('3 pods still terminating.');
});

// The Parking and Starting glyphs must keep turning under the OS "Reduce
// Motion" setting. Font Awesome's fa-spin is switched off by its own
// prefers-reduced-motion rule, and a frozen spinner reads as stuck, so the
// extension animates it itself and only slows it down.
for (const [name, fixture] of [
    ['parking', fixtures.parking],
    ['starting', fixtures.starting]
] as const) {
    test(`spinner: the ${name} glyph is animated even with Reduce Motion on`, async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        const item = await panelItem(page, fixture);
        const glyph = item.locator('i.fa-circle-notch');
        await expect(glyph).toHaveCount(1);
        await expect(glyph).toHaveClass(/parking-spin/);
        await expect(glyph).not.toHaveClass(/fa-spin/);
        const anim = await glyph.evaluate(el => {
            const cs = getComputedStyle(el);
            return {name: cs.animationName, duration: cs.animationDuration, count: cs.animationIterationCount};
        });
        expect(anim.name).toBe('parkingSpin');
        expect(anim.count).toBe('infinite');
        expect(anim.duration).toBe('2s'); // slowed, not stopped, when the OS asks for less motion
    });
}

test('spinner: at full motion the glyph turns once a second', async ({page}) => {
    await page.emulateMedia({reducedMotion: 'no-preference'});
    const item = await panelItem(page, fixtures.parking);
    const duration = await item.locator('i.fa-circle-notch').evaluate(el => getComputedStyle(el).animationDuration);
    expect(duration).toBe('1s');
});
