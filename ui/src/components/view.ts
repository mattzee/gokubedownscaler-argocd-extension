import {pausePlan} from '../core/plan';
import {PAUSE_DURATIONS, UNTIL_WAKE} from './durations';
import type {PauseStatus} from '../core/status';
import {changing, summaryLine, type ServiceRow} from '../core/services';
import {ago, schedDay, schedTime} from './format';
import {C} from './theme';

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
    // The PAUSED detail row: "By sam.lee, 25 minutes ago", or when it started
    // when Argo CD no longer names who. Empty unless someone paused it.
    pausedRow: string;
    // The app view's LAST CHANGE row: "Paused by schedule, Fri 19:00 NZDT".
    lastChange: string;
    // Services are stopping, starting or waiting, so the flyout lists them.
    listServices: boolean;
    // The one-line summary when nothing is changing: "All 5 services are running."
    servicesSummary: string;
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
// come from status.transition. Wording follows docs/design/wording.md.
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
    const since = status.since || '';
    const started = since ? ago(since, now) : '';
    const startedSentence = started ? ` Started ${started}.` : '';
    const rows: ServiceRow[] = status.services || [];
    const who = status.pausedBy || '';
    const bySchedule = !!status.bySchedule;
    const sinceDay = since ? schedDay(since, tz) : '';

    const base: PhaseView = {
        phase,
        color: C.paused,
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
        actionBg: C['btn-bg'],
        actionColor: C['btn-fg'],
        primary: 'resume',
        pauseOptions: [],
        pauseDefault: '',
        pauseNote: '',
        untilLabel: '',
        showScheduleLink: false,
        pausedRow: '',
        lastChange: '',
        listServices: rows.some(changing),
        servicesSummary: rows.length ? summaryLine(rows) : ''
    };
    if (since) {
        if (bySchedule) base.lastChange = `${status.state === 'paused' ? 'Paused' : 'Started'} by schedule, ${sinceDay}`;
        else if (status.state === 'paused') base.lastChange = who ? `Paused by ${who}, ${sinceDay}` : `Paused, ${sinceDay}`;
        else if (status.state === 'on-demand-up') base.lastChange = `Resumed, ${sinceDay}`;
    }
    const plan = pausePlan(status, now);
    const wakeAhead = plan.kind === 'until';
    base.untilLabel = plan.kind === 'until' ? `Until ${schedDay(new Date(plan.until * 1000).toISOString(), tz)}` : '';
    const pauseOptions = wakeAhead ? [UNTIL_WAKE, ...PAUSE_DURATIONS] : PAUSE_DURATIONS;
    const pauseDefault = wakeAhead ? UNTIL_WAKE : '2h';
    const pauseNote = 'Pausing stops every service in this namespace.';

    if (phase === 'scheduled') {
        return Object.assign(base, {
            color: C.success,
            icon: 'fa-calendar-check',
            label: 'Running',
            sub: comesDown ? `On schedule · pauses at ${comesDown}` : 'On schedule, always running',
            detail: comesDown ? `Running on its normal schedule. Pauses at ${comesDown}.` : 'Running on its normal schedule, which never pauses it.',
            nextTransition: comesDown ? `${comesDown}, pauses` : 'None',
            actionLabel: 'PAUSE',
            primary: 'pause',
            pauseOptions,
            pauseDefault,
            pauseNote
        });
    }
    if (phase === 'ondemand') {
        return Object.assign(base, {
            color: C.success,
            icon: 'fa-clock',
            label: 'Running on demand',
            sub: comesDown ? `Until ${comesDown}, then pauses` : 'Running outside its schedule',
            detail: comesDown ? `Kept running until ${comesDown}, then it pauses.` : 'Kept running outside its normal schedule.',
            nextTransition: comesDown ? `${comesDown}, pauses` : 'None',
            showResume: true,
            resumeTitle: 'KEEP RUNNING FOR',
            resumeNote: 'Counts from now, not from the current end time.',
            showScheduleLink: true,
            actionLabel: 'KEEP RUNNING',
            primary: 'resume',
            pauseDefault: wakeAhead ? UNTIL_WAKE : ''
        });
    }
    if (phase === 'misconfigured' || phase === 'pinned') {
        const pinned = phase === 'pinned';
        return Object.assign(base, {
            color: C.failed,
            icon: pinned ? 'fa-thumbtack' : 'fa-triangle-exclamation',
            label: pinned ? 'Locked' : 'Needs attention',
            sub: pinned ? warn0 || 'A setting keeps it as it is, whatever its schedule says.' : 'Two settings conflict. Nothing will change.',
            detail: pinned ? warn0 || 'A setting keeps it as it is, whatever its schedule says.' : 'Two settings conflict, so nothing will change.',
            nextTransition: 'None',
            showMisconfig: !pinned,
            actionLabel: pinned ? 'CLEAR THE SETTING' : 'CLEAR BOTH SETTINGS',
            primary: 'clear'
        });
    }
    if (phase === 'resuming' || phase === 'resuming-capacity') {
        // Told to be up, not all there yet. Waiting for a node takes minutes
        // rather than seconds, so it gets its own glyph and caption.
        const done = rows.filter(r => r.state === 'running').length;
        const stuck = rows.filter(r => r.state === 'waiting').length;
        const capacity = phase === 'resuming-capacity';
        const ready = rows.length ? `${done} of ${rows.length} services ready.` : 'Starting its services again.';
        const stuckSentence =
            stuck === 1 ? ' One service is waiting for the cluster to start it.' : stuck > 1 ? ` ${stuck} services are waiting for the cluster to start them.` : '';
        return Object.assign(base, {
            color: C.running,
            icon: capacity ? 'fa-hourglass-half' : 'fa-arrows-rotate pause-spin',
            label: 'Resuming',
            sub: capacity ? 'Waiting for the cluster to start a service.' : ready,
            detail: ready + startedSentence + stuckSentence,
            nextTransition: comesDown ? `${comesDown}, pauses` : 'None',
            primary: 'none'
        });
    }
    if (phase === 'pausing') {
        // The pause is written but the cluster has not caught up. First the
        // downscaler scales the workloads to zero; then their pods stop.
        const stopping = rows.length ? rows.filter(r => r.state === 'stopping').length : (status.workloads || []).filter(w => w.desired > 0).length;
        const what = stopping ? `Stopping ${stopping} service${stopping === 1 ? '' : 's'}.` : 'Stopping. Some services are still shutting down.';
        return Object.assign(base, {
            color: C.running,
            icon: 'fa-arrows-rotate pause-spin',
            label: 'Pausing',
            sub: what,
            detail: what + startedSentence,
            nextTransition: wake ? `${wake}, starts again` : 'None',
            primary: 'none'
        });
    }
    if (phase === 'unknown') {
        return Object.assign(base, {
            color: C.label,
            icon: 'fa-circle-question',
            label: 'Unknown',
            sub: "This panel can't read its current state.",
            detail: "This panel can't tell whether the namespace is running or paused. Check the namespace in Argo CD.",
            nextTransition: 'None',
            primary: 'none'
        });
    }
    // paused
    const byName = who ? `By ${who} ${ago(since, now, true)}`.trim() + '.' : '';
    return Object.assign(base, {
        color: C.paused,
        icon: 'fa-pause-circle',
        label: bySchedule ? 'Paused by schedule' : 'Paused',
        sub: status.openEnded
            ? who
                ? `Paused by ${who} until someone resumes it.`
                : 'Paused until someone resumes it.'
            : [bySchedule ? '' : byName, wake ? `Starts again ${wake}.` : bySchedule ? '' : 'Resume it when you need it.'].filter(Boolean).join(' '),
        detail: status.openEnded
            ? 'All services are stopped until someone resumes it.'
            : bySchedule
              ? wake
                  ? `Outside its running hours. Starts again ${wake}.`
                  : 'Outside its running hours.'
              : wake
                ? `All services are stopped. Starts again ${wake}.`
                : 'All services are stopped. Its schedule never starts them, so resume it when you need it.',
        nextTransition: status.openEnded ? 'None' : wake ? `${wake}, starts again` : 'None',
        showResume: true,
        resumeTitle: 'RESUME IT NOW FOR',
        resumeNote: 'Ready in about three minutes. It pauses again when the time is up.',
        // Paused by a pause window rather than by the schedule.
        showScheduleLink: !!status.forceDowntime,
        // Who and when, for a pause someone made. Only the time when Argo CD
        // no longer has the event.
        pausedRow: bySchedule ? '' : who ? `By ${who}${started ? ', ' + started : ''}` : sinceDay,
        actionLabel: 'RESUME',
        primary: 'resume'
    });
}
