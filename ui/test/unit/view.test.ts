import {describe, expect, test} from 'vitest';
import {shouldDisplay} from '../../src/api/status';
import {view} from '../../src/components/view';
import {deriveStatus, type StatusInput} from '../../src/core/status';
import {ANN, application, deploy, fixtures, HOUR, JAN_NOW, JUL_NOW, MIN, parkedDeploy, pod, span, sts} from '../fixtures';

test('an unrecognised state renders Unknown, never Parked', () => {
    const v = view({state: 'some-new-state', enabled: true});
    expect(v.label).toBe('Unknown');
    expect(v.detail).not.toMatch(/backend/i);
});

test('shouldDisplay: only when the Namespace is declared in the Application', () => {
    expect(shouldDisplay(application)).toBe(true);
    expect(shouldDisplay({...application, status: {resources: []}})).toBe(false);
});

// Parking, from the moment the park window is written until the last pod is gone.
const parkedJustNow = (workloads: StatusInput['workloads'], pods: StatusInput['pods']) =>
    deriveStatus({
        application: 'demo',
        namespace: 'demo-parking',
        now: JUL_NOW,
        annotations: {...fixtures.parked.annotations, [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR)},
        workloads,
        pods
    });

test('Parking, before the downscaler scans: waiting for it, not "terminating"', () => {
    const v = view(parkedJustNow([deploy('web', 2, 2), sts('data', 2, 2)], [pod('web-1', 'Running'), pod('web-2', 'Running'), pod('data-0', 'Running')]), JUL_NOW);
    expect(v.phase).toBe('parking');
    expect(v.label).toBe('Parking');
    expect(v.sub).toBe('Waiting for the downscaler to scale 2 workloads to zero.');
    expect(v.sub).not.toMatch(/terminating/);
});

test('Parking, after the downscaler scales: pods still terminating', () => {
    const v = view(parkedJustNow([parkedDeploy('web', 2)], [pod('web-1', 'Terminating')]), JUL_NOW);
    expect(v.phase).toBe('parking');
    expect(v.sub).toBe('Scaling to zero — 1 pod still terminating.');
});

test('back to the schedule: offered for a park or on-demand window, not when the schedule parked it', () => {
    const st = (c: StatusInput) => view(deriveStatus({application: 'demo', namespace: 'demo-parking', ...c}), JUL_NOW);
    expect(st(fixtures.parkedWindow).showScheduleLink).toBe(true);
    expect(st(fixtures.ondemand).showScheduleLink).toBe(true);
    expect(st(fixtures.parked).showScheduleLink).toBe(false);
    expect(st(fixtures.scheduled).showScheduleLink).toBe(false);
});

describe('park options', () => {
    const v = (c: StatusInput, now: number) => view(deriveStatus({application: 'demo', namespace: 'demo-parking', ...c}), now);

    test('on a schedule with a wake ahead: until it wakes (the default), the presets, or indefinitely', () => {
        const p = v(fixtures.scheduled, JAN_NOW);
        expect(p.parkOptions).toEqual(['Until it wakes', '1h', '2h', '4h', 'End of day', 'Indefinitely']);
        expect(p.parkDefault).toBe('Until it wakes');
    });

    test('always up: the presets or indefinitely, and the copy says it never parks on its own', () => {
        const p = v(fixtures.alwaysUp, JUL_NOW);
        expect(p.parkOptions).toEqual(['1h', '2h', '4h', 'End of day', 'Indefinitely']);
        expect(p.parkDefault).toBe('2h');
        expect(p.detail).toBe('Running on its schedule, which keeps it up around the clock.');
        expect(p.nextTransition).toBe('None: up around the clock');
        expect(p.parkNote).toBe('Its schedule never parks it, so choose how long to park it for.');
    });

    test('parked indefinitely: with start and back to the schedule on offer', () => {
        const p = v(fixtures.parkedOpen, JUL_NOW);
        expect(p.label).toBe('Parked');
        expect(p.sub).toBe('Parked indefinitely.');
        expect(p.nextTransition).toBe('None: parked indefinitely');
        expect(p.showStart).toBe(true);
        expect(p.showScheduleLink).toBe(true);
    });
});
