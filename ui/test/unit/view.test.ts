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
        expect(p.detail).toBe('Its schedule keeps it running all the time. If nobody needs it, you can pause it now.');
        expect(p.nextTransition).toBe('None, it always runs');
        expect(p.pauseNote).toBe('Its schedule never pauses it, so pick how long to pause it for. Indefinitely keeps it paused until someone resumes it.');
    });

    test('paused indefinitely: with resume and back to the schedule on offer', () => {
        const p = v(fixtures.pausedOpen, JUL_NOW);
        expect(p.label).toBe('Paused');
        expect(p.sub).toBe('Paused until someone resumes it.');
        expect(p.nextTransition).toBe('None, it stays paused until someone resumes it');
        expect(p.showResume).toBe(true);
        expect(p.showScheduleLink).toBe(true);
    });
});
