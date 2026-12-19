import {pausePlan} from '../core/plan';
import {PAUSE_DURATIONS, UNTIL_WAKE} from './durations';
import type {PauseStatus} from '../core/status';
import {schedDay, schedTime} from './format';

export type Phase = 'scheduled' | 'ondemand' | 'paused' | 'misconfigured' | 'pinned' | 'pausing' | 'resuming' | 'resuming-capacity' | 'unknown';
export type Primary = 'resume' | 'pause' | 'clear' | 'none';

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
    showResume: boolean;
    showMisconfig: boolean;
    showPauseLink: boolean;
    resumeTitle: string;
    resumeNote: string;
    actionLabel: string;
    actionBg: string;
    actionColor: string;
    primary: Primary;
    // How pause can end: until the schedule wakes it (when it will), a preset,
    // or indefinitely. Empty where the phase offers no pause choice.
    pauseOptions: string[];
    pauseDefault: string;
    pauseNote: string;
    // The until-resume choice shown as the time it ends, e.g. "Until Fri, 08:00 NZDT".
    untilLabel: string;
    // A pause or on-demand window is set: offer to clear it and follow the schedule.
    showScheduleLink: boolean;
}

// view() also accepts a partial status, and a state or transition it does not
// know.
export type ViewInput = Partial<Omit<PauseStatus, 'state' | 'transition'>> & {state?: string; transition?: string};

// An unrecognised, missing or empty state must not show as "paused": that is
// a factual claim (workloads at zero) the UI cannot stand behind.
export function phaseOf(state: string | undefined): Phase {
    switch (state) {
        case 'scheduled-up':
            return 'scheduled';
        case 'on-demand-up':
            return 'ondemand';
        case 'paused':
            return 'paused';
        case 'misconfigured':
            return 'misconfigured';
        case 'pinned':
            return 'pinned';
        default:
            return 'unknown';
    }
}

// The phase for a status, and its colour, glyph and copy, filled in from the
// status fields. The in-between phases (pausing, resuming, resuming-capacity)
// come from status.transition.
export function view(status: ViewInput, now: number = Date.now()): PhaseView {
    let phase = phaseOf(status.state);
    // The annotations say what the namespace should be doing; status.transition
    // says whether the cluster has caught up. Argo tree health cannot answer
    // that: a workload scaled to zero still reports Healthy.
    const t = status.transition;
    if (t === 'pausing' || t === 'resuming' || t === 'resuming-capacity') {
        phase = t;
    } else if (t === undefined && phase === 'paused' && typeof status.runningPods === 'number' && status.runningPods > 0) {
        // No transition recorded: infer pausing from the pod count.
        phase = 'pausing';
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
        showResume: false,
        showMisconfig: false,
        showPauseLink: false,
        resumeTitle: '',
        resumeNote: '',
        actionLabel: '',
        actionBg: '#00A2B3',
        actionColor: '#F8FBFB',
        primary: 'resume',
        pauseOptions: [],
        pauseDefault: '',
        pauseNote: '',
        untilLabel: '',
        showScheduleLink: false
    };
    const plan = pausePlan(status, now);
    const wakeAhead = plan.kind === 'until';
    base.untilLabel = plan.kind === 'until' ? `Until ${schedDay(new Date(plan.until * 1000).toISOString(), tz)}` : '';
    const pauseOptions = wakeAhead ? [UNTIL_WAKE, ...PAUSE_DURATIONS] : PAUSE_DURATIONS;
    const pauseDefault = wakeAhead ? UNTIL_WAKE : '2h';

    if (phase === 'scheduled') {
        return Object.assign(base, {
            color: '#18BE94',
            icon: 'fa-calendar-check',
            label: 'Running',
            sub: comesDown ? `On its schedule · pauses at ${comesDown}` : 'On its schedule, always running',
            detail: comesDown
                ? `It runs during its scheduled hours and pauses itself at ${comesDown}. If nobody needs it before then, you can pause it now.`
                : 'Its schedule keeps it running all the time. If nobody needs it, you can pause it now.',
            nextTransition: comesDown ? `${comesDown}, pauses` : 'None, it always runs',
            actionLabel: 'PAUSE',
            actionBg: '#6D7F8B',
            primary: 'pause',
            pauseOptions,
            pauseDefault,
            pauseNote: wakeAhead
                ? 'Pick how long to keep it paused. The first choice pauses it until its schedule next starts it. Indefinitely keeps it paused until someone resumes it.'
                : comesDown
                  ? 'Its schedule starts it again in under 2 minutes, so pick how long to pause it for. Indefinitely keeps it paused until someone resumes it.'
                  : 'Its schedule never pauses it, so pick how long to pause it for. Indefinitely keeps it paused until someone resumes it.'
        });
    }
    if (phase === 'ondemand') {
        return Object.assign(base, {
            color: '#18BE94',
            icon: 'fa-clock',
            label: 'Running on demand',
            sub: comesDown ? `Resumed until ${comesDown}.` : 'Resumed outside its schedule.',
            detail: comesDown
                ? `Someone resumed it outside its scheduled hours. It keeps running until ${comesDown}, then pauses itself again.`
                : 'Someone resumed it outside its scheduled hours.',
            nextTransition: comesDown ? `${comesDown}, pauses` : 'None',
            showResume: true,
            resumeTitle: 'KEEP IT RUNNING FOR',
            resumeNote: 'The time counts from now, not from when it was due to pause.',
            showPauseLink: true,
            showScheduleLink: true,
            actionLabel: 'KEEP RUNNING',
            actionBg: '#00A2B3',
            primary: 'resume',
            // "Pause it instead": until the schedule resumes it, or for the chosen preset.
            pauseDefault: wakeAhead ? UNTIL_WAKE : ''
        });
    }
    if (phase === 'misconfigured' || phase === 'pinned') {
        return Object.assign(base, {
            color: '#E96D76',
            icon: phase === 'pinned' ? 'fa-thumbtack' : 'fa-triangle-exclamation',
            label: phase === 'pinned' ? 'Locked' : 'Needs attention',
            sub: phase === 'pinned' ? warn0 || 'A setting keeps it as it is, whatever its schedule says.' : 'Two settings conflict, so it will not pause or resume.',
            detail:
                phase === 'pinned'
                    ? warn0 || 'A setting keeps it as it is, whatever its schedule says.'
                    : 'It has been told to stay running and to stay paused at the same time. Clearing both settings puts it back on its schedule.',
            nextTransition: 'None until this is fixed',
            showMisconfig: phase === 'misconfigured',
            // Pinned has one non-absolute force value, not two.
            actionLabel: phase === 'pinned' ? 'CLEAR THE SETTING' : 'CLEAR BOTH SETTINGS',
            actionBg: '#c04b4f',
            primary: 'clear'
        });
    }
    if (phase === 'resuming' || phase === 'resuming-capacity') {
        // Told to be up, not all there yet. Waiting for a node takes minutes
        // rather than seconds, so it gets its own glyph and caption.
        const ws = status.workloads || [];
        const done = ws.filter(w => !w.paused && w.ready >= w.desired).length;
        const capacity = phase === 'resuming-capacity';
        return Object.assign(base, {
            color: '#0DADEA',
            icon: capacity ? 'fa-hourglass-half' : 'fa-circle-notch pause-spin',
            label: 'Resuming',
            sub: capacity ? 'Waiting for the cluster to make room for some services.' : ws.length ? `${done} of ${ws.length} services ready.` : 'Starting its services again.',
            detail: capacity
                ? 'Some services are waiting for the cluster to add another machine. That usually takes a few minutes, longer than a normal resume. It shows Running once everything is ready.'
                : 'Its services are starting again. It shows Running once everything is ready, usually within a few minutes.',
            nextTransition: comesDown ? `${comesDown}, pauses` : 'None',
            showResume: false,
            actionLabel: '',
            primary: 'none'
        });
    }
    if (phase === 'pausing') {
        // The pause is written but the cluster has not caught up. First the
        // downscaler has to scan and scale the workloads to zero; then their pods
        // terminate. The tree, not the annotation, says which.
        const waiting = (status.workloads || []).filter(w => w.desired > 0).length;
        return Object.assign(base, {
            color: '#0DADEA',
            icon: 'fa-circle-notch pause-spin',
            label: 'Pausing',
            sub: waiting ? `Stopping ${waiting} service${waiting === 1 ? '' : 's'}.` : 'Stopping. Some services are still shutting down.',
            detail: waiting
                ? 'The pause is saved. Its services stop within a minute or two, and it shows Paused once everything has stopped.'
                : 'Its services have been told to stop and are shutting down. It shows Paused once everything has stopped.',
            nextTransition: wake ? `${wake}, resumes` : 'None',
            showResume: false,
            actionLabel: '',
            primary: 'none'
        });
    }
    if (phase === 'unknown') {
        return Object.assign(base, {
            color: '#8FA4B1',
            icon: 'fa-question-circle',
            label: 'Unknown',
            sub: "This panel can't read its current state.",
            detail: "This panel can't tell whether the namespace is running or paused. Check the namespace in Argo CD, or ask your platform team.",
            nextTransition: 'None',
            showResume: false,
            actionLabel: '',
            primary: 'none'
        });
    }
    // paused
    return Object.assign(base, {
        color: '#766F94',
        icon: 'fa-pause-circle',
        label: 'Paused',
        sub: status.openEnded ? 'Paused until someone resumes it.' : wake ? `Starts again ${wake}.` : 'Resume it when you need it.',
        detail: status.openEnded
            ? 'Its services are stopped. It stays paused until someone resumes it or puts it back on its schedule.'
            : wake
              ? `Its services are stopped. It starts again on its own at ${wake}.`
              : 'Its services are stopped, and its schedule never starts them. Resume it when you need it.',
        nextTransition: status.openEnded ? 'None, it stays paused until someone resumes it' : wake ? `${wake}, resumes` : 'None',
        showResume: true,
        resumeTitle: 'RESUME IT NOW FOR',
        resumeNote: 'It takes about three minutes to be ready, and pauses itself again when the time is up.',
        // Paused by a pause window rather than by the schedule.
        showScheduleLink: !!status.forceDowntime,
        actionLabel: 'RESUME',
        actionBg: '#00A2B3',
        primary: 'resume'
    });
}
