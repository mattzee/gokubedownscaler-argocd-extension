// Builds the extension and the harness host bundles before every run, so the
// tests always exercise the current code: from the VS Code Test Explorer, a
// terminal, make or CI alike. Nobody has to remember a build step.
import {execSync} from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

export default function globalSetup(): void {
    const ui = path.resolve(__dirname, '../..');
    // The harness hosts Argo CD's React 16 and 19; their packages install once.
    if (!fs.existsSync(path.join(ui, 'test/integration/host/react16/node_modules')) || !fs.existsSync(path.join(ui, 'test/integration/host/react19/node_modules'))) {
        console.log('integration setup: installing the React 16 and 19 test hosts');
        execSync('npm run --silent test:integration:setup', {cwd: ui, stdio: 'inherit'});
    }
    console.log('integration setup: building the extension and the test page');
    execSync('npm run --silent test:integration:build', {cwd: ui, stdio: 'inherit'});
}
