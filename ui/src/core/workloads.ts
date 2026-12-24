import type {KubeObject, ObjectMeta, ResourceNode} from '../types/argo';
import {ANN, type Annotations} from './annotations';

// One scalable thing: what it should run and what is ready.
export interface Workload {
    kind: string;
    name: string;
    desired: number;
    ready: number;
    paused: boolean;
    owner: string;
    // The controlling owner from ownerReferences, such as the RedisReplication
    // that runs a StatefulSet. Empty when nothing controls it.
    ownerKind: string;
    ownerName: string;
    // What it ran before the downscaler stopped it (downscaler/original-replicas),
    // or null when nothing recorded it.
    original: number | null;
    // How many copies a sleeping PostgreSQL wakes up with.
    wakesTo?: number;
}

// A workload at zero with a recorded original is still paused. The annotation
// alone is not enough, because an operator puts its StatefulSet back itself and
// can leave a stale original-replicas behind.
const paused = (ann: Annotations, desired: number): boolean => !!ann[ANN.originalReplicas] && desired === 0;

// The recorded count from before a pause. A value that isn't a whole number
// (a percentage, or garbage) is treated as unknown rather than guessed.
export function originalOf(m: KubeObject | null | undefined): number | null {
    const v = ((m && m.metadata && m.metadata.annotations) || {})[ANN.originalReplicas];
    return v !== undefined && /^\d+$/.test(v.trim()) ? parseInt(v, 10) : null;
}

function controllerOf(m: KubeObject): {kind: string; name: string} {
    const ctl = ((m.metadata && m.metadata.ownerReferences) || []).find(o => o.controller);
    return ctl ? {kind: ctl.kind, name: ctl.name || ''} : {kind: '', name: ''};
}

function ownerOf(m: KubeObject): string {
    const md: Partial<ObjectMeta> = m.metadata || {};
    const ctl = (md.ownerReferences || []).find(o => o.controller);
    if (ctl) return ctl.kind;
    const id = (md.annotations || {})[ANN.tracking] || '';
    if (id.indexOf(':') > 0) return id.slice(0, id.indexOf(':'));
    return (md.labels || {})['app.kubernetes.io/instance'] || '';
}

export function workloadOf(m: KubeObject): Workload {
    const md: Partial<ObjectMeta> = m.metadata || {},
        ann = md.annotations || {},
        spec = m.spec || {},
        st = m.status || {};
    if (m.kind === 'Cluster') {
        // CloudNativePG
        const hibernated = ann[ANN.hibernation] === 'on';
        const desired = hibernated ? 0 : spec.instances || 0;
        const ctl = controllerOf(m);
        return {
            kind: 'Cluster',
            name: md.name as string,
            desired,
            ready: st.readyInstances || 0,
            paused: hibernated || paused(ann, desired),
            owner: ownerOf(m),
            ownerKind: ctl.kind,
            ownerName: ctl.name,
            original: originalOf(m),
            wakesTo: hibernated ? spec.instances : undefined
        };
    }
    const desired = spec.replicas == null ? 1 : spec.replicas; // unset means 1
    const ctl = controllerOf(m);
    return {
        kind: m.kind,
        name: md.name as string,
        desired,
        ready: st.readyReplicas || 0,
        paused: paused(ann, desired),
        owner: ownerOf(m),
        ownerKind: ctl.kind,
        ownerName: ctl.name,
        original: originalOf(m)
    };
}

export const byKindName = (a: Workload, b: Workload): number => (a.kind === b.kind ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : a.kind < b.kind ? -1 : 1);

export interface PodCounts {
    runningPods: number;
    // Running pods of a DaemonSet or a Job, which aren't services and don't stop with them.
    otherPods: number;
    pendingPods: number;
    unschedulablePods: number;
}

// Pods, from the resource tree. The tree has no pod phase, only Argo's "Status
// Reason" (the same word kubectl shows), and "Node" is empty until the scheduler
// places the pod.
const FINISHED = /^(Succeeded|Completed|Failed|Error|Evicted|ContainerStatusUnknown)$/;
const PENDING = /^(Pending|ContainerCreating|PodInitializing|SchedulingGated|ErrImagePull|ImagePullBackOff|CreateContainerConfigError|Init:.*)$/;

const info = (node: ResourceNode, name: string): string => {
    const i = (node.info || []).find(x => x.name === name);
    return i ? i.value || '' : '';
};

const notAService = (p: ResourceNode): boolean => (p.parentRefs || []).some(r => r.kind === 'DaemonSet' || r.kind === 'Job');

export function podCounts(pods: ResourceNode[] | null | undefined): PodCounts {
    const c: PodCounts = {runningPods: 0, otherPods: 0, pendingPods: 0, unschedulablePods: 0};
    (pods || []).forEach(p => {
        const reason = info(p, 'Status Reason');
        if (FINISHED.test(reason)) return; // a Terminating pod still counts while it drains
        if (notAService(p)) {
            c.otherPods++;
            return;
        }
        c.runningPods++;
        if (PENDING.test(reason)) {
            c.pendingPods++;
            if ((reason === 'Pending' || reason === 'SchedulingGated') && !info(p, 'Node')) c.unschedulablePods++;
        }
    });
    return c;
}
