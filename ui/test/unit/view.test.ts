import {describe, expect, test} from 'vitest';
import {shouldDisplay} from '../../src/api/status';
import {view} from '../../src/components/view';
import {deriveStatus, type StatusInput} from '../../src/core/status';
import {ANN, application, deploy, fixtures, HOUR, JAN_NOW, JUL_NOW, MIN, pausedDeploy, pod, span, sts} from '../fixtures';

test('an unrecognised state renders Unknown, never Paused', () => {
    const v = view({state: 'some-new-state', enabled: true});
    expect(v.label).toBe('Unknown');
    expect(v.detail).not.toMatch(/backend/i);
});

test('shouldDisplay: only when the Namespace is declared in the Application', () => {
    expect(shouldDisplay(application)).toBe(true);
    expect(shouldDisplay({...application, status: {resources: []}})).toBe(false);
});

// Pausing, from the moment the pause window is written until the last pod is gone.
const pausedJustNow = (workloads: StatusInput['workloads'], pods: StatusInput['pods']) =>
    deriveStatus({
        application: 'demo',
        namespace: 'team-a-dev',
        now: JUL_NOW,
        annotations: {...fixtures.paused.annotations, [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR)},
        workloads,
        pods
    });

test('Pausing, before the downscaler scans: waiting for it, not "terminating"', () => {
    const v = view(pausedJustNow([deploy('web', 2, 2), sts('data', 2, 2)], [pod('web-1', 'Running'), pod('web-2', 'Running'), pod('data-0', 'Running')]), JUL_NOW);
    expect(v.phase).toBe('pausing');
    expect(v.label).toBe('Pausing');
    expect(v.sub).toBe('Stopping 2 services.');
    expect(v.sub).not.toMatch(/shutting down/);
});

test('Pausing, after the downscaler scales: pods still terminating', () => {
    const v = view(pausedJustNow([pausedDeploy('web', 2)], [pod('web-1', 'Terminating')]), JUL_NOW);
    expect(v.phase).toBe('pausing');
    expect(v.sub).toBe('Stopping. Some services are still shutting down.');
});

const noHoursAtAll = {[ANN.enabled]: 'true', [ANN.uptime]: 'never'};
const at = (c: StatusInput, now: number) => view(deriveStatus({application: 'demo', namespace: 'team-a-dev', ...c}), now, 'Pacific/Auckland');
const ran = (user: string, action: string, when: number) => [
    {reason: 'ResourceActionRan', message: `${user} ran action ${action} on resource /Namespace/team-a-dev`, lastTimestamp: new Date(when + 2000).toISOString()}
];

describe('the exception card', () => {
    const noHours = {[ANN.enabled]: 'true', [ANN.uptime]: 'never'};

    test('nothing done by hand: no card', () => {
        for (const c of [fixtures.scheduled, fixtures.paused, fixtures.alwaysUp, fixtures.misconfigured, fixtures.pinned]) expect(at(c, c.now!).exception).toBeNull();
    });

    test('a pause whose time has run out is not an exception any more', () => {
        const c = {...fixtures.paused, annotations: {...fixtures.paused.annotations, [ANN.fd]: span(JUL_NOW - 2 * HOUR, JUL_NOW - HOUR)}};
        expect(at(c, JUL_NOW).exception).toBeNull();
    });

    test('paused by hand: who, until when, and the link back to the schedule', () => {
        const c = {...fixtures.pausedWindow, events: ran('sam.lee', 'pause', JUL_NOW - MIN)};
        expect(at(c, JUL_NOW).exception).toMatchObject({
            title: 'Paused by sam.lee',
            text: expect.stringMatching(/^Until .*\d\d:\d\d .+\. Then it goes back to its schedule\.$/),
            link: 'Put it back on its schedule ›',
            action: 'clear'
        });
        expect(at(fixtures.pausedWindow, JUL_NOW).exception!.title).toBe('Paused by hand');
    });

    test('paused with no end', () => {
        expect(at(fixtures.pausedOpen, JUL_NOW).exception).toMatchObject({title: 'Paused by hand', text: 'Until someone resumes it.', link: 'Put it back on its schedule ›'});
    });

    test('started by hand, with running hours: back to the schedule', () => {
        const c = {...fixtures.ondemand, events: ran('sam.lee', 'resume', JUL_NOW - MIN)};
        expect(at(c, JUL_NOW).exception).toMatchObject({
            title: 'Started by sam.lee',
            text: expect.stringMatching(/Then it goes back to its schedule\.$/),
            link: 'Put it back on its schedule ›',
            action: 'clear'
        });
        expect(at(fixtures.ondemand, JUL_NOW).exception!.title).toBe('Started by hand');
    });

    test('started by hand, with no running hours: it pauses again, or pause it now', () => {
        expect(at(fixtures.noTimezone, JUL_NOW).exception).toMatchObject({
            title: 'Started by hand',
            text: expect.stringMatching(/Then it pauses again\.$/),
            link: 'Pause it now ›',
            action: 'pause'
        });
    });

    test('paused with no running hours: there is no schedule to go back to', () => {
        const timed = at({...fixtures.paused, annotations: {...noHours, [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR)}}, JUL_NOW).exception!;
        expect(timed.text).toBe('Until someone resumes it.');
        expect(timed.link).toBe('');
        expect(at({...fixtures.paused, annotations: {...noHours, [ANN.fd]: 'true'}}, JUL_NOW).exception!.link).toBe('');
    });

    test('it shows while the services are still stopping or starting', () => {
        expect(at(fixtures.starting, JUL_NOW).exception!.title).toBe('Started by hand');
        expect(view(pausedJustNow([deploy('web', 2, 2)], [pod('web-1', 'Running')]), JUL_NOW).exception!.title).toBe('Paused by hand');
    });

    test("someone else's action, or the other action, does not name anyone", () => {
        expect(at({...fixtures.ondemand, events: ran('kim', 'pause', JUL_NOW - MIN)}, JUL_NOW).exception!.title).toBe('Started by hand');
        expect(at({...fixtures.pausedWindow, events: ran('kim', 'resume', JUL_NOW - MIN)}, JUL_NOW).exception!.title).toBe('Paused by hand');
    });
});

describe('a pause or resume planned for later', () => {
    const plan = (c: StatusInput, key: string, from: number, to: number) => ({...c, annotations: {...c.annotations, [key]: span(from, to)}});

    test('a pause: it runs until then, says when it pauses, and can be cancelled', () => {
        const p = at(plan(fixtures.scheduled, ANN.fd, JAN_NOW + HOUR, JAN_NOW + 2 * HOUR), JAN_NOW);
        expect(p).toMatchObject({label: 'Running', sub: 'On schedule · pauses at 11:00 NZDT', scheduleNext: '20:00 NZDT, pauses', primary: 'pause'});
        expect(p.exception).toMatchObject({
            title: 'Pause planned',
            text: 'From Thu, 11:00 NZDT until Thu, 12:00 NZDT. Until then it follows its schedule.',
            link: 'Cancel the planned pause ›',
            action: 'clear'
        });
    });

    test('a resume: it stays paused until then, and can be resumed now', () => {
        const p = at(plan(fixtures.paused, ANN.fu, JUL_NOW + HOUR, JUL_NOW + 2 * HOUR), JUL_NOW);
        expect(p).toMatchObject({label: 'Paused by schedule', sub: 'Starts again Wed, 23:00 NZST.', primary: 'resume'});
        expect(p.exception).toMatchObject({title: 'Resume planned', link: 'Cancel the planned resume ›'});
    });

    test('days away: the caption names the day', () => {
        const p = at(plan(fixtures.alwaysUp, ANN.fd, JUL_NOW + 72 * HOUR, JUL_NOW + 73 * HOUR), JUL_NOW);
        expect(p.sub).toBe('On schedule · pauses Sat, 22:00 NZST');
    });

    test('with no running hours, it does not mention a schedule', () => {
        const p = at(plan({...fixtures.paused, annotations: noHoursAtAll}, ANN.fu, JUL_NOW + HOUR, JUL_NOW + 2 * HOUR), JUL_NOW);
        expect(p.sub).toBe('Starts again Wed, 23:00 NZST.');
        expect(p.exception!.text).toBe('From Wed, 23:00 NZST until Thu, 00:00 NZST.');
    });
});

describe("times are in the viewer's own zone", () => {
    const from = (c: StatusInput, now: number, zone: string) => view(deriveStatus({application: 'demo', namespace: 'team-a-dev', ...c}), now, zone);

    test('the state, the choices and both cards agree on the zone', () => {
        const p = from(fixtures.scheduled, JAN_NOW, 'UTC');
        expect(p.detail).toBe('Running on its normal schedule. Pauses Thu, 07:00 UTC.');
        expect(p.scheduleNext).toBe('Thu, 07:00 UTC, pauses');
        expect(p.untilLabel).toBe('Until Thu, 19:00 UTC');
        const q = from(fixtures.pausedWindow, JUL_NOW, 'Pacific/Auckland');
        expect(q.detail).toBe('All services are stopped. Starts again Thu, 08:00 NZST.');
        expect(q.exception!.text).toBe('Until 23:00 NZST. Then it goes back to its schedule.');
    });

    test('with daylight saving: a December pause reads NZDT, a July one NZST', () => {
        const dec = Date.parse('2026-12-24T10:00:00Z');
        const p = from({...fixtures.alwaysUp, now: dec, annotations: {...fixtures.alwaysUp.annotations, [ANN.fd]: span(dec, dec + 30 * MIN)}}, dec, 'Pacific/Auckland');
        expect(p.exception!.text).toBe('Until 23:30 NZDT. Then it goes back to its schedule.');
    });
});

describe("the schedule card's next change", () => {
    test('it is what the schedule does next, whatever is paused or resumed by hand', () => {
        const want = 'Thu, 08:00 NZST, starts again';
        for (const c of [fixtures.paused, fixtures.pausedWindow, fixtures.pausedOpen, fixtures.ondemand]) expect(at(c, JUL_NOW).scheduleNext).toBe(want);
    });

    test('running: when it pauses, with the day when that is not today', () => {
        expect(at(fixtures.scheduled, JAN_NOW).scheduleNext).toBe('20:00 NZDT, pauses');
        const c = {...fixtures.scheduled, annotations: {[ANN.enabled]: 'true', [ANN.uptime]: 'Mon-Fri 00:00-24:00 Pacific/Auckland'}};
        expect(at(c, JAN_NOW).scheduleNext).toMatch(/^Sat, .+ NZDT, pauses$/);
    });

    test('none when it always runs, has no running hours, or is locked', () => {
        for (const c of [fixtures.alwaysUp, fixtures.noTimezone, fixtures.pinned, fixtures.misconfigured]) expect(at(c, JUL_NOW).scheduleNext).toBe('None');
    });
});

describe('running hours this panel cannot read', () => {
    const v = (c: StatusInput) => view(deriveStatus({application: 'demo', namespace: 'team-a-dev', ...c}), JUL_NOW, 'Pacific/Auckland');
    const unset = {[ANN.enabled]: 'true'};

    test('running: it says so, offers to pause it, and does not guess what happens next', () => {
        const p = v(fixtures.hoursUnreadable);
        expect(p).toMatchObject({label: 'Running', sub: "This panel can't read its running hours.", scheduleNext: 'Not known', nextTransition: 'Not known', primary: 'pause'});
        expect(v({...fixtures.hoursUnreadable, annotations: unset}).sub).toBe('No running hours are set on this namespace.');
    });

    test('paused: it can be resumed, and it does not promise to pause again', () => {
        const p = v({...fixtures.paused, annotations: unset});
        expect(p).toMatchObject({label: 'Paused', primary: 'resume', showResume: true, nextTransition: 'Not known', resumeNote: 'Ready in about three minutes.'});
        expect(p.detail).toMatch(/can't say when they start again/);
    });

    test('resumed with none set: it warns that it may keep running', () => {
        const p = v({...fixtures.ondemand, annotations: {...unset, [ANN.fu]: span(JUL_NOW - MIN, JUL_NOW + HOUR)}});
        expect(p.sub).toBe('Until 23:00 NZST');
        expect(p.exception!.text).toBe('Until 23:00 NZST. After that it may keep running, because no running hours are set on this namespace.');
    });

    test('paused for a time with none set: the card still says until when', () => {
        expect(v({...fixtures.paused, annotations: {...unset, [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR)}}).exception!.text).toBe('Until 23:00 NZST.');
    });
});

describe('something that never stops', () => {
    test('while it is pausing, it can be resumed', () => {
        expect(at(fixtures.pausing, JUL_NOW)).toMatchObject({label: 'Pausing', primary: 'resume', showResume: true, actionLabel: 'RESUME'});
    });

    test("a DaemonSet's pod: paused, and it says the pod is still running", () => {
        const agent = {...pod('agent-1', 'Running'), parentRefs: [{group: 'apps', kind: 'DaemonSet', name: 'agent'}]};
        const p = at({...fixtures.pausedOpen, pods: [agent]}, JUL_NOW);
        expect(p.label).toBe('Paused');
        expect(p.detail).toBe('All services are stopped until someone resumes it. 1 pod that is not part of a service is still running.');
    });
});

describe('a service that never gets ready', () => {
    test('it can still be paused', () => {
        const p = view(deriveStatus({...fixtures.scheduled, workloads: [deploy('web', 2, 2), deploy('broken', 1, 0)]}), JAN_NOW, 'Pacific/Auckland');
        expect(p).toMatchObject({label: 'Resuming', primary: 'pause', pauseDefault: 'Until it resumes'});
    });
});

describe('pause options', () => {
    const v = (c: StatusInput, now: number) => view(deriveStatus({application: 'demo', namespace: 'team-a-dev', ...c}), now, 'Pacific/Auckland');

    test('on a schedule with a wake ahead: until it wakes (the default), the presets, or indefinitely', () => {
        const p = v(fixtures.scheduled, JAN_NOW);
        expect(p.pauseOptions).toEqual(['Until it resumes', '1h', '2h', '4h', 'End of day', 'Indefinitely']);
        expect(p.pauseDefault).toBe('Until it resumes');
        // Shown as the time it ends: the schedule next resumes it Fri 08:00 in Auckland.
        expect(p.untilLabel).toBe('Until Fri, 08:00 NZDT');
    });

    test('always up: the presets or indefinitely, and the copy says it never pauses on its own', () => {
        const p = v(fixtures.alwaysUp, JUL_NOW);
        expect(p.pauseOptions).toEqual(['1h', '2h', '4h', 'End of day', 'Indefinitely']);
        expect(p.pauseDefault).toBe('2h');
        expect(p.detail).toBe('Running on its normal schedule, which never pauses it.');
        expect(p.nextTransition).toBe('None');
        expect(p.pauseNote).toBe('Pausing stops every service in this namespace.');
    });

    test('paused indefinitely: with resume on offer', () => {
        const p = v(fixtures.pausedOpen, JUL_NOW);
        expect(p.label).toBe('Paused');
        expect(p.sub).toBe('Paused until someone resumes it.');
        expect(p.nextTransition).toBe('None');
        expect(p.showResume).toBe(true);
    });
});

describe('design wording', () => {
    const v = (c: StatusInput, now: number) => view(deriveStatus({application: 'demo', namespace: 'team-a-dev', ...c}), now, 'Pacific/Auckland');

    test('on schedule: caption and detail name the time it pauses', () => {
        const p = v(fixtures.scheduled, JAN_NOW);
        expect(p.label).toBe('Running');
        expect(p.sub).toMatch(/^On schedule · pauses at \d\d:\d\d NZDT$/);
        expect(p.detail).toMatch(/^Running on its normal schedule\. Pauses at \d\d:\d\d NZDT\.$/);
        expect(p.nextTransition).toMatch(/, pauses$/);
    });

    test('on demand, ending inside its running hours: it goes back to its schedule instead of pausing', () => {
        const p = v({...fixtures.scheduled, annotations: {...fixtures.scheduled.annotations, [ANN.fu]: span(JAN_NOW - HOUR, JAN_NOW + HOUR)}}, JAN_NOW);
        expect(p.sub).toBe('Until 11:00 NZDT, then back on schedule');
        expect(p.detail).toBe('Kept running until 11:00 NZDT, then it goes back to its schedule.');
        expect(p.nextTransition).toBe('20:00 NZDT, pauses');
    });

    test('on demand: kept running until a time', () => {
        // The real end has seconds.
        const p = v({...fixtures.ondemand, annotations: {...fixtures.ondemand.annotations, [ANN.fu]: span(JUL_NOW - MIN, JUL_NOW + HOUR + 17_000)}}, JUL_NOW);
        expect(p.sub).toMatch(/^Until .+, then pauses$/);
        expect(p.detail).toMatch(/^Kept running until .+, then it pauses\.$/);
        expect(p.resumeTitle).toBe('KEEP RUNNING FOR');
        expect(p.resumeNote).toBe('Counts from now, not from the current end time.');
        expect(p.showPauseLink).toBe(false);
    });

    test('paused by the schedule: says so', () => {
        const p = v(fixtures.paused, JUL_NOW);
        expect(p.label).toBe('Paused by schedule');
        expect(p.detail).toMatch(/^Outside its running hours\. Starts again /);
        expect(p.lastChange).toMatch(/^Paused by schedule, /);
    });

    test('paused by a person Argo CD still names: By <user>', () => {
        const from = JUL_NOW - 25 * MIN;
        const p = v(
            {
                ...fixtures.paused,
                annotations: {...fixtures.paused.annotations, [ANN.fd]: span(from, JUL_NOW + HOUR)},
                events: [{reason: 'ResourceActionRan', message: 'sam.lee ran action pause on resource /Namespace/team-a-dev', lastTimestamp: new Date(from + 2000).toISOString()}]
            },
            JUL_NOW
        );
        expect(p.label).toBe('Paused');
        expect(p.sub).toMatch(/^By sam\.lee 25 min ago\./);
        expect(p.detail).toMatch(/^All services are stopped\./);
    });

    test('paused by a person Argo CD no longer names: nothing about who', () => {
        const from = JUL_NOW - 3 * HOUR;
        const p = v({...fixtures.paused, annotations: {...fixtures.paused.annotations, [ANN.fd]: span(from, JUL_NOW + HOUR)}}, JUL_NOW);
        expect(p.sub).not.toMatch(/By|platform team/);
    });

    test('needs attention: the short caption, and the conflict box', () => {
        const p = v(fixtures.misconfigured, JUL_NOW);
        expect(p.sub).toBe('Two settings conflict. Nothing will change.');
        expect(p.detail).toBe('Two settings conflict, so nothing will change.');
        expect(p.showMisconfig).toBe(true);
    });

    test('pausing and resuming spin the rotating arrows; unknown is a grey question mark', () => {
        expect(v(fixtures.pausing, JUL_NOW).icon).toBe('fa-arrows-rotate pause-spin');
        expect(v(fixtures.starting, JUL_NOW).icon).toBe('fa-arrows-rotate pause-spin');
        expect(view({state: 'some-new-state', enabled: true}).icon).toBe('fa-circle-question');
    });

    test('pausing: the heading says when it started', () => {
        const p = view(pausedJustNow([deploy('web', 2, 2)], [pod('web-1', 'Running')]), JUL_NOW + 40000 - MIN);
        expect(p.detail).toBe('Stopping 1 service. Started 40 seconds ago.');
    });

    test('resuming: ready out of all services, counted by service', () => {
        const p = v(fixtures.starting, JUL_NOW);
        expect(p.sub).toBe('1 of 3 services ready.');
    });

    test('steady: the services fold into one line', () => {
        expect(v(fixtures.scheduled, JAN_NOW).listServices).toBe(false);
        expect(v(fixtures.paused, JUL_NOW).servicesSummary).toBe('Its one service is paused.');
        expect(v(fixtures.starting, JUL_NOW).listServices).toBe(true);
    });
});
