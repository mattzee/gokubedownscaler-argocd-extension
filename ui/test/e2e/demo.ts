// Shared by the end-to-end tests: one demo namespace, seen from both sides. kubectl
// says what the downscaler really did, and the browser shows what the extension says.
import {expect, test, type Page} from '@playwright/test';
import {execFileSync} from 'child_process';
import {ARGO_URL, KUBE_CONTEXT} from './cluster';

export const FORCE_UP = 'downscaler/force-uptime';
export const FORCE_DOWN = 'downscaler/force-downtime';

type Check = {ok: boolean; [detail: string]: unknown};

export const kubectl = (...args: string[]): string => execFileSync('kubectl', ['--context', KUBE_CONTEXT, ...args], {encoding: 'utf8'});

export async function until(desc: string, fn: () => Check, timeoutMs: number) {
    const end = Date.now() + timeoutMs;
    let last: Check | undefined;
    while (Date.now() < end) {
        last = fn();
        console.log(`  [kube] ${desc}: ${JSON.stringify(last)}`);
        if (last.ok) return last;
        await new Promise(r => setTimeout(r, 5_000));
    }
    throw new Error(`timed out waiting for: ${desc} (last=${JSON.stringify(last)})`);
}

// The namespace, by kubectl. `size` is how many pods it has when it is up.
export function demo(ns: string, size: number) {
    const pods = () => {
        const out = kubectl(
            'get',
            'pods',
            '-n',
            ns,
            '-o',
            "jsonpath={range .items[*]}{.metadata.name}|{.metadata.deletionTimestamp}|{range .status.conditions[?(@.type=='Ready')]}{.status}{end}{'\\n'}{end}"
        );
        const rows: string[][] = out
            .split('\n')
            .filter(Boolean)
            .map(line => line.split('|'));
        return {total: rows.length, ready: rows.filter(r => !r[1] && r[2] === 'True').length, names: rows.map(r => r[0])};
    };
    return {
        pods,
        annotations: (): Record<string, string> => JSON.parse(kubectl('get', 'ns', ns, '-o', 'json')).metadata.annotations || {},
        annotate: (...values: string[]) => kubectl('annotate', 'ns', ns, '--overwrite', ...values),
        clearWindows: () => kubectl('annotate', 'ns', ns, '--overwrite', `${FORCE_DOWN}-`, `${FORCE_UP}-`),
        allReady: (timeoutMs: number) =>
            until(
                `${ns}: all pods ready`,
                () => {
                    const p = pods();
                    return {ok: p.ready >= size, ready: p.ready, total: p.total};
                },
                timeoutMs
            ),
        noPods: (timeoutMs: number) =>
            until(
                `${ns}: no pods left`,
                () => {
                    const p = pods();
                    return {ok: p.total === 0, total: p.total, left: p.names};
                },
                timeoutMs
            ),
        // Watches for over two of the downscaler's 30-second looks, to be sure it leaves
        // the namespace as it is.
        stays: async (want: 'up' | 'down') => {
            const watched = Date.now() + 75_000;
            await until(
                `${ns}: stays ${want}`,
                () => {
                    const p = pods();
                    if (want === 'up' ? p.ready < size : p.total > 0) throw new Error(`${ns} did not stay ${want}: ${JSON.stringify(p)}`);
                    return {ok: Date.now() >= watched, ready: p.ready};
                },
                90_000
            );
        }
    };
}

// Puts a picture of the page in the report, under the test it belongs to.
export async function picture(page: Page, name: string) {
    const path = test.info().outputPath(`${name}.png`);
    await page.screenshot({path});
    await test.info().attach(name, {path});
}

// Opens the Application in Argo CD, in the view named: the ordinary tree, or "Pause".
export async function openArgo(page: Page, app: string, view = 'tree') {
    // Docker Desktop's LoadBalancer drops the first connection after a quiet spell.
    await expect(() => page.goto(`${ARGO_URL}/applications/argocd/${app}?view=${view}`)).toPass({timeout: 30_000});
    await expect(argoPanel(page, 'APP HEALTH')).toBeVisible({timeout: 60_000});
}

// One item of Argo CD's status bar, by its label.
export const argoPanel = (page: Page, label: string) => page.locator('.application-status-panel__item').filter({has: page.locator('label', {hasText: label})});

export const pausePanel = (page: Page) => argoPanel(page, 'PAUSE');

// Opens the Application and returns its PAUSE item once it has loaded.
export async function openApp(page: Page, app: string) {
    await openArgo(page, app);
    const status = pausePanel(page);
    await expect(status.locator('.application-status-panel__item-value i')).toBeVisible({timeout: 60_000});
    console.log(`  [ui] status panel: "${(await status.innerText()).replace(/\s+/g, ' ').trim()}"`);
    return status;
}

// Opens the flyout, which always shows the schedule card.
export async function openFlyout(page: Page) {
    await pausePanel(page).click();
    // It slides in from the side, so wait for the whole card.
    await expect(scheduleCard(page)).toBeInViewport({ratio: 1, timeout: 30_000});
}

export const box = (page: Page, name: string) => page.getByRole('region', {name, exact: true});
export const scheduleCard = (page: Page) => box(page, 'Schedule');
// The card the flyout shows only while someone has paused or started it by hand.
export const exceptionCard = (page: Page) => box(page, 'Exception to the schedule');

// Nobody signs in to the e2e setup's Argo CD, so the card has no name to show
// and says "by hand".
export async function expectCard(page: Page, title: string, text: string | RegExp = /Until .+\. Then it goes back to its schedule\./) {
    const card = exceptionCard(page);
    await expect(card).toContainText(title, {timeout: 30_000});
    await expect(card).toContainText(text);
    await expect(card.getByRole('button', {name: /Put it back on its schedule/})).toBeVisible();
}

// The shortest time the flyout offers is an hour, so this changes the end of the next
// pause or resume on its way to Argo CD. The action and everything after it are real.
export const endsAt = (page: Page, end: number) =>
    page.route(
        '**/resource/actions/v2',
        route => {
            const body = JSON.parse(route.request().postData() || '{}');
            return route.continue({postData: JSON.stringify({...body, resourceActionParameters: [{name: 'until', value: String(Math.floor(end / 1000))}]})});
        },
        {times: 1}
    );

// Clicks the first button in the open flyout whose name matches.
export async function clickAction(page: Page, name: RegExp) {
    const button = page.getByRole('button', {name}).first();
    await expect(button).toBeVisible({timeout: 30_000});
    console.log(`  [ui] clicking "${(await button.innerText()).trim()}"`);
    await button.click();
}
