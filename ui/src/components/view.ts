import {parkPlan} from '../core/plan';
import {PARK_DURATIONS, UNTIL_WAKE} from './durations';
import type {ParkingStatus} from '../core/status';
import {schedDay, schedTime} from './format';

export type Phase = 'scheduled' | 'ondemand' | 'parked' | 'misconfigured' | 'pinned' | 'parking' | 'starting' | 'starting-capacity' | 'unknown';
export type Primary = 'start' | 'park' | 'clear' | 'none';

// Everything a renderer needs for one phase: colour, glyph, copy, and which
// controls to offer.
export interface PhaseView {
    phase: Phase;
    color: string;
    icon: string;
    label: string;
    sub: string;
    detail: string;
    nextTransition: string;
    showStart: boolean;
    showMisconfig: boolean;
    showParkLink: boolean;
    startTitle: string;
    startNote: string;
    actionLabel: string;
    actionBg: string;
    actionColor: string;
    primary: Primary;
    // How park can end: until the schedule wakes it (when it will), a preset,
    // or indefinitely. Empty where the phase offers no park choice.
    parkOptions: string[];
    parkDefault: string;
    parkNote: string;
    // The until-resume choice shown as the time it ends, e.g. "Until Fri, 08:00 NZDT".
    untilLabel: string;
    // A park or on-demand window is set: offer to clear it and follow the schedule.
    showScheduleLink: boolean;
}

// view() also accepts a partial status, and a state or transition it does not
// know.
export type ViewInput = Partial<Omit<ParkingStatus, 'state' | 'transition'>> & {state?: string; transition?: string};

// An unrecognised, missing or empty state must not show as "parked": that is
// a factual claim (workloads at zero) the UI cannot stand behind.
export function phaseOf(state: string | undefined): Phase {
    switch (state) {
        case 'scheduled-up':
            return 'scheduled';
        case 'on-demand-up':
            return 'ondemand';
        case 'parked':
            return 'parked';
        case 'misconfigured':
            return 'misconfigured';
        case 'pinned':
            return 'pinned';
        default:
            return 'unknown';
    }
}

// The phase for a status, and its colour, glyph and copy, filled in from the
// status fields. The in-between phases (parking, starting, starting-capacity)
// come from status.transition.
export function view(status: ViewInput, now: number = Date.now()): PhaseView {
    let phase = phaseOf(status.state);
    // The annotations say what the namespace should be doing; status.transition
    // says whether the cluster has caught up. Argo tree health cannot answer
    // that: a workload scaled to zero still reports Healthy.
    const t = status.transition;
    if (t === 'parking' || t === 'starting' || t === 'starting-capacity') {
        phase = t;
    } else if (t === undefined && phase === 'parked' && typeof status.runningPods === 'number' && status.runningPods > 0) {
        // No transition recorded: infer parking from the pod count.
        phase = 'parking';
    }
    const tz = status.timezone || '';
    const comesDown = status.comesDownAt ? schedTime(status.comesDownAt, tz) : '';
    const wake = status.nextWake ? schedDay(status.nextWake, tz) : '';
    const warn0 = (status.warnings && status.warnings[0]) || '';

    const base: PhaseView = {
        phase,
        color: '#766F94',
        icon: 'fa-pause-circle',
        label: 'Paused',
        sub: '',
        detail: '',
        nextTransition: '',
        showStart: false,
        showMisconfig: false,
        showParkLink: false,
        startTitle: '',
        startNote: '',
        actionLabel: '',
        actionBg: '#00A2B3',
        actionColor: '#F8FBFB',
        primary: 'start',
        parkOptions: [],
        parkDefault: '',
        parkNote: '',
        untilLabel: '',
        showScheduleLink: false
    };
    const plan = parkPlan(status, now);
    const wakeAhead = plan.kind === 'until';
    base.untilLabel = plan.kind === 'until' ? `Until ${schedDay(new Date(plan.until * 1000).toISOString(), tz)}` : '';
    const parkOptions = wakeAhead ? [UNTIL_WAKE, ...PARK_DURATIONS] : PARK_DURATIONS;
    const parkDefault = wakeAhead ? UNTIL_WAKE : '2h';

    if (phase === 'scheduled') {
        return Object.assign(base, {
            color: '#18BE94',
            icon: 'fa-calendar-check',
            label: 'Running',
            sub: comesDown ? `On schedule · pauses at ${comesDown}` : 'On schedule, up around the clock',
            detail: comesDown
                ? `Running on its recurring schedule. It pauses itself at ${comesDown} when the window closes.`
                : 'Running on its schedule, which keeps it up around the clock.',
            nextTransition: comesDown ? `${comesDown}, pauses` : 'None: up around the clock',
            actionLabel: 'PAUSE',
            actionBg: '#6D7F8B',
            primary: 'park',
            parkOptions,
            parkDefault,
            parkNote: wakeAhead
                ? 'Pause until the schedule next resumes it, for a set time, or indefinitely.'
                : comesDown
                  ? 'The schedule resumes it in under 2 minutes, so choose how long to pause it for.'
                  : 'Its schedule never pauses it, so choose how long to pause it for.'
        });
    }
    if (phase === 'ondemand') {
        return Object.assign(base, {
            color: '#18BE94',
            icon: 'fa-clock',
            label: 'Running on demand',
            sub: comesDown ? `Up until ${comesDown}.` : 'Up on demand.',
            detail: comesDown ? `Resumed on demand. Up until ${comesDown}, then it pauses itself because the schedule has it off at this hour.` : 'Resumed on demand.',
            nextTransition: comesDown ? `${comesDown}, pauses` : '—',
            showStart: true,
            startTitle: 'EXTEND TO',
            startNote: 'Extending recomputes the end time from now, not from the current end.',
            showParkLink: true,
            showScheduleLink: true,
            actionLabel: 'EXTEND',
            actionBg: '#00A2B3',
            primary: 'start',
            // "Pause it instead": until the schedule resumes it, or for the chosen preset.
            parkDefault: wakeAhead ? UNTIL_WAKE : ''
        });
    }
    if (phase === 'misconfigured' || phase === 'pinned') {
        return Object.assign(base, {
            color: '#E96D76',
            icon: phase === 'pinned' ? 'fa-thumbtack' : 'fa-triangle-exclamation',
            label: phase === 'pinned' ? 'Pinned' : 'Misconfigured',
            sub: phase === 'pinned' ? warn0 || 'Pinned by an operator.' : 'Both force keys set. Nothing will scale.',
            detail:
                phase === 'pinned' ? warn0 || 'A non-absolute force value is pinning this namespace.' : 'This namespace carries both a force-uptime and a force-downtime window.',
            nextTransition: 'None. Scaling is suspended',
            showMisconfig: phase === 'misconfigured',
            // Pinned has one non-absolute force value, not two.
            actionLabel: phase === 'pinned' ? 'CLEAR FORCE VALUE' : 'CLEAR BOTH WINDOWS',
            actionBg: '#c04b4f',
            primary: 'clear'
        });
    }
    if (phase === 'starting' || phase === 'starting-capacity') {
        // Told to be up, not all there yet. Waiting for a node takes minutes
        // rather than seconds, so it gets its own glyph and caption.
        const ws = status.workloads || [];
        const done = ws.filter(w => !w.parked && w.ready >= w.desired).length;
        const waiting = status.unschedulablePods || 0;
        const capacity = phase === 'starting-capacity';
        return Object.assign(base, {
            color: '#0DADEA',
            icon: capacity ? 'fa-hourglass-half' : 'fa-circle-notch parking-spin',
            label: 'Resuming',
            sub: capacity
                ? `${waiting} pod${waiting === 1 ? '' : 's'} waiting for a node.`
                : ws.length
                  ? `${done} of ${ws.length} workloads ready.`
                  : 'Scaling the workloads back up.',
            detail: capacity
                ? 'Some pods cannot be scheduled until the cluster adds a node. That usually takes a few minutes, longer than an ordinary resume. This becomes Running once every workload is ready.'
                : 'The downscaler is scaling the workloads back up and their pods are starting. This becomes Running once every workload is ready.',
            nextTransition: comesDown ? `${comesDown}, pauses` : '—',
            showStart: false,
            actionLabel: '',
            primary: 'none'
        });
    }
    if (phase === 'parking') {
        // The pause is written but the cluster has not caught up. First the
        // downscaler has to scan and scale the workloads to zero; then their pods
        // terminate. The tree, not the annotation, says which.
        const waiting = (status.workloads || []).filter(w => w.desired > 0).length;
        const pods = status.runningPods || 0;
        return Object.assign(base, {
            color: '#0DADEA',
            icon: 'fa-circle-notch parking-spin',
            label: 'Pausing',
            sub: waiting
                ? `Waiting for the downscaler to scale ${waiting} workload${waiting === 1 ? '' : 's'} to zero.`
                : `Scaling to zero — ${pods} pod${pods === 1 ? '' : 's'} still terminating.`,
            detail: waiting
                ? 'The pause window is written. The downscaler scales the workloads to zero on its next scan, then their pods terminate. This becomes Paused once the last pod is gone.'
                : 'The pause window is written and the downscaler has scaled the workloads to zero; their pods are still terminating. This becomes Paused once the last pod is gone.',
            nextTransition: wake ? `${wake}, resumes` : '—',
            showStart: false,
            actionLabel: '',
            primary: 'none'
        });
    }
    if (phase === 'unknown') {
        return Object.assign(base, {
            color: '#8FA4B1',
            icon: 'fa-question-circle',
            label: 'Unknown',
            sub: status.state ? `Unrecognised state "${status.state}".` : 'No state reported.',
            detail: "This panel does not recognise the namespace's pause state, so it cannot say whether the namespace is running or paused.",
            nextTransition: '—',
            showStart: false,
            actionLabel: '',
            primary: 'none'
        });
    }
    // paused
    return Object.assign(base, {
        color: '#766F94',
        icon: 'fa-pause-circle',
        label: 'Paused',
        sub: status.openEnded ? 'Paused indefinitely.' : wake ? `Resumes ${wake}.` : 'Paused. Resume on demand only.',
        detail: status.openEnded
            ? 'Paused. Workloads are at zero replicas. It stays paused until someone resumes it or sends it back to the schedule.'
            : wake
              ? `Paused. Workloads are at zero replicas. It resumes on its own at ${wake}.`
              : 'Paused. Workloads are at zero replicas. It has no scheduled resume; resume it on demand.',
        nextTransition: status.openEnded ? 'None: paused indefinitely' : wake ? `${wake}, resumes` : '—',
        showStart: true,
        startTitle: 'RESUME IT NOW FOR',
        startNote: 'Ready in about three minutes from cold. It pauses itself again when the window ends.',
        // Paused by a pause window rather than by the schedule.
        showScheduleLink: !!status.forceDowntime,
        actionLabel: 'RESUME',
        actionBg: '#00A2B3',
        primary: 'start'
    });
}
