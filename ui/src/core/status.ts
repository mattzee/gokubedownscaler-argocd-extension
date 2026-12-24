import type {KubeEvent, KubeObject, ResourceNode} from '../types/argo';
import {ANN, pauseEnabled, type Annotations} from './annotations';
import {parseForce} from './force';
import {isUp, lastScheduledChange, nextScheduledDown, nextUptimeStart, parseUptime, type UptimeWindow} from './schedule';
import {headingOf, serviceRows, waitingByWorkload, type ServiceRow} from './services';
import {iso, MIN} from './time';
import {byKindName, podCounts, workloadOf, type Workload} from './workloads';

// State is intent, read from the namespace's annotations.
export type PauseState = 'disabled' | 'scheduled-up' | 'on-demand-up' | 'paused' | 'pinned' | 'misconfigured';

// Transition is whether the cluster has caught up with the state.
export type Transition = 'resuming' | 'resuming-capacity' | 'pausing' | '';

// Where the schedule comes from: 'git' when the running hours on the namespace
// match its manifest in Git, 'cluster' when they were set on the cluster and Git
// says something else (or nothing), '' when Argo CD couldn't tell us.
export type ScheduleSource = 'git' | 'cluster' | '';

// Compares the running hours on the live namespace with the ones in its Git
// manifest. undefined means the manifest couldn't be read; null means Git has
// no manifest for it.
export function scheduleSourceOf(target: KubeObject | null | undefined, liveUptime: string): ScheduleSource {
    if (target === undefined) return '';
    const inGit = (target && target.metadata && target.metadata.annotations && target.metadata.annotations[ANN.uptime]) || '';
    return inGit === liveUptime ? 'git' : 'cluster';
}

export interface PauseStatus {
    application: string;
    namespace: string;
    tracked: boolean;
    enabled: boolean;
    uptime: string;
    timezone: string;
    scheduleSource: ScheduleSource;
    forceUptime: string;
    forceDowntime: string;
    scheduledUp: boolean;
    state: PauseState | '';
    onDemand: boolean;
    comesDownAt: string;
    nextWake: string;
    // Paused by force-downtime "true": until someone resumes it or sends it back to the schedule.
    openEnded: boolean;
    runningPods: number;
    pendingPods: number;
    unschedulablePods: number;
    workloads: Workload[];
    // The flyout's services list, one row per service.
    services: ServiceRow[];
    // When each workload's oldest pod started waiting for the cluster to place it
    // (epoch ms), by "Kind/name".
    waiting: Record<string, number>;
    // When this status was read (epoch ms), so renders stay pure and agree on "now".
    at: number;
    transition: Transition;
    // When the current state began (RFC3339), or '' when nothing records it:
    // the start of the pause or keep-running window, or the schedule's last change.
    since: string;
    // The state comes from the schedule alone, with no pause or keep-running set.
    bySchedule: boolean;
    // Who paused it, from Argo CD's action event, or '' when Argo CD no longer
    // has the event (or never had one, as when it was paused with kubectl).
    pausedBy: string;
    // The same for someone who resumed it on demand.
    resumedBy: string;
    // Someone paused or resumed it by hand, and that still holds: '' when it
    // follows its schedule.
    exception: 'paused' | 'resumed' | '';
    // When the schedule itself next pauses or resumes it, whatever anyone has
    // done by hand (RFC3339). '' when it never does.
    scheduleChange: string;
    // Services in the tree that Argo CD wouldn't show, so the list leaves them out.
    missedServices: number;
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
    // Every tree node in the namespace, to find the pods each service is waiting on.
    nodes?: ResourceNode[];
    // Original counts read from operator resources, keyed "Kind/name".
    ownerOriginals?: Record<string, number | null>;
    // The Application's events, to find who paused or resumed it.
    events?: KubeEvent[];
    scheduleSource?: ScheduleSource;
}

// Argo CD writes "<user> ran action pause on resource /Namespace/<ns>" when
// someone runs an action (server/application/application.go).
const ACTION_EVENT = /^(.+) ran action (pause|resume) on resource \/Namespace\/(.+)$/;
const MATCH_WINDOW = 2 * MIN;

const eventTime = (e: KubeEvent): number => Date.parse(e.eventTime || e.lastTimestamp || e.firstTimestamp || (e.metadata && e.metadata.creationTimestamp) || '');

// The person behind the current pause or resume. With a window, the event must be within
// two minutes of its start, because the action writes the window as it runs.
// An open-ended pause takes the latest pause event.
export function actionUser(events: KubeEvent[] | null | undefined, action: 'pause' | 'resume', namespace: string, windowStart: number | null): string {
    let best: {user: string; at: number} | null = null;
    (events || []).forEach(e => {
        if (e.reason !== 'ResourceActionRan') return;
        const m = ACTION_EVENT.exec((e.message || '').trim());
        if (!m || m[2] !== action || m[3] !== namespace || m[1] === 'Unknown user') return;
        const at = eventTime(e);
        if (isNaN(at)) return;
        if (windowStart != null) {
            if (Math.abs(at - windowStart) > MATCH_WINDOW) return;
            if (!best || Math.abs(at - windowStart) < Math.abs(best.at - windowStart)) best = {user: m[1], at};
        } else if (!best || at > best.at) best = {user: m[1], at};
    });
    return best ? (best as {user: string}).user : '';
}

type TransitionWorkload = Pick<Workload, 'desired' | 'ready'> & {paused?: boolean};

// The in-between states the annotations alone cannot show: told to be up while
// workloads are still coming up, or paused while pods still run.
export function deriveTransition(state: string, workloads: TransitionWorkload[] | null | undefined, runningPods: number, unschedulablePods: number): Transition {
    if (state === 'scheduled-up' || state === 'on-demand-up') {
        if ((workloads || []).some(w => w.paused || w.ready < w.desired)) {
            return unschedulablePods > 0 ? 'resuming-capacity' : 'resuming';
        }
    } else if (state === 'paused' && runningPods > 0) {
        return 'pausing';
    }
    return '';
}

// The whole status in one object for the renderers.
export function deriveStatus(inp: StatusInput): PauseStatus {
    const ann = inp.annotations || {};
    const now = inp.now == null ? Date.now() : inp.now;
    const st: PauseStatus = {
        application: inp.application || '',
        namespace: inp.namespace || '',
        tracked: inp.tracked !== false,
        enabled: inp.tracked !== false && pauseEnabled(ann),
        uptime: ann[ANN.uptime] || '',
        timezone: '',
        scheduleSource: inp.scheduleSource || '',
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
        services: [],
        waiting: {},
        at: now,
        transition: '',
        since: '',
        bySchedule: false,
        pausedBy: '',
        resumedBy: '',
        exception: '',
        scheduleChange: '',
        missedServices: 0,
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
    const change = st.scheduledUp ? nextScheduledDown(ws, now) : nextUptimeStart(ws, now);
    if (change != null) st.scheduleChange = iso(change);

    const fu = parseForce(st.forceUptime, now);
    const fd = parseForce(st.forceDowntime, now);
    const when = (ms: number) =>
        new Intl.DateTimeFormat(undefined, {
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZoneName: 'short'
        }).format(new Date(ms));
    if (fu.active && fd.active) {
        st.state = 'misconfigured';
        st.warnings.push('It has been told to stay running and to stay paused at the same time, so nothing changes until one setting is removed.');
    } else if (fd.active) {
        if (fd.absolute) {
            st.state = 'paused';
            st.nextWake = iso(fd.to);
        } else if (fd.pinned && !fd.relative) {
            // "true" or "always": an open-ended pause.
            st.state = 'paused';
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
        st.state = 'paused';
    }
    if (st.state === 'paused' && !st.nextWake && !st.openEnded) {
        const next = nextUptimeStart(ws, now + MIN);
        if (next != null) st.nextWake = iso(next);
    }

    st.workloads = (inp.workloads || []).map(workloadOf).sort(byKindName);
    Object.assign(st, podCounts(inp.pods));
    st.transition = deriveTransition(st.state, st.workloads, st.runningPods, st.unschedulablePods);

    // When this state began, and whether the schedule alone set it.
    if (st.state === 'paused' || st.state === 'scheduled-up' || st.state === 'on-demand-up') {
        const f = st.state === 'paused' ? fd : fu;
        // With no running hours there is no schedule to have done it.
        st.bySchedule = !f.active && ws.length > 0;
        if (f.active && f.absolute) st.since = iso(f.from);
        else if (!f.active) {
            const at = lastScheduledChange(ws, now);
            if (at != null) st.since = iso(at);
        }
    }
    if (st.state === 'paused' && fd.active) {
        st.exception = 'paused';
        st.pausedBy = actionUser(inp.events, 'pause', st.namespace, fd.absolute ? fd.from : null);
    } else if (st.state === 'on-demand-up' && fu.absolute) {
        st.exception = 'resumed';
        st.resumedBy = actionUser(inp.events, 'resume', st.namespace, fu.from);
    }

    const heading = headingOf(st.state);
    if (heading === 'up') st.waiting = waitingByWorkload(inp.nodes || inp.pods);
    st.services = serviceRows(st.workloads, heading, st.waiting, inp.ownerOriginals);
    return st;
}
