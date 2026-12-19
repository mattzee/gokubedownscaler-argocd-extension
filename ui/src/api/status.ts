import {pauseEnabled} from '../core/annotations';
import {parkPlan} from '../core/plan';
import {deriveStatus, type ParkingStatus} from '../core/status';
import {endOfDay, viewerZone} from '../core/time';
import type {Application, KubeObject} from '../types/argo';
import {destNamespace, getResource, getTree, runAction, type ActionParams, type ArgoError} from './client';

const WORKLOAD_KINDS: Record<string, boolean> = {'apps/Deployment': true, 'apps/StatefulSet': true, 'postgresql.cnpg.io/Cluster': true};
const notTracked = (err: ArgoError | null | undefined) => err && (err.status === 404 || /not found as part of application/i.test(err.message || ''));

export async function getStatus(app: Application): Promise<ParkingStatus> {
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
    const tree = await getTree(app).catch(() => ({nodes: []}));
    const inNs = ((tree && tree.nodes) || []).filter(n => n.namespace === ns);
    const refs = inNs.filter(n => WORKLOAD_KINDS[`${n.group || ''}/${n.kind}`]);
    const manifests = await Promise.all(refs.map(r => getResource(app, r).catch(() => null)));
    return deriveStatus({
        application: name,
        namespace: ns,
        annotations,
        workloads: manifests.filter((m): m is KubeObject => !!m),
        pods: inNs.filter(n => n.kind === 'Pod' && !n.group),
        now: Date.now()
    });
}

// A window for a preset. End of day goes as an explicit end in the schedule's
// zone, because the Lua sandbox has no timezone data to work it out.
function presetParams(status: Partial<ParkingStatus> | null | undefined, code: string): ActionParams {
    return code === 'eod' ? {until: Math.floor(endOfDay(Date.now(), (status && status.timezone) || viewerZone()) / 1000)} : {duration: code || '1h'};
}

export function doStart(app: Application, status: Partial<ParkingStatus> | null | undefined, code: string): Promise<ParkingStatus> {
    return runAction(app, 'resume', presetParams(status, code)).then(() => getStatus(app));
}

// Pause until the schedule next resumes the namespace ("wake"), for a preset, or
// until someone resumes it ("open"). With no resume ahead, "wake" falls back to
// the preset given, else 1h: pause writes an unbounded window only when "open"
// was chosen.
export function doPark(app: Application, status: Partial<ParkingStatus> | null | undefined, code: string, fallback?: string): Promise<ParkingStatus> {
    let params: ActionParams;
    if (code === 'open') {
        params = {duration: 'open'};
    } else if (code === 'wake') {
        const plan = parkPlan(status || {}, Date.now());
        params = plan.kind === 'until' ? {until: plan.until} : presetParams(status, fallback || '1h');
    } else {
        params = presetParams(status, code);
    }
    return runAction(app, 'pause', params).then(() => getStatus(app));
}

export const doClear = (app: Application): Promise<ParkingStatus> => runAction(app, 'clear').then(() => getStatus(app));

// Synchronous, and only the Application to go on. Pause needs the Namespace
// declared in the Application (it is the resource the actions run on), so offer
// the view only when it is in status.resources. Whether pause is enabled on it
// is a live read; AppView handles that.
export function shouldDisplay(app: Application | null | undefined): boolean {
    const ns = destNamespace(app);
    const rs = (app && app.status && app.status.resources) || [];
    return !!ns && rs.some(r => r.kind === 'Namespace' && !r.group && r.name === ns);
}
