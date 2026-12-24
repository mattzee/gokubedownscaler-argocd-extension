import {pausePlan} from '../core/plan';
import {PAUSE_DURATIONS, UNTIL_WAKE} from './durations';
import type {PauseStatus} from '../core/status';
import {changing, summaryLine, type ServiceRow} from '../core/services';
import {endOfDay, viewerZone} from '../core/time';
import {ago, zonedDayText, zonedTimeText} from './format';
import {C} from './theme';

export type Phase = 'scheduled' | 'ondemand' | 'paused' | 'misconfigured' | 'pinned' | 'pausing' | 'resuming' | 'resuming-capacity' | 'unknown';
export type Primary = 'resume' | 'pause' | 'clear' | 'none';

// The exception card: who paused or started it by hand, until when, and the link
// that ends it.
export interface ExceptionView {
    color: string;
    icon: string;
    title: string;
    text: string;
    // '' when there is nothing to offer: paused, with no running hours to go back to.
    link: string;
    // What the link does: 'clear' goes back to the schedule, 'pause' pauses it.
    action: 'clear' | 'pause';
}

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
    // The flyout's NEXT CHANGE row: what the schedule itself does next, whatever
    // anyone has paused or resumed by hand.
    scheduleNext: string;
    // The flyout's exception card, while someone has paused or resumed it by hand.
    exception: ExceptionView | null;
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

// A time, with the day when it isn't today.
const timeOrDay = (at: string, now: number, zone: string): string => (Date.parse(at) <= endOfDay(now, zone) ? zonedTimeText(at, zone) : zonedDayText(at, zone));

const hoursUnknown = (status: ViewInput): boolean => status.hours === 'unset' || status.hours === 'unreadable';

function exceptionOf(status: ViewInput, now: number, zone: string): ExceptionView | null {
    const hasHours = !!status.uptime && status.hours !== 'never';
    const unset = status.hours === 'unset';
    if (status.exception === 'paused') {
        return {
            color: C.paused,
            icon: 'fa-pause-circle',
            title: status.pausedBy ? `Paused by ${status.pausedBy}` : 'Paused by hand',
            text: status.openEnded
                ? 'Until someone resumes it.'
                : `Until ${timeOrDay(status.pauseEnds || status.nextWake || '', now, zone)}.${hasHours ? ' Then it goes back to its schedule.' : ''}`,
            link: hasHours ? 'Put it back on its schedule ›' : '',
            action: 'clear'
        };
    }
    if (status.exception === 'resumed') {
        return {
            color: C.success,
            icon: 'fa-clock',
            title: status.resumedBy ? `Started by ${status.resumedBy}` : 'Started by hand',
            text: `Until ${timeOrDay(status.resumeEnds || '', now, zone)}. ${hasHours ? 'Then it goes back to its schedule.' : unset ? 'After that it may keep running, because no running hours are set on this namespace.' : 'Then it pauses again.'}`,
            link: hasHours ? 'Put it back on its schedule ›' : 'Pause it now ›',
            action: hasHours ? 'clear' : 'pause'
        };
    }
    if (status.planned) {
        const {action, from, to, repeats} = status.planned;
        const when = (ms: number) => zonedDayText(new Date(ms).toISOString(), zone);
        return {
            color: action === 'pause' ? C.paused : C.success,
            icon: action === 'pause' ? 'fa-pause-circle' : 'fa-clock',
            title: action === 'pause' ? 'Pause planned' : 'Resume planned',
            text: `From ${when(from)} until ${when(to)}${repeats ? ', and again after that' : ''}.${hasHours ? ' Until then it follows its schedule.' : ''}`,
            link: action === 'pause' ? 'Cancel the planned pause ›' : 'Cancel the planned resume ›',
            action: 'clear'
        };
    }
    return null;
}

// What the schedule does next: "19:00 NZDT, pauses", "Mon, 07:00 NZDT, starts again".
function scheduleNextOf(status: ViewInput, now: number, zone: string): string {
    if (hoursUnknown(status)) return 'Not known';
    const at = status.scheduleChange;
    if (!at) return 'None';
    return status.scheduledUp ? `${timeOrDay(at, now, zone)}, pauses` : `${zonedDayText(at, zone)}, starts again`;
}

// Every time is in the viewer's own zone, with its label; `zone` is for tests.
// The phase for a status, and its colour, glyph and copy, filled in from the
// status fields. The in-between phases (pausing, resuming, resuming-capacity)
// come from status.transition. Wording follows docs/design/wording.md.
export function view(status: ViewInput, now: number = Date.now(), zone: string = viewerZone()): PhaseView {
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
    // With the day when it isn't today: "19:00 NZDT", "Sat, 10:00 NZDT".
    const comesDown = status.comesDownAt ? timeOrDay(status.comesDownAt, now, zone) : '';
    const pausesAt = comesDown && comesDown.includes(',') ? comesDown : `at ${comesDown}`;
    const resumeEnds = status.resumeEnds ? timeOrDay(status.resumeEnds, now, zone) : '';
    // Inside its running hours it doesn't pause when a resume ends.
    const pausesThen = status.resumeEnds === status.comesDownAt;
    const wake = status.nextWake ? zonedDayText(status.nextWake, zone) : '';
    const warn0 = (status.warnings && status.warnings[0]) || '';
    const since = status.since || '';
    const started = since ? ago(since, now) : '';
    const startedSentence = started ? ` Started ${started}.` : '';
    const rows: ServiceRow[] = status.services || [];
    const who = status.pausedBy || '';
    const bySchedule = !!status.bySchedule;
    const unknownHours = hoursUnknown(status);
    const why = status.hours === 'unset' ? 'No running hours are set on this namespace' : "This panel can't read its running hours";
    const resumeNote = `Ready in about three minutes.${status.hours === 'unset' ? '' : status.scheduledUp ? ' It goes back to its schedule when the time is up.' : ' It pauses again when the time is up.'}`;
    // A DaemonSet's pods, for example, which the services list doesn't show.
    const others = status.otherPods || 0;
    const stillRunning = others ? ` ${others === 1 ? '1 pod that is' : `${others} pods that are`} not part of a service ${others === 1 ? 'is' : 'are'} still running.` : '';
    const sinceDay = since ? zonedDayText(since, zone) : '';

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
        scheduleNext: scheduleNextOf(status, now, zone),
        exception: exceptionOf(status, now, zone),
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
    base.untilLabel = plan.kind === 'until' ? `Until ${zonedDayText(new Date(plan.until * 1000).toISOString(), zone)}` : '';
    const pauseOptions = wakeAhead ? [UNTIL_WAKE, ...PAUSE_DURATIONS] : PAUSE_DURATIONS;
    const pauseDefault = wakeAhead ? UNTIL_WAKE : '2h';
    const pauseNote = 'Pausing stops every service in this namespace.';

    if (phase === 'scheduled' && unknownHours) {
        return Object.assign(base, {
            color: C.success,
            icon: 'fa-circle-check',
            label: 'Running',
            sub: `${why}.`,
            detail: `${why}, so it can't say when it next pauses.`,
            nextTransition: 'Not known',
            actionLabel: 'PAUSE',
            primary: 'pause',
            pauseOptions,
            pauseDefault,
            pauseNote
        });
    }
    if (phase === 'scheduled') {
        return Object.assign(base, {
            color: C.success,
            icon: 'fa-calendar-check',
            label: 'Running',
            sub: comesDown ? `On schedule · pauses ${pausesAt}` : 'On schedule, always running',
            detail: comesDown ? `Running on its normal schedule. Pauses ${pausesAt}.` : 'Running on its normal schedule, which never pauses it.',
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
            sub: resumeEnds ? `Until ${resumeEnds}${unknownHours ? '' : pausesThen ? ', then pauses' : ', then back on schedule'}` : 'Running outside its schedule',
            detail: resumeEnds
                ? `Kept running until ${resumeEnds}${unknownHours ? '' : pausesThen ? ', then it pauses' : ', then it goes back to its schedule'}.`
                : 'Kept running outside its normal schedule.',
            nextTransition: unknownHours ? 'Not known' : comesDown ? `${comesDown}, pauses` : 'None',
            showResume: true,
            resumeTitle: 'KEEP RUNNING FOR',
            resumeNote: 'Counts from now, not from the current end time.',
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
            scheduleNext: 'None',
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
            nextTransition: unknownHours ? 'Not known' : comesDown ? `${comesDown}, pauses` : 'None',
            // One service that never gets ready must not stop anyone pausing the rest.
            actionLabel: 'PAUSE',
            primary: 'pause',
            pauseOptions,
            pauseDefault,
            pauseNote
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
            nextTransition: unknownHours ? 'Not known' : wake ? `${wake}, starts again` : 'None',
            // Something that never stops must not leave anyone unable to start it again.
            showResume: true,
            resumeTitle: 'RESUME IT NOW FOR',
            resumeNote,
            actionLabel: 'RESUME',
            primary: 'resume'
        });
    }
    if (phase === 'unknown') {
        return Object.assign(base, {
            color: C.unknown,
            icon: 'fa-circle-question',
            label: 'Unknown',
            sub: "This panel can't read its current state.",
            detail: "This panel can't tell whether the namespace is running or paused. Check the namespace in Argo CD.",
            nextTransition: 'Not known',
            scheduleNext: 'Not known',
            servicesSummary: '',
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
        detail:
            (status.openEnded
                ? 'All services are stopped until someone resumes it.'
                : bySchedule
                  ? wake
                      ? `Outside its running hours. Starts again ${wake}.`
                      : 'Outside its running hours.'
                  : wake
                    ? `All services are stopped. Starts again ${wake}.`
                    : unknownHours
                      ? `All services are stopped. ${why}, so it can't say when they start again. Resume it when you need it.`
                      : 'All services are stopped. Its schedule never starts them, so resume it when you need it.') + stillRunning,
        nextTransition: unknownHours ? 'Not known' : status.openEnded ? 'None' : wake ? `${wake}, starts again` : 'None',
        showResume: true,
        resumeTitle: 'RESUME IT NOW FOR',
        resumeNote,
        actionLabel: 'RESUME',
        primary: 'resume'
    });
}
