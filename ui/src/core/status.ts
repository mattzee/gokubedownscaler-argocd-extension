import type {KubeObject, ResourceNode} from '../types/argo';
import {ANN, pauseEnabled, type Annotations} from './annotations';
import {parseForce} from './force';
import {isUp, nextScheduledDown, nextUptimeStart, parseUptime, type UptimeWindow} from './schedule';
import {iso, MIN} from './time';
import {byKindName, podCounts, workloadOf, type Workload} from './workloads';

// State is intent, read from the namespace's annotations.
export type ParkingState = 'disabled' | 'scheduled-up' | 'on-demand-up' | 'parked' | 'pinned' | 'misconfigured';

// Transition is whether the cluster has caught up with the state.
export type Transition = 'starting' | 'starting-capacity' | 'parking' | '';

export interface ParkingStatus {
    application: string;
    namespace: string;
    tracked: boolean;
    enabled: boolean;
    uptime: string;
    timezone: string;
    forceUptime: string;
    forceDowntime: string;
    scheduledUp: boolean;
    state: ParkingState | '';
    onDemand: boolean;
    comesDownAt: string;
    nextWake: string;
    // Parked by force-downtime "true": until someone starts it or sends it back to the schedule.
    openEnded: boolean;
    runningPods: number;
    pendingPods: number;
    unschedulablePods: number;
    workloads: Workload[];
    transition: Transition;
    warnings: string[];
}

export interface StatusInput {
    application?: string;
    namespace?: string;
    tracked?: boolean;
    annotations?: Annotations;
    now?: number | null;
    workloads?: KubeObject[];
    pods?: ResourceNode[];
}

type TransitionWorkload = Pick<Workload, 'desired' | 'ready'> & {parked?: boolean};

// The in-between states the annotations alone cannot show: told to be up while
// workloads are still coming up, or parked while pods still run.
export function deriveTransition(state: string, workloads: TransitionWorkload[] | null | undefined, runningPods: number, unschedulablePods: number): Transition {
    if (state === 'scheduled-up' || state === 'on-demand-up') {
        if ((workloads || []).some(w => w.parked || w.ready < w.desired)) {
            return unschedulablePods > 0 ? 'starting-capacity' : 'starting';
        }
    } else if (state === 'parked' && runningPods > 0) {
        return 'parking';
    }
    return '';
}

// The whole status in one object for the renderers.
export function deriveStatus(inp: StatusInput): ParkingStatus {
    const ann = inp.annotations || {};
    const now = inp.now == null ? Date.now() : inp.now;
    const st: ParkingStatus = {
        application: inp.application || '',
        namespace: inp.namespace || '',
        tracked: inp.tracked !== false,
        enabled: inp.tracked !== false && pauseEnabled(ann),
        uptime: ann[ANN.uptime] || '',
        timezone: '',
        forceUptime: ann[ANN.forceUptime] || '',
        forceDowntime: ann[ANN.forceDowntime] || '',
        scheduledUp: false,
        state: '',
        onDemand: false,
        comesDownAt: '',
        nextWake: '',
        openEnded: false,
        runningPods: 0,
        pendingPods: 0,
        unschedulablePods: 0,
        workloads: [],
        transition: '',
        warnings: []
    };
    if (!st.enabled) {
        st.state = 'disabled';
        return st;
    }

    let ws: UptimeWindow[] = [];
    try {
        ws = parseUptime(st.uptime);
    } catch (err) {
        st.warnings.push("The schedule can't be read: " + (err as Error).message);
    }
    if (ws.length) st.timezone = ws[0].tz;
    st.scheduledUp = isUp(ws, now);

    const fu = parseForce(st.forceUptime, now);
    const fd = parseForce(st.forceDowntime, now);
    const when = (ms: number) =>
        new Intl.DateTimeFormat(undefined, {
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZoneName: 'short',
            timeZone: st.timezone || undefined
        }).format(new Date(ms));
    if (fu.active && fd.active) {
        st.state = 'misconfigured';
        st.warnings.push('It has been told to stay running and to stay paused at the same time, so nothing changes until one setting is removed.');
    } else if (fd.active) {
        if (fd.absolute) {
            st.state = 'parked';
            st.nextWake = iso(fd.to);
        } else if (fd.pinned && !fd.relative) {
            // "true" or "always": an open-ended park.
            st.state = 'parked';
            st.openEnded = true;
        } else {
            st.state = 'pinned';
            st.warnings.push(`A setting keeps it paused until someone clears it (force-downtime is "${fd.raw}").`);
        }
    } else if (fu.active) {
        st.onDemand = true;
        if (fu.absolute) {
            st.state = 'on-demand-up';
            st.comesDownAt = iso(fu.to);
        } else {
            st.state = 'pinned';
            st.warnings.push(`A setting keeps it running until someone clears it (force-uptime is "${fu.raw}").`);
        }
    } else if (fu.other || fd.other) {
        const k = fu.other ? 'force-uptime' : 'force-downtime';
        st.state = 'pinned';
        st.warnings.push(`A setting this panel can't read (${k} is "${(fu.other ? fu : fd).raw}") overrides its schedule until someone clears it.`);
    } else if (fu.pending || fd.pending) {
        const f = fu.pending ? fu : fd,
            k = fu.pending ? 'force-uptime' : 'force-downtime';
        st.state = 'pinned';
        st.warnings.push(
            f.absolute
                ? `A planned change (${k}) starts ${when(f.from)}. Until then it stays as it is and its schedule is ignored.`
                : `A setting (${k} is "${f.raw}") isn't active yet. While it is there, its schedule is ignored.`
        );
    } else if (st.scheduledUp) {
        st.state = 'scheduled-up';
        const down = nextScheduledDown(ws, now);
        if (down != null) st.comesDownAt = iso(down);
    } else {
        st.state = 'parked';
    }
    if (st.state === 'parked' && !st.nextWake && !st.openEnded) {
        const next = nextUptimeStart(ws, now + MIN);
        if (next != null) st.nextWake = iso(next);
    }

    st.workloads = (inp.workloads || []).map(workloadOf).sort(byKindName);
    Object.assign(st, podCounts(inp.pods));
    st.transition = deriveTransition(st.state, st.workloads, st.runningPods, st.unschedulablePods);
    return st;
}
