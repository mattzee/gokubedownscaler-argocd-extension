import type {ResourceNode, ResourceRef} from '../types/argo';
import type {Workload} from './workloads';

// One row of the flyout's services list.
export type ServiceState = 'stopping' | 'starting' | 'running' | 'paused' | 'waiting';

export interface ServiceRow {
    key: string;
    name: string;
    // The kind people know it by: Deployment, PostgreSQL, Redis, ...
    type: string;
    state: ServiceState;
    ready: number;
    // How many copies it should have, or null when nothing recorded it (a
    // paused PostgreSQL, or an operator kind that pauses by a setting).
    wanted: number | null;
    // When its oldest pod started waiting for the cluster to place it (epoch ms).
    waitingSince: number | null;
}

// Where the namespace is heading. "down" while paused or pausing, "up" while
// running or resuming, "hold" when a setting keeps it as it is.
export type Heading = 'up' | 'down' | 'hold';

export const headingOf = (state: string | undefined): Heading => (state === 'paused' ? 'down' : state === 'scheduled-up' || state === 'on-demand-up' ? 'up' : 'hold');

// The names people know operator kinds by. Anything else shows its kind.
const TYPE_NAMES: Record<string, string> = {
    Cluster: 'PostgreSQL',
    Elasticsearch: 'Elasticsearch',
    RabbitmqCluster: 'RabbitMQ',
    MongoDBCommunity: 'MongoDB',
    RedisReplication: 'Redis',
    RedisSentinel: 'Redis',
    RedisCluster: 'Redis',
    Redis: 'Redis'
};

// Kinds that are services themselves. A workload controlled by anything else
// (an Elasticsearch, a RabbitmqCluster) is one copy-set of that operator's
// service, so it is grouped under its owner.
const OWN_KINDS: Record<string, boolean> = {Deployment: true, StatefulSet: true, ReplicaSet: true};

export const typeName = (kind: string): string => TYPE_NAMES[kind] || kind;

const groupOf = (w: Workload): {key: string; kind: string; name: string} =>
    w.ownerKind && w.ownerName && !OWN_KINDS[w.ownerKind]
        ? {key: `${w.ownerKind}/${w.ownerName}`, kind: w.ownerKind, name: w.ownerName}
        : {key: `${w.kind}/${w.name}`, kind: w.kind, name: w.name};

export const ownerKey = (w: Workload): string | null => {
    const g = groupOf(w);
    return g.kind === w.kind && g.name === w.name ? null : g.key;
};

const info = (node: ResourceNode, name: string): string => {
    const i = (node.info || []).find(x => x.name === name);
    return i ? i.value || '' : '';
};

// The same test podCounts uses: the scheduler hasn't given it a node yet.
const unplaced = (p: ResourceNode): boolean => {
    const reason = info(p, 'Status Reason');
    return (reason === 'Pending' || reason === 'SchedulingGated') && !info(p, 'Node');
};

const refKey = (r: Pick<ResourceRef, 'kind' | 'name'>): string => `${r.kind}/${r.name}`;

// For each workload, when its oldest unplaced pod was created. A pod's parent
// is its StatefulSet, its CNPG Cluster or its ReplicaSet, whose parent is the
// Deployment; the tree's parentRefs give both steps.
export function waitingByWorkload(nodes: ResourceNode[] | null | undefined): Record<string, number> {
    const parents: Record<string, ResourceRef[]> = {};
    (nodes || []).forEach(n => {
        if (n.parentRefs) parents[refKey(n)] = n.parentRefs;
    });
    const out: Record<string, number> = {};
    (nodes || [])
        .filter(n => n.kind === 'Pod' && !n.group && unplaced(n))
        .forEach(p => {
            const since = p.createdAt ? Date.parse(p.createdAt) : NaN;
            (p.parentRefs || []).forEach(r => {
                const keys = r.kind === 'ReplicaSet' ? (parents[refKey(r)] || []).map(refKey) : [refKey(r)];
                keys.forEach(k => {
                    const t = isNaN(since) ? Number.MAX_SAFE_INTEGER : since;
                    out[k] = Math.min(out[k] === undefined ? t : out[k], t);
                });
            });
        });
    return out;
}

interface Group {
    key: string;
    kind: string;
    name: string;
    ready: number;
    desired: number;
    original: number | null;
    // Every member recorded an original (or there is an owner's).
    originalKnown: boolean;
    wakesTo: number;
    pausedFlag: boolean;
    waitingSince: number | null;
}

// The rows, with operator workloads folded into one row per operator resource.
// ownerOriginals holds the original count read from each operator resource,
// keyed "Kind/name", for the operators whose own count we fetched.
export function serviceRows(
    workloads: Workload[] | null | undefined,
    heading: Heading,
    waiting?: Record<string, number> | null,
    ownerOriginals?: Record<string, number | null> | null
): ServiceRow[] {
    const groups: Record<string, Group> = {};
    const order: string[] = [];
    (workloads || []).forEach(w => {
        const g = groupOf(w);
        let grp = groups[g.key];
        if (!grp) {
            grp = groups[g.key] = {
                key: g.key,
                kind: g.kind,
                name: g.name,
                ready: 0,
                desired: 0,
                original: null,
                originalKnown: true,
                wakesTo: 0,
                pausedFlag: true,
                waitingSince: null
            };
            order.push(g.key);
        }
        grp.ready += w.ready;
        grp.desired += w.desired;
        grp.wakesTo += w.wakesTo || 0;
        grp.pausedFlag = grp.pausedFlag && w.paused;
        if (w.original == null) grp.originalKnown = false;
        else grp.original = (grp.original || 0) + w.original;
        const ws = waiting && waiting[`${w.kind}/${w.name}`];
        if (ws !== undefined && ws !== null) grp.waitingSince = grp.waitingSince == null ? ws : Math.min(grp.waitingSince, ws);
    });
    return order.map(k => {
        const g = groups[k];
        const fromOwner = ownerOriginals && g.key in ownerOriginals ? ownerOriginals[g.key] : undefined;
        // The owner's count wins when it has one; when it has none, the counts its
        // workloads recorded still stand.
        const original = fromOwner != null ? fromOwner : g.originalKnown ? g.original : null;
        const row: ServiceRow = {key: g.key, name: g.name, type: typeName(g.kind), state: 'running', ready: g.ready, wanted: null, waitingSince: null};
        if (heading === 'down') {
            row.wanted = original != null ? original : g.desired > 0 ? g.desired : null;
            row.state = g.ready > 0 || g.desired > 0 ? 'stopping' : 'paused';
        } else if (heading === 'up') {
            // Until the downscaler puts it back, desired is still 0 and the
            // recorded original, or a sleeping PostgreSQL, says what it is coming back to.
            const target = original || g.wakesTo;
            const restoring = g.desired === 0 && target > 0;
            row.wanted = restoring ? target : g.desired;
            if (g.waitingSince != null) {
                row.state = 'waiting';
                row.waitingSince = g.waitingSince;
            } else if (restoring || g.pausedFlag || g.ready < g.desired) row.state = 'starting';
            else row.state = 'running';
        } else {
            row.wanted = g.desired > 0 ? g.desired : original;
            row.state = g.ready > 0 ? 'running' : 'paused';
        }
        return row;
    });
}

const RANK: Record<ServiceState, number> = {waiting: 0, stopping: 1, starting: 1, running: 2, paused: 2};

// Changing and stuck rows first, then by name.
export function sortRows(rows: ServiceRow[]): ServiceRow[] {
    return rows.slice().sort((a, b) => RANK[a.state] - RANK[b.state] || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export const changing = (r: ServiceRow): boolean => r.state === 'stopping' || r.state === 'starting' || r.state === 'waiting';

// The flyout shows at most this many rows before "N more services".
export const MAX_ROWS = 6;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// The line under a cut-off list: "28 more services, all running."
export function moreLine(rest: ServiceRow[]): string {
    const n = rest.length;
    const what = plural(n, 'more service', 'more services');
    if (rest.every(r => r.state === 'running')) return `${what}, ${n === 1 ? 'running' : 'all running'}.`;
    if (rest.every(r => r.state === 'paused')) return `${what}, ${n === 1 ? 'paused' : 'all paused'}.`;
    return `${what}.`;
}

// The one-line summary when nothing is changing: "All 5 services are running."
export function summaryLine(rows: ServiceRow[]): string {
    const n = rows.length;
    if (!n) return 'No services found in this namespace.';
    const running = rows.filter(r => r.state === 'running').length;
    if (running === n) return n === 1 ? 'Its one service is running.' : `All ${n} services are running.`;
    if (running === 0) return n === 1 ? 'Its one service is paused.' : `All ${n} services are paused.`;
    return `${plural(running, 'service', 'services')} running, ${n - running} paused.`;
}

// "Waiting 6 minutes for the cluster to start it." Neutral about why: a pod
// with no node may be short of room or waiting on storage.
// Said under the list when Argo CD wouldn't show some services.
export const missedLine = (n: number): string =>
    !n ? '' : n === 1 ? "Argo CD couldn't show one service, so it's left out here." : `Argo CD couldn't show ${n} services, so they're left out here.`;

export function waitingLine(since: number, now: number): string {
    const mins = Math.floor((now - since) / 60000);
    if (!(mins >= 1) || since === Number.MAX_SAFE_INTEGER) return 'Waiting for the cluster to start it. Its events in Argo CD say why.';
    return `Waiting ${plural(mins, 'minute', 'minutes')} for the cluster to start it. Its events in Argo CD say why.`;
}

export const countText = (r: ServiceRow): string => (r.wanted == null ? '' : `${r.ready} of ${r.wanted}`);
