import type {KubeEvent, KubeObject, ResourceNode} from '../types/argo';
import {ANN, pauseEnabled, type Annotations} from './annotations';
import {parseForce, plannedOf, type Planned} from './force';
import {isUp, lastScheduledChange, nextScheduledDown, neverUp, nextUptimeStart, parseUptime, type UptimeWindow} from './schedule';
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

// What this panel knows about the running hours: it can read them, there are none
// (only on demand), the namespace doesn't set any, or they are in a form this panel
// can't read. In the last two the downscaler may still be following a schedule.
export type Hours = 'read' | 'never' | 'unset' | 'unreadable';

export interface PauseStatus {
    application: string;
    namespace: string;
    tracked: boolean;
    enabled: boolean;
    uptime: string;
    hours: Hours;
    timezone: string;
    scheduleSource: ScheduleSource;
    forceUptime: string;
    forceDowntime: string;
    scheduledUp: boolean;
    state: PauseState | '';
    onDemand: boolean;
    comesDownAt: string;
    nextWake: string;
    // When a timed pause ends, whether or not it starts again then.
    pauseEnds: string;
    // When a resume ends, whether or not it pauses then.
    resumeEnds: string;
    // Paused with no end, until someone resumes it or sends it back to the schedule:
    // force-downtime "true", or any pause on a namespace that only runs on demand.
    openEnded: boolean;
    runningPods: number;
    // Pods that aren't part of a service, such as a DaemonSet's, and keep running.
    otherPods: number;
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
    // A pause or resume set to begin later. Until then it follows its schedule.
    planned: Planned | null;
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
    // Services in the tree that Argo CD wouldn't show.
    missedServices?: number;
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

// When it next starts or stops, counting a pause or resume planned for later.
function nextFlip(ws: UptimeWindow[], plan: Planned, now: number): number | null {
    const upAt = (t: number) => (t >= plan.from && t < plan.to ? plan.action === 'resume' : isUp(ws, t));
    const up = upAt(now);
    // The schedule may not change until after the plan, so look from each edge of it.
    for (let t = now, i = 0; i < 20; i++) {
        const change = isUp(ws, t) ? nextScheduledDown(ws, t) : nextUptimeStart(ws, t);
        const next = [change, plan.from, plan.to].filter((x): x is number => x != null && x > t);
        if (!next.length) return null;
        t = Math.min(...next);
        if (upAt(t) !== up) return t;
    }
    return null;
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
        hours: 'unset',
        timezone: '',
        scheduleSource: ann[ANN.uptime] ? inp.scheduleSource || '' : '',
        forceUptime: ann[ANN.forceUptime] || '',
        forceDowntime: ann[ANN.forceDowntime] || '',
        scheduledUp: false,
        state: '',
        onDemand: false,
        comesDownAt: '',
        nextWake: '',
        pauseEnds: '',
        resumeEnds: '',
        openEnded: false,
        runningPods: 0,
        otherPods: 0,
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
        planned: null,
        scheduleChange: '',
        missedServices: inp.missedServices || 0,
        warnings: []
    };
    if (!st.enabled) {
        st.state = 'disabled';
        return st;
    }

    let ws: UptimeWindow[] = [];
    const other = [ANN.downtime, ANN.upscalePeriod, ANN.downscalePeriod].filter(k => ann[k]);
    if (other.length) {
        st.hours = 'unreadable';
        st.uptime = other.map(k => `${k}: ${ann[k]}`).join('; ');
    } else {
        try {
            ws = parseUptime(st.uptime);
            if (ws.length) st.hours = neverUp(ws) ? 'never' : 'read';
        } catch {
            st.hours = 'unreadable';
        }
    }
    const known = st.hours === 'read' || st.hours === 'never';
    const zoned = ws.find(w => !w.fixed);
    if (zoned) st.timezone = zoned.tz;
    st.scheduledUp = isUp(ws, now);
    const change = st.scheduledUp ? nextScheduledDown(ws, now) : nextUptimeStart(ws, now);
    if (change != null) st.scheduleChange = iso(change);

    st.workloads = (inp.workloads || []).map(workloadOf).sort(byKindName);
    Object.assign(st, podCounts(inp.pods));

    const fu = parseForce(st.forceUptime, now);
    const fd = parseForce(st.forceDowntime, now);
    if (fu.active && fd.active) {
        st.state = 'misconfigured';
        st.warnings.push('It has been told to stay running and to stay paused at the same time, so nothing changes until one setting is removed.');
    } else if (fd.active) {
        if (fd.absolute) {
            st.state = 'paused';
            // On a namespace that only runs on demand, nothing starts it when this ends.
            if (st.hours === 'never') st.openEnded = true;
            else st.pauseEnds = iso(fd.to);
            // Its schedule takes over then, and may keep it paused for longer.
            const up = nextUptimeStart(ws, fd.to);
            if (up != null) st.nextWake = iso(up);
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
            st.resumeEnds = iso(fu.to);
            // Its schedule takes over then, and may keep it running for longer.
            const down = nextScheduledDown(ws, fu.to);
            // It looks a whole minute at a time, so it can land just before the end.
            if (down != null) st.comesDownAt = iso(Math.max(down, fu.to));
        } else {
            st.state = 'pinned';
            st.warnings.push(`A setting keeps it running until someone clears it (force-uptime is "${fu.raw}").`);
        }
    } else if (fu.other || fd.other) {
        const k = fu.other ? 'force-uptime' : 'force-downtime';
        st.state = 'pinned';
        st.warnings.push(`A setting this panel can't read (${k} is "${(fu.other ? fu : fd).raw}") overrides its schedule until someone clears it.`);
    } else if (!known) {
        // We don't know what the downscaler will do, so go by what is running. If
        // Argo CD wouldn't show any of its services, we can't tell that either.
        const up = st.workloads.length ? st.workloads.some(w => w.desired > 0) : st.runningPods > 0;
        st.state = up ? 'scheduled-up' : !st.workloads.length && st.missedServices ? '' : 'paused';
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

    // Nothing holds it now, but a pause or resume may be planned for later.
    if (!fu.active && !fd.active) {
        const plans = [plannedOf('resume', fu, now), plannedOf('pause', fd, now)].filter((x): x is Planned => !!x);
        st.planned = plans.sort((a, b) => a.from - b.from)[0] || null;
        const flip = st.planned && known ? nextFlip(ws, st.planned, now) : null;
        if (st.planned && known) {
            st.comesDownAt = st.state === 'scheduled-up' && flip != null ? iso(flip) : '';
            st.nextWake = st.state === 'paused' && flip != null ? iso(flip) : '';
        }
    }

    // Without readable hours, a service at zero may be meant to be, so don't wait for it.
    st.transition = deriveTransition(st.state, known || fu.active ? st.workloads : st.workloads.filter(w => !w.paused), st.runningPods, st.unschedulablePods);

    // When this state began, and whether the schedule alone set it.
    if (st.state === 'paused' || st.state === 'scheduled-up' || st.state === 'on-demand-up') {
        const f = st.state === 'paused' ? fd : fu;
        // Without running hours we can read, we can't say the schedule did it.
        st.bySchedule = !f.active && st.hours === 'read';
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
