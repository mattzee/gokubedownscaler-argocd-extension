// A stand-in for the few Argo CD API endpoints the extension uses, served with
// page.route so the harness needs no cluster:
//   GET  /api/v1/applications/{app}/resource        the Namespace, a workload
//   GET  /api/v1/applications/{app}/resource-tree   pods and workload refs
//   GET  /api/v1/applications/{app}/events          for who paused it
//   POST /api/v1/applications/{app}/resource/actions/v2
// Actions change the fixture's annotations the way the Lua does (start sets
// force-uptime and drops force-downtime, pause the reverse, clear drops both),
// using the fixture's fixed clock, so the next poll sees the result.

import type {Page, Route} from '@playwright/test';
import type {StatusInput} from '../../src/core/status';
import type {KubeObject} from '../../src/types/argo';
import {iso, NS} from '../fixtures';

const PRESETS: Record<string, number> = {'1h': 3600, '2h': 7200, '4h': 14400, '8h': 28800};
const FU = 'downscaler/force-uptime',
    FD = 'downscaler/force-downtime';

function windowFor(params: Record<string, string>, now: number): string {
    const until = params.until ? Number(params.until) * 1000 : null;
    const end = until || now + (PRESETS[params.duration] || 3600) * 1000;
    return `${iso(Math.floor(now / 1000) * 1000)} - ${iso(end)}`;
}

// A cluster fixture, plus the operator resources (an Elasticsearch, a
// RedisReplication) that own some of its StatefulSets. They show in the tree
// and can be read like any resource.
// gitUptime is the running hours in the namespace's Git manifest: left out, Git
// matches the cluster; '' means Git has none. gitUnreadable answers the Git
// manifest read with 403; gitNotJson with a 200 HTML page, as a proxy might.
export type FakeCluster = StatusInput & {owners?: KubeObject[]; gitUptime?: string; gitUnreadable?: boolean; gitNotJson?: boolean};

// The tree group for a manifest: its apiVersion's group, "" for the core group.
const groupOf = (m: KubeObject): string => {
    const v = m.apiVersion || (m.kind === 'Cluster' ? 'postgresql.cnpg.io/v1' : 'apps/v1');
    return v.indexOf('/') > 0 ? v.slice(0, v.indexOf('/')) : '';
};

export interface FakeOptions {
    // Hold each action this long before answering.
    actionDelayMs?: number;
    // Answer actions 200 but change nothing.
    noop?: boolean;
    // Refuse to show these workloads ("Kind/name") from the start.
    failWorkloads?: string[];
}

export interface RecordedAction {
    action: string;
    params: Record<string, string>;
    resourceName: string;
    kind: string;
}

export interface FakeArgo {
    cluster: FakeCluster;
    now: number;
    calls: {resume: number; pause: number; clear: number; namespaceReads: number; actions: RecordedAction[]; [action: string]: number | RecordedAction[]};
    failReads: boolean;
    // Fail only the resource tree, or only these workloads ("Kind/name").
    failTree: boolean;
    failWorkloads: string[];
}

export async function fakeArgo(page: Page, cluster: FakeCluster, opts?: FakeOptions): Promise<FakeArgo> {
    opts = opts || {};
    const state: FakeArgo = {
        cluster: JSON.parse(JSON.stringify(cluster)),
        now: cluster.now == null ? Date.now() : cluster.now,
        calls: {resume: 0, pause: 0, clear: 0, namespaceReads: 0, actions: []},
        failReads: false,
        failTree: false,
        failWorkloads: opts.failWorkloads || []
    };
    if (cluster.now != null) await page.clock.setFixedTime(new Date(cluster.now));

    const json = (route: Route, status: number, body: unknown) => route.fulfill({status, contentType: 'application/json', body: JSON.stringify(body)});

    await page.route('**/api/v1/applications/**', async route => {
        const req = route.request();
        const url = new URL(req.url());
        const c = state.cluster;

        if (req.method() === 'POST' && url.pathname.endsWith('/resource/actions/v2')) {
            const body = req.postDataJSON();
            const params: Record<string, string> = {};
            (body.resourceActionParameters || []).forEach((p: {name: string; value: string}) => {
                params[p.name] = p.value;
            });
            state.calls[body.action] = ((state.calls[body.action] as number) || 0) + 1;
            state.calls.actions.push({action: body.action, params, resourceName: body.resourceName, kind: body.kind});
            if (opts.actionDelayMs) await new Promise(r => setTimeout(r, opts.actionDelayMs));
            if (!opts.noop) {
                const a = (c.annotations = c.annotations || {});
                if (body.action === 'resume') {
                    a[FU] = windowFor(params, state.now);
                    delete a[FD];
                }
                if (body.action === 'pause') {
                    delete a[FU];
                    a[FD] = params.duration === 'open' ? 'true' : windowFor(params, state.now);
                }
                if (body.action === 'clear') {
                    delete a[FU];
                    delete a[FD];
                }
            }
            return json(route, 200, {});
        }

        if (state.failReads) return json(route, 502, {error: 'unavailable', message: 'argocd-server is unavailable'});

        if (url.pathname.endsWith('/resource-tree')) {
            if (state.failTree) return json(route, 403, {error: 'permission denied', code: 7, message: 'permission denied'});
            const nodes = [{group: '', version: 'v1', kind: 'Namespace', name: NS}]
                .concat((c.workloads || []).concat(c.owners || []).map(w => ({group: groupOf(w), version: 'v1', kind: w.kind, namespace: NS, name: w.metadata!.name})))
                .concat((c.pods || []) as never[])
                .concat((c.nodes || []) as never[]);
            return json(route, 200, {nodes});
        }

        if (url.pathname.endsWith('/managed-resources')) {
            if (c.gitUnreadable) return json(route, 403, {error: 'permission denied', code: 7, message: 'permission denied'});
            if (c.gitNotJson) return route.fulfill({status: 200, contentType: 'text/html', body: '<html>Sign in</html>'});
            const live = c.annotations || {};
            const annotations: Record<string, string> = {};
            Object.keys(live).forEach(k => {
                if (k !== 'downscaler/uptime' && k !== FU && k !== FD) annotations[k] = live[k];
            });
            const up = c.gitUptime === undefined ? live['downscaler/uptime'] : c.gitUptime;
            if (up) annotations['downscaler/uptime'] = up;
            const target = {apiVersion: 'v1', kind: 'Namespace', metadata: {name: url.searchParams.get('name'), annotations}};
            return json(route, 200, {items: [{kind: 'Namespace', name: url.searchParams.get('name'), targetState: JSON.stringify(target)}]});
        }

        if (url.pathname.endsWith('/events')) return json(route, 200, {items: c.events || []});

        if (url.pathname.endsWith('/resource')) {
            const kind = url.searchParams.get('kind'),
                name = url.searchParams.get('resourceName');
            if (kind === 'Namespace') {
                state.calls.namespaceReads++;
                if (c.tracked === false) return json(route, 404, {error: 'not found', code: 5, message: `Namespace ${name} not found as part of application demo`});
                return json(route, 200, {manifest: JSON.stringify({apiVersion: 'v1', kind: 'Namespace', metadata: {name, annotations: c.annotations || {}}})});
            }
            if (state.failWorkloads.indexOf(`${kind}/${name}`) >= 0) return json(route, 403, {error: 'permission denied', code: 7, message: 'permission denied'});
            const w = (c.workloads || []).concat(c.owners || []).find(x => x.kind === kind && x.metadata!.name === name);
            if (w) return json(route, 200, {manifest: JSON.stringify(w)});
            return json(route, 404, {error: 'not found', code: 5, message: `${kind} ${name} not found as part of application demo`});
        }

        return json(route, 404, {message: 'fake-argo: unhandled ' + url.pathname});
    });
    return state;
}
