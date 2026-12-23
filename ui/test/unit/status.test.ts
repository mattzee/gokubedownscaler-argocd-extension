import {describe, expect, test} from 'vitest';
import {deriveStatus, deriveTransition, type StatusInput} from '../../src/core/status';
import {ANN, fixtures, HOUR, JAN_NOW, JUL_NOW, MIN, span} from '../fixtures';

const status = (cluster: StatusInput) => deriveStatus({application: 'demo', namespace: 'team-a-dev', ...cluster});

describe('deriveTransition', () => {
    const ready = {kind: 'Deployment', name: 'web', desired: 2, ready: 2};
    const comingUp = {kind: 'StatefulSet', name: 'data', desired: 2, ready: 0};
    const notYetWoken = {kind: 'Deployment', name: 'worker', desired: 0, ready: 0, paused: true};
    const zeroByDesign = {kind: 'Deployment', name: 'off', desired: 0, ready: 0};
    test.each([
        ['on demand, everything ready: running', 'on-demand-up', [ready], 2, 0, ''],
        ['start written, downscaler not yet acted: starting', 'on-demand-up', [ready, notYetWoken], 2, 0, 'resuming'],
        ['on demand, pods coming up: starting', 'on-demand-up', [ready, comingUp], 4, 0, 'resuming'],
        ['schedule opened, pods coming up: starting', 'scheduled-up', [comingUp], 2, 0, 'resuming'],
        ['pods coming up, some unschedulable: waiting for capacity', 'on-demand-up', [comingUp], 2, 2, 'resuming-capacity'],
        ['everything ready, a stray pod unschedulable: still running', 'on-demand-up', [ready], 3, 1, ''],
        ['a workload at zero by design is not a start in progress', 'scheduled-up', [ready, zeroByDesign], 2, 0, ''],
        ['no workloads at all: nothing to wait for', 'on-demand-up', [], 0, 0, ''],
        ['paused, pods still terminating: pausing', 'paused', [notYetWoken], 3, 0, 'pausing'],
        ['paused, every pod gone: paused', 'paused', [notYetWoken], 0, 0, ''],
        ['pinned never transitions', 'pinned', [comingUp], 2, 2, ''],
        ['misconfigured never transitions', 'misconfigured', [comingUp], 2, 0, ''],
        ['disabled never transitions', 'disabled', [comingUp], 2, 0, '']
    ] as const)('%s', (_name, state, ws, running, unsched, want) => {
        expect(deriveTransition(state, [...ws], running, unsched)).toBe(want);
    });
});

describe('deriveStatus', () => {
    test('on schedule, paused by schedule, on demand', () => {
        expect(status(fixtures.scheduled)).toMatchObject({state: 'scheduled-up', scheduledUp: true, comesDownAt: '2026-01-15T07:00:00Z', timezone: 'Pacific/Auckland'});
        expect(status(fixtures.paused)).toMatchObject({state: 'paused', nextWake: '2026-07-15T20:00:00Z'});
        expect(status(fixtures.ondemand)).toMatchObject({state: 'on-demand-up', onDemand: true, comesDownAt: '2026-07-15T12:00:00Z'});
    });

    test('an expired window counts as unset, so the schedule takes over with no sweeper', () => {
        const expired = (now: number) => span(now - 3 * HOUR, now - HOUR);
        expect(status({now: JUL_NOW, annotations: {...fixtures.paused.annotations, [ANN.fu]: expired(JUL_NOW)}})).toMatchObject({state: 'paused'});
        expect(status({now: JAN_NOW, annotations: {...fixtures.scheduled.annotations, [ANN.fd]: expired(JAN_NOW)}})).toMatchObject({state: 'scheduled-up'});
    });

    test('a window that has not started yet holds the namespace and ignores the schedule', () => {
        const s = status({now: JAN_NOW, annotations: {...fixtures.scheduled.annotations, [ANN.fd]: span(JAN_NOW + HOUR, JAN_NOW + 2 * HOUR)}});
        expect(s.state).toBe('pinned');
        expect(s.warnings[0]).toMatch(/A planned change \(force-downtime\) starts .* its schedule is ignored/);
    });

    test('both windows active is misconfigured; one expired and one active is not', () => {
        expect(status(fixtures.misconfigured).state).toBe('misconfigured');
        const s = status({
            now: JUL_NOW,
            annotations: {...fixtures.paused.annotations, [ANN.fu]: span(JUL_NOW - 3 * HOUR, JUL_NOW - HOUR), [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR)}
        });
        expect(s).toMatchObject({state: 'paused', nextWake: '2026-07-15T11:00:00Z'});
    });

    test('force-uptime "true" pins it up', () => {
        expect(status(fixtures.pinned)).toMatchObject({state: 'pinned', onDemand: true});
    });

    test('force-downtime "true" is an open-ended pause: paused until someone resumes it, no scheduled wake', () => {
        const s = status({now: JUL_NOW, annotations: {...fixtures.paused.annotations, [ANN.fd]: 'true'}});
        expect(s).toMatchObject({state: 'paused', openEnded: true, nextWake: ''});
        expect(s.warnings).toEqual([]);
    });

    test('the opt-in under its old name, environment-parking/enabled, still enables pause', () => {
        const s = status({now: JUL_NOW, annotations: {[ANN.enabledLegacy]: 'true', [ANN.uptime]: fixtures.paused.annotations![ANN.uptime]}});
        expect(s).toMatchObject({enabled: true, state: 'paused'});
    });

    test('not enabled, and a Namespace Argo does not track', () => {
        expect(status(fixtures.notEnabled)).toMatchObject({state: 'disabled', enabled: false, tracked: true});
        expect(status(fixtures.untracked)).toMatchObject({state: 'disabled', enabled: false, tracked: false});
    });

    test('an unparseable schedule is a warning, not a crash', () => {
        const s = status({now: JUL_NOW, annotations: {[ANN.enabled]: 'true', [ANN.uptime]: 'weekdays 9 to 5'}});
        expect(s.state).toBe('paused');
        expect(s.warnings[0]).toMatch(/The schedule can't be read/);
    });
});

describe('paused by schedule', () => {
    test('with no running hours, a pause at rest is not by schedule', () => {
        const st = status({annotations: {[ANN.enabled]: 'true'}, now: JUL_NOW});
        expect(st.state).toBe('paused');
        expect(st.bySchedule).toBe(false);
    });

    test('with running hours, outside them it is by schedule', () => {
        // Wed 22:00 NZST, after the 20:00 pause.
        const st = status({annotations: {[ANN.enabled]: 'true', [ANN.uptime]: 'Mon-Fri 08:00-20:00 Pacific/Auckland'}, now: JUL_NOW});
        expect(st.state).toBe('paused');
        expect(st.bySchedule).toBe(true);
    });
});
