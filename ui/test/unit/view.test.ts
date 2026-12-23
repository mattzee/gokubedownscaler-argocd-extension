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

test('back to the schedule: offered for a pause or on-demand window, not when the schedule paused it', () => {
    const st = (c: StatusInput) => view(deriveStatus({application: 'demo', namespace: 'team-a-dev', ...c}), JUL_NOW);
    expect(st(fixtures.pausedWindow).showScheduleLink).toBe(true);
    expect(st(fixtures.ondemand).showScheduleLink).toBe(true);
    expect(st(fixtures.paused).showScheduleLink).toBe(false);
    expect(st(fixtures.scheduled).showScheduleLink).toBe(false);
});

describe('pause options', () => {
    const v = (c: StatusInput, now: number) => view(deriveStatus({application: 'demo', namespace: 'team-a-dev', ...c}), now);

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

    test('paused indefinitely: with resume and back to the schedule on offer', () => {
        const p = v(fixtures.pausedOpen, JUL_NOW);
        expect(p.label).toBe('Paused');
        expect(p.sub).toBe('Paused until someone resumes it.');
        expect(p.nextTransition).toBe('None');
        expect(p.showResume).toBe(true);
        expect(p.showScheduleLink).toBe(true);
    });
});

describe('design wording', () => {
    const v = (c: StatusInput, now: number) => view(deriveStatus({application: 'demo', namespace: 'team-a-dev', ...c}), now);

    test('on schedule: caption and detail name the time it pauses', () => {
        const p = v(fixtures.scheduled, JAN_NOW);
        expect(p.label).toBe('Running');
        expect(p.sub).toMatch(/^On schedule · pauses at \d\d:\d\d NZDT$/);
        expect(p.detail).toMatch(/^Running on its normal schedule\. Pauses at \d\d:\d\d NZDT\.$/);
        expect(p.nextTransition).toMatch(/, pauses$/);
    });

    test('on demand: kept running until a time, with the link back to the schedule', () => {
        const p = v(fixtures.ondemand, JUL_NOW);
        expect(p.sub).toMatch(/^Until .+, then pauses$/);
        expect(p.detail).toMatch(/^Kept running until .+, then it pauses\.$/);
        expect(p.resumeTitle).toBe('KEEP RUNNING FOR');
        expect(p.resumeNote).toBe('Counts from now, not from the current end time.');
        expect(p.showPauseLink).toBe(false);
        expect(p.showScheduleLink).toBe(true);
    });

    test('paused by the schedule: says so, with no PAUSED row', () => {
        const p = v(fixtures.paused, JUL_NOW);
        expect(p.label).toBe('Paused by schedule');
        expect(p.detail).toMatch(/^Outside its running hours\. Starts again /);
        expect(p.pausedRow).toBe('');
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
        expect(p.pausedRow).toBe('By sam.lee, 25 minutes ago');
        expect(p.sub).toMatch(/^By sam\.lee 25 min ago\./);
        expect(p.detail).toMatch(/^All services are stopped\./);
    });

    test('paused by a person Argo CD no longer names: only the time, nothing about who', () => {
        const from = JUL_NOW - 3 * HOUR;
        const p = v({...fixtures.paused, annotations: {...fixtures.paused.annotations, [ANN.fd]: span(from, JUL_NOW + HOUR)}}, JUL_NOW);
        expect(p.pausedRow).not.toMatch(/By|platform team/);
        expect(p.pausedRow).toMatch(/\d\d:\d\d/);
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
