// Clicks the real extension in the e2e setup's Argo CD, then checks with kubectl what
// the downscaler really did to the pods. Run it with make test-e2e.
import {expect, test, type Locator, type Page} from '@playwright/test';
import {execFileSync} from 'child_process';

const ARGO = process.env.ARGO_URL || 'https://localhost';
const APP = process.env.ARGO_APP_NAME || 'pause-demo-fork';
const NS = process.env.PAUSE_NS || APP;
const CTX = process.env.KUBE_CONTEXT || 'docker-desktop';
// The demo's 5 pods plus the 9 data-service pods; the e2e setup's Makefile sets it.
const WANT_UP = Number(process.env.WANT_UP || 14);

type Check = {ok: boolean; [detail: string]: unknown};

const kubectl = (...args: string[]): string => execFileSync('kubectl', ['--context', CTX, ...args], {encoding: 'utf8'});

function pods() {
    const out = kubectl(
        'get',
        'pods',
        '-n',
        NS,
        '-o',
        "jsonpath={range .items[*]}{.metadata.name}|{.metadata.deletionTimestamp}|{range .status.conditions[?(@.type=='Ready')]}{.status}{end}{'\\n'}{end}"
    );
    const rows: string[][] = out
        .split('\n')
        .filter(Boolean)
        .map(line => line.split('|'));
    return {total: rows.length, ready: rows.filter(r => !r[1] && r[2] === 'True').length, names: rows.map(r => r[0])};
}

async function until(desc: string, fn: () => Check, timeoutMs: number) {
    const end = Date.now() + timeoutMs;
    let last: Check | undefined;
    while (Date.now() < end) {
        last = fn();
        console.log(`  [kube] ${desc}: ${JSON.stringify(last)}`);
        if (last.ok) return last;
        await new Promise(r => setTimeout(r, 10_000));
    }
    throw new Error(`timed out waiting for: ${desc} (last=${JSON.stringify(last)})`);
}

function clearWindows() {
    kubectl('annotate', 'ns', NS, 'downscaler/force-downtime-', 'downscaler/force-uptime-', '--overwrite');
}

// The status-panel item is a button whose text is "PAUSE <state> <detail>".
async function openApp(page: Page) {
    // Docker Desktop's LoadBalancer drops the first connection after a quiet spell.
    for (let i = 1; ; i++) {
        try {
            await page.goto(`${ARGO}/applications/argocd/${APP}`);
            break;
        } catch (e) {
            if (i >= 5) throw e;
            console.log(`  [ui] page load failed (${(e as Error).message.split('\n')[0]}), retry ${i}`);
            await page.waitForTimeout(2_000);
        }
    }
    const status = page.getByRole('button', {name: /^PAUSE\b/});
    await expect(status).toBeVisible({timeout: 60_000});
    console.log(`  [ui] status panel: "${(await status.innerText()).replace(/\s+/g, ' ').trim()}"`);
    return status;
}

// Opens the flyout and clicks the first action button whose name matches.
async function clickAction(page: Page, status: Locator, name: RegExp) {
    await status.click();
    const button = page.getByRole('button', {name}).first();
    await expect(button).toBeVisible({timeout: 30_000});
    console.log(`  [ui] clicking "${(await button.innerText()).trim()}"`);
    await button.click();
}

const allReady = () => {
    const p = pods();
    return {ok: p.ready >= WANT_UP, ready: p.ready, total: p.total};
};

test.describe.configure({mode: 'serial'});
test.setTimeout(20 * 60_000);

test.beforeAll(() => clearWindows());
test.afterAll(() => clearWindows());

test('pause then resume the namespace by clicking the extension in Argo CD', async ({page}) => {
    const shot = (name: string) => page.screenshot({path: test.info().outputPath(name)});

    await test.step('the namespace is up before the test', async () => {
        await until('all pods ready', allReady, 10 * 60_000);
    });

    let status = await test.step('the PAUSE panel shows Running', async () => {
        const s = await openApp(page);
        await expect(s).toContainText(/Running/);
        await shot('live-1-running.png');
        return s;
    });

    await test.step('click PAUSE in the flyout', async () => {
        await clickAction(page, status, /^PAUSE (FOR|UNTIL|INDEFINITELY)/);
        await expect(page.getByText(/pause saved|paused until someone resumes it/i)).toBeVisible({timeout: 30_000});
    });

    await test.step('the downscaler drains every pod, data tier included', async () => {
        await until(
            'no pods left',
            () => {
                const p = pods();
                return {ok: p.total === 0, total: p.total, left: p.names};
            },
            8 * 60_000
        );
    });

    status = await test.step('the PAUSE panel shows Paused', async () => {
        const s = await openApp(page);
        await expect(s).toContainText(/Paused/, {timeout: 60_000});
        await shot('live-2-paused.png');
        return s;
    });

    await test.step('click RESUME in the flyout', async () => {
        await clickAction(page, status, /^RESUME/);
        await expect(page.getByText(/resume saved/i)).toBeVisible({timeout: 30_000});
    });

    await test.step('every pod comes back, data tier included', async () => {
        await until('all pods ready', allReady, 10 * 60_000);
    });

    await test.step('the PAUSE panel shows Running again', async () => {
        const s = await openApp(page);
        await expect(s).toContainText(/Running/, {timeout: 60_000});
        await shot('live-3-running-again.png');
    });
});
