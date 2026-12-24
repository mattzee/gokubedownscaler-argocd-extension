import {pauseEnabled} from '../core/annotations';
import {pausePlan} from '../core/plan';
import {actionUser, deriveStatus, scheduleSourceOf, type PauseStatus, type ScheduleSource} from '../core/status';
import {endOfDay, viewerZone} from '../core/time';
import {ANN} from '../core/annotations';
import {parseForce} from '../core/force';
import {ownerKey} from '../core/services';
import {originalOf, workloadOf} from '../core/workloads';
import type {Application, KubeEvent, KubeObject, ResourceNode} from '../types/argo';
import {destNamespace, getEvents, getResource, getTargetManifest, getTree, runAction, type ActionParams, type ArgoError} from './client';

const WORKLOAD_KINDS: Record<string, boolean> = {'apps/Deployment': true, 'apps/StatefulSet': true, 'postgresql.cnpg.io/Cluster': true};
// Argo CD's events for "who paused it" and "who resumed it", read once per pause
// or resume rather than on every 5-second refresh. Keyed by Application, action
// and the setting's value, so a new timed one reads them again. The list is kept
// for good only once it holds this one's own event, matched to the window's start; until then it
// is read again after a minute, because the event can land a moment after the
// action does. An open-ended pause always writes "true", so one can't be told
// from an earlier one: its list is read again every minute too.
const EVENT_RETRY_MS = 60000;
const eventCache: Record<string, {events: KubeEvent[]; found: boolean; at: number}> = {};

async function actionEvents(app: Application, ns: string, action: 'pause' | 'resume', force: string, now: number): Promise<KubeEvent[]> {
    const appKey = `${app.metadata.namespace || ''}/${app.metadata.name}|`;
    const key = `${appKey}${action}|${force}`;
    const hit = eventCache[key];
    if (hit && (hit.found || Date.now() - hit.at < EVENT_RETRY_MS)) return hit.events;
    // No permission to read events, or Argo CD failing: carry on without a name.
    const list = await getEvents(app).catch(() => null);
    const target = `/Namespace/${ns}`;
    const events = ((list && list.items) || []).filter(e => {
        const msg = (e.message || '').trim();
        return e.reason === 'ResourceActionRan' && msg.slice(-target.length) === target;
    });
    const window = parseForce(force, now);
    Object.keys(eventCache).forEach(k => {
        if (k.indexOf(appKey) === 0) delete eventCache[k];
    });
    eventCache[key] = {events, found: !!window.absolute && !!actionUser(events, action, ns, window.from), at: Date.now()};
    return events;
}

// Where the running hours come from, read once a minute rather than on every
// refresh, and again as soon as they change on the namespace.
const SOURCE_TTL_MS = 60000;
const sourceCache: Record<string, {source: ScheduleSource; at: number}> = {};

async function scheduleSource(app: Application, ns: string, uptime: string): Promise<ScheduleSource> {
    const key = `${app.metadata.namespace || ''}/${app.metadata.name}|${uptime}`;
    const hit = sourceCache[key];
    if (hit && Date.now() - hit.at < SOURCE_TTL_MS) return hit.source;
    // No permission, or Argo CD failing: say nothing rather than guess.
    const target = await getTargetManifest(app, {version: 'v1', kind: 'Namespace', name: ns}).catch(() => undefined);
    const source = scheduleSourceOf(target, uptime);
    sourceCache[key] = {source, at: Date.now()};
    return source;
}

// Original counts from operator resources, read only for the operators whose
// workloads are all at zero (paused, pausing, or not yet put back), because
// that is when the workloads themselves can't say what they should run.
async function ownerOriginals(app: Application, manifests: KubeObject[], nodes: ResourceNode[]): Promise<Record<string, number | null>> {
    const desired: Record<string, number> = {};
    manifests.forEach(m => {
        const w = workloadOf(m);
        const k = ownerKey(w);
        if (k) desired[k] = (desired[k] || 0) + w.desired;
    });
    const keys = Object.keys(desired).filter(k => desired[k] === 0);
    const out: Record<string, number | null> = {};
    await Promise.all(
        keys.map(k => {
            const node = nodes.find(n => `${n.kind}/${n.name}` === k);
            if (!node) return Promise.resolve();
            return getResource(app, node)
                .then(m => {
                    out[k] = originalOf(m);
                })
                .catch(() => undefined);
        })
    );
    return out;
}

const notTracked = (err: ArgoError | null | undefined) => err && (err.status === 404 || /not found as part of application/i.test(err.message || ''));

export async function getStatus(app: Application): Promise<PauseStatus> {
    const ns = destNamespace(app);
    const name = app && app.metadata ? app.metadata.name : '';
    if (!ns) throw new Error("This Application doesn't name a namespace, so there is nothing to pause.");
    let nsObj: KubeObject;
    try {
        nsObj = await getResource(app, {version: 'v1', kind: 'Namespace', name: ns});
    } catch (err) {
        if (notTracked(err as ArgoError)) return deriveStatus({application: name, namespace: ns, tracked: false});
        throw err;
    }
    const annotations = (nsObj.metadata && nsObj.metadata.annotations) || {};
    if (!pauseEnabled(annotations)) {
        return deriveStatus({application: name, namespace: ns, annotations});
    }
    // Without the tree there are no services to show, and an empty list would
    // read as a namespace with nothing running. Fail the refresh instead, so the
    // panel keeps its last good answer and says it is out of date.
    let tree;
    try {
        tree = await getTree(app);
    } catch (err) {
        throw new Error(`Couldn't read the services in namespace ${ns} from Argo CD: ${(err as Error).message}`, {cause: err});
    }
    const inNs = ((tree && tree.nodes) || []).filter(n => n.namespace === ns);
    const refs = inNs.filter(n => WORKLOAD_KINDS[`${n.group || ''}/${n.kind}`]);
    const reads = await Promise.all(refs.map(r => getResource(app, r).catch(() => null)));
    const manifests = reads.filter((m): m is KubeObject => !!m);
    const missed = reads.length - manifests.length;
    const now = Date.now();
    const fd = annotations[ANN.forceDowntime] || '';
    const fu = annotations[ANN.forceUptime] || '';
    const [originals, events, source] = await Promise.all([
        ownerOriginals(app, manifests, inNs),
        parseForce(fd, now).active ? actionEvents(app, ns, 'pause', fd, now) : parseForce(fu, now).active ? actionEvents(app, ns, 'resume', fu, now) : Promise.resolve([]),
        scheduleSource(app, ns, annotations[ANN.uptime] || '')
    ]);
    const st = deriveStatus({
        application: name,
        namespace: ns,
        annotations,
        workloads: manifests,
        pods: inNs.filter(n => n.kind === 'Pod' && !n.group),
        nodes: inNs,
        ownerOriginals: originals,
        events,
        scheduleSource: source,
        missedServices: missed,
        now
    });
    return st;
}

// A window for a preset. End of day goes as an explicit end in the schedule's
// zone, because the Lua sandbox has no timezone data to work it out.
function presetParams(status: Partial<PauseStatus> | null | undefined, code: string): ActionParams {
    return code === 'eod' ? {until: Math.floor(endOfDay(Date.now(), (status && status.timezone) || viewerZone()) / 1000)} : {duration: code || '1h'};
}

// Runs an action and reads the result back. If only the read fails, the error says
// the action was saved, so nobody thinks it failed and does it again.
async function actAndRead(app: Application, action: string, params?: ActionParams): Promise<PauseStatus> {
    await runAction(app, action, params);
    try {
        return await getStatus(app);
    } catch (err) {
        throw Object.assign(new Error((err as Error).message, {cause: err}), {saved: true});
    }
}

export function doResume(app: Application, status: Partial<PauseStatus> | null | undefined, code: string): Promise<PauseStatus> {
    return actAndRead(app, 'resume', presetParams(status, code));
}

// Pause until the schedule next resumes the namespace ("wake"), for a preset, or
// until someone resumes it ("open"). With no resume ahead, "wake" falls back to
// the preset given, else 1h: pause writes an unbounded window only when "open"
// was chosen.
export function doPause(app: Application, status: Partial<PauseStatus> | null | undefined, code: string, fallback?: string): Promise<PauseStatus> {
    let params: ActionParams;
    if (code === 'open') {
        params = {duration: 'open'};
    } else if (code === 'wake') {
        const plan = pausePlan(status || {}, Date.now());
        params = plan.kind === 'until' ? {until: plan.until} : presetParams(status, fallback || '1h');
    } else {
        params = presetParams(status, code);
    }
    return actAndRead(app, 'pause', params);
}

export const doClear = (app: Application): Promise<PauseStatus> => actAndRead(app, 'clear');

// Synchronous, and only the Application to go on. Pause needs the Namespace
// declared in the Application (it is the resource the actions run on), so offer
// the view only when it is in status.resources. Whether pause is enabled on it
// is a live read; AppView handles that.
export function shouldDisplay(app: Application | null | undefined): boolean {
    const ns = destNamespace(app);
    const rs = (app && app.status && app.status.resources) || [];
    return !!ns && rs.some(r => r.kind === 'Namespace' && !r.group && r.name === ns);
}
