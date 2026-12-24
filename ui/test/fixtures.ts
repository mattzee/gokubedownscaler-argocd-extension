// Cluster fixtures: what Argo CD's API would return for the Application's
// Namespace, its workloads and its pods, at a fixed instant. A fixture is the
// namespace's annotations plus what is running, not a canned status.

import type {Application, KubeObject, ResourceNode} from '../src/types/argo';
import type {StatusInput} from '../src/core/status';

export const NS = 'team-a-dev';
export const UPTIME = 'Mon-Fri 08:00-20:00 Pacific/Auckland';

// Fixed instants, so times and DST abbreviations are deterministic.
// JAN_NOW: Thu 15 Jan 2026 10:00 NZDT, inside the weekday window.
// JUL_NOW: Wed 15 Jul 2026 22:00 NZST, outside it.
export const JAN_NOW = Date.parse('2026-01-14T21:00:00Z');
export const JUL_NOW = Date.parse('2026-07-15T10:00:00Z');
export const MIN = 60000,
    HOUR = 60 * MIN;

export const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
export const span = (from: number, to: number) => `${iso(from)} - ${iso(to)}`;

export const ANN = {
    enabled: 'namespace-pause/enabled',
    enabledLegacy: 'environment-parking/enabled',
    uptime: 'downscaler/uptime',
    fu: 'downscaler/force-uptime',
    fd: 'downscaler/force-downtime',
    orig: 'downscaler/original-replicas'
};
const base = {[ANN.enabled]: 'true', [ANN.uptime]: UPTIME};

function workload(kind: string, name: string, desired: number, ready: number, extraAnn?: Record<string, string>): KubeObject {
    return {
        apiVersion: 'apps/v1',
        kind,
        metadata: {name, namespace: NS, annotations: {'argocd.argoproj.io/tracking-id': `demo:apps/${kind}:${NS}/${name}`, ...(extraAnn || {})}},
        spec: {replicas: desired},
        status: {readyReplicas: ready}
    };
}
export const deploy = (n: string, d: number, r: number, a?: Record<string, string>) => workload('Deployment', n, d, r, a);
export const sts = (n: string, d: number, r: number, a?: Record<string, string>) => workload('StatefulSet', n, d, r, a);
export const pausedDeploy = (n: string, orig: number) => deploy(n, 0, 0, {[ANN.orig]: String(orig)});

// A pod as a resource-tree node: Argo gives a "Status Reason" and a "Node",
// never the phase.
export const pod = (name: string, reason: string, node?: string): ResourceNode => ({
    group: '',
    version: 'v1',
    kind: 'Pod',
    namespace: NS,
    name,
    info: [
        {name: 'Status Reason', value: reason},
        {name: 'Node', value: node === undefined ? 'desktop-worker' : node},
        {name: 'Containers', value: reason === 'Running' ? '1/1' : '0/1'}
    ]
});

const onDemandWindow = (now: number) => span(now - MIN, now + 2 * HOUR);

export const fixtures: Record<string, StatusInput> = {
    scheduled: {now: JAN_NOW, annotations: base, workloads: [deploy('web', 2, 2)], pods: [pod('web-1', 'Running'), pod('web-2', 'Running')]},
    paused: {now: JUL_NOW, annotations: base, workloads: [pausedDeploy('web', 2)], pods: []},
    ondemand: {now: JUL_NOW, annotations: {...base, [ANN.fu]: onDemandWindow(JUL_NOW)}, workloads: [deploy('web', 2, 2)], pods: [pod('web-1', 'Running'), pod('web-2', 'Running')]},
    misconfigured: {now: JUL_NOW, annotations: {...base, [ANN.fu]: onDemandWindow(JUL_NOW), [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR)}, workloads: [], pods: []},
    pinned: {now: JUL_NOW, annotations: {...base, [ANN.fu]: 'true'}, workloads: [deploy('web', 2, 2)], pods: []},
    notEnabled: {now: JUL_NOW, annotations: {[ANN.uptime]: UPTIME}, workloads: [], pods: []},
    untracked: {now: JUL_NOW, tracked: false},
    pausing: {
        now: JUL_NOW,
        annotations: base,
        workloads: [pausedDeploy('web', 2)],
        pods: [pod('web-1', 'Terminating'), pod('web-2', 'Terminating'), pod('data-0', 'Terminating')]
    },
    // Running hours of "never": on demand only, so times render in the viewer's zone.
    noTimezone: {now: JUL_NOW, annotations: {[ANN.enabled]: 'true', [ANN.uptime]: 'never', [ANN.fu]: onDemandWindow(JUL_NOW)}, workloads: [deploy('web', 1, 1)], pods: []},
    // Running hours this panel can't read, because they leave out the days.
    hoursUnreadable: {
        now: JUL_NOW,
        annotations: {[ANN.enabled]: 'true', [ANN.uptime]: '07:00-23:30 Pacific/Auckland'},
        workloads: [deploy('web', 2, 2)],
        pods: [pod('web-1', 'Running'), pod('web-2', 'Running')]
    },
    // Told to be up, the cluster not caught up yet.
    starting: {
        now: JUL_NOW,
        annotations: {...base, [ANN.fu]: onDemandWindow(JUL_NOW)},
        workloads: [deploy('web', 2, 2), sts('data', 2, 0), pausedDeploy('worker', 1)],
        pods: [pod('web-1', 'Running'), pod('web-2', 'Running'), pod('data-0', 'ContainerCreating')]
    },
    resumingCapacity: {
        now: JUL_NOW,
        annotations: {...base, [ANN.fu]: onDemandWindow(JUL_NOW)},
        workloads: [sts('data', 2, 0)],
        pods: [pod('data-0', 'Pending', ''), pod('data-1', 'Pending', '')]
    },
    // Paused by a pause window, outside scheduled hours too.
    pausedWindow: {
        now: JUL_NOW,
        annotations: {...base, [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR)},
        workloads: [pausedDeploy('web', 2)],
        pods: []
    },
    // Paused indefinitely: until someone resumes it.
    pausedOpen: {now: JUL_NOW, annotations: {...base, [ANN.fd]: 'true'}, workloads: [pausedDeploy('web', 2)], pods: []},
    // Up around the clock: pause has no scheduled wake to pause until.
    alwaysUp: {
        now: JUL_NOW,
        annotations: {[ANN.enabled]: 'true', [ANN.uptime]: 'Mon-Sun 00:00-24:00 UTC'},
        workloads: [deploy('web', 2, 2)],
        pods: [pod('web-1', 'Running'), pod('web-2', 'Running')]
    },
    // Running on its schedule, with a pause planned for an hour from now.
    pausePlanned: {
        now: JAN_NOW,
        annotations: {...base, [ANN.fd]: span(JAN_NOW + HOUR, JAN_NOW + 3 * HOUR)},
        workloads: [deploy('web', 2, 2)],
        pods: [pod('web-1', 'Running'), pod('web-2', 'Running')]
    },
    settledOnDemand: {
        now: JUL_NOW,
        annotations: {...base, [ANN.fu]: onDemandWindow(JUL_NOW)},
        workloads: [deploy('web', 2, 2)],
        pods: [pod('web-1', 'Running'), pod('web-2', 'Running')]
    }
};

// The Application the harness mounts. The Namespace is in status.resources, as
// it is when declared in Git; that is what shouldDisplay checks.
export const application: Application = {
    metadata: {name: 'demo', namespace: 'argocd'},
    spec: {project: 'default', destination: {namespace: NS}},
    status: {resources: [{group: '', version: 'v1', kind: 'Namespace', name: NS, status: 'Synced'}]}
};
