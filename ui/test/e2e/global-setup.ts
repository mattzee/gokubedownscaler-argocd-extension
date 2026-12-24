// Before the end-to-end tests: make sure the e2e setup is up and that Argo CD
// is serving the extension as it is in ui/src right now. Runs however the tests
// are started (VS Code Test Explorer, make, npm), so nobody tests a stale build.
//
// It changes only what needs changing: the extension is loaded, and
// argocd-server restarted, only when the build differs from what Argo CD has.
// It never brings up or removes the e2e setup itself; that takes minutes and a
// GoKubeDownscaler checkout, so it says how instead.
import {execFileSync, execSync} from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import {KUBE_CONTEXT, SMALL_DEMOS, smallDemo} from './cluster';

const APPS = [process.env.ARGO_APP_NAME || 'pause-demo-fork', 'pause-demo-optout', ...Array.from({length: SMALL_DEMOS}, (_, i) => smallDemo(i))];
const ARGO_NS = process.env.ARGO_NS || 'argocd';
const BUNDLE = 'dist/resources/extension-parking.js/extensions-parking.js';
const UP = 'The e2e setup is not up. Bring it up once with: make -C e2e-setup up DOWNSCALER_DIR=<your GoKubeDownscaler checkout>';

const kubectl = (...args: string[]): string =>
    execFileSync('kubectl', ['--context', KUBE_CONTEXT, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024});

function check(what: string, fn: () => unknown, fix: string): void {
    try {
        fn();
    } catch {
        throw new Error(`e2e setup: ${what}. ${fix}`);
    }
}

export default function globalSetup(): void {
    const ui = path.resolve(__dirname, '../..');
    const repo = path.resolve(ui, '..');

    // Only a local cluster, as the e2e setup's Makefile insists.
    check(`kube context ${KUBE_CONTEXT} is not reachable`, () => kubectl('get', '--raw', '/readyz'), 'Start your local cluster, or set KUBE_CONTEXT to the one you use.');
    const server = kubectl('config', 'view', '--minify', '-o', 'jsonpath={.clusters[0].cluster.server}');
    if (!/127\.0\.0\.1|localhost|kubernetes\.docker\.internal/.test(server)) throw new Error(`e2e setup: context ${KUBE_CONTEXT} points at ${server}, not a local cluster.`);
    check('Argo CD is not installed', () => kubectl('-n', ARGO_NS, 'get', 'deploy', 'argocd-server'), UP);
    for (const app of APPS) check(`the demo Application ${app} is missing`, () => kubectl('-n', ARGO_NS, 'get', 'applications.argoproj.io', app), UP);

    console.log('e2e setup: building the extension');
    execSync('npm run --silent build', {cwd: ui, stdio: 'inherit'});
    const built = fs.readFileSync(path.join(ui, BUNDLE), 'utf8');
    let loaded = '';
    try {
        loaded = kubectl('-n', ARGO_NS, 'get', 'configmap', 'parking-extension', '-o', 'jsonpath={.data.extensions-parking\\.js}');
    } catch {
        // Not loaded yet: load it below.
    }
    if (loaded === built) {
        console.log('e2e setup: Argo CD already has this build');
        return;
    }
    console.log('e2e setup: loading this build into Argo CD and restarting argocd-server');
    execFileSync('make', ['--no-print-directory', '-C', 'e2e-setup', 'extension', `KUBE_CONTEXT=${KUBE_CONTEXT}`, `ARGO_NS=${ARGO_NS}`], {cwd: repo, stdio: 'inherit'});
}
