import {describe, expect, test} from 'vitest';
import {deriveStatus, deriveTransition, type StatusInput} from '../../src/core/status';
import {ANN, deploy, fixtures, HOUR, iso, JAN_NOW, JUL_NOW, MIN, pausedDeploy, pod, span} from '../fixtures';

const status = (cluster: StatusInput) => deriveStatus({application: 'demo', namespace: 'team-a-dev', ...cluster});

const running = {workloads: [deploy('web', 2, 2)], pods: [pod('web-1', 'Running'), pod('web-2', 'Running')]};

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

    // The downscaler follows the schedule until a planned pause or resume begins.
    test('a pause planned for later: running on its schedule, and it pauses when the plan begins', () => {
        const s = status({...fixtures.scheduled, annotations: {...fixtures.scheduled.annotations, [ANN.fd]: span(JAN_NOW + HOUR, JAN_NOW + 2 * HOUR)}});
        expect(s).toMatchObject({state: 'scheduled-up', bySchedule: true, exception: '', transition: '', comesDownAt: iso(JAN_NOW + HOUR), warnings: []});
        expect(s.planned).toEqual({action: 'pause', from: JAN_NOW + HOUR, to: JAN_NOW + 2 * HOUR, repeats: false});
        // The schedule card still says what the schedule itself does.
        expect(s.scheduleChange).toBe('2026-01-15T07:00:00Z');
    });

    test('a resume planned for later: paused by its schedule, and it starts when the plan begins', () => {
        const s = status({...fixtures.paused, annotations: {...fixtures.paused.annotations, [ANN.fu]: span(JUL_NOW + HOUR, JUL_NOW + 2 * HOUR)}});
        expect(s).toMatchObject({state: 'paused', bySchedule: true, nextWake: iso(JUL_NOW + HOUR), planned: {action: 'resume'}});
    });

    test('a planned pause over the start of its running hours: it starts when the plan ends', () => {
        // The schedule starts it at 08:00, ten hours from now.
        const s = status({...fixtures.paused, annotations: {...fixtures.paused.annotations, [ANN.fd]: span(JUL_NOW + 9 * HOUR, JUL_NOW + 13 * HOUR)}});
        expect(s).toMatchObject({state: 'paused', nextWake: iso(JUL_NOW + 13 * HOUR)});
    });

    test('a planned resume over the end of its running hours: it pauses when the plan ends', () => {
        // The schedule pauses it at 20:00, ten hours from now.
        const s = status({...fixtures.scheduled, annotations: {...fixtures.scheduled.annotations, [ANN.fu]: span(JAN_NOW + 9 * HOUR, JAN_NOW + 13 * HOUR)}});
        expect(s).toMatchObject({state: 'scheduled-up', comesDownAt: iso(JAN_NOW + 13 * HOUR)});
    });

    test('a pause that repeats, between times: the next time it applies', () => {
        // Now is Wed 21:00 UTC.
        const s = status({...fixtures.alwaysUp, now: JAN_NOW, annotations: {...fixtures.alwaysUp.annotations, [ANN.fd]: 'Sat-Sun 10:00-12:00 UTC'}});
        expect(s).toMatchObject({state: 'scheduled-up', comesDownAt: '2026-01-17T10:00:00Z', planned: {action: 'pause', repeats: true, to: Date.parse('2026-01-17T12:00:00Z')}});
    });

    test('with hours it cannot read, a planned pause is still shown', () => {
        const s = status({...fixtures.hoursUnreadable, annotations: {...fixtures.hoursUnreadable.annotations, [ANN.fd]: span(JUL_NOW + HOUR, JUL_NOW + 2 * HOUR)}});
        expect(s).toMatchObject({state: 'scheduled-up', planned: {action: 'pause'}});
    });

    test.each(['false', 'never'])('a setting of "%s" does nothing, so it follows its schedule', v => {
        expect(status({...fixtures.scheduled, annotations: {...fixtures.scheduled.annotations, [ANN.fu]: v, [ANN.fd]: v}})).toMatchObject({
            state: 'scheduled-up',
            planned: null,
            warnings: []
        });
    });

    test("a DaemonSet's pods don't keep it pausing", () => {
        const agent = {...pod('agent-1', 'Running'), parentRefs: [{group: 'apps', kind: 'DaemonSet', name: 'agent'}]};
        expect(status({...fixtures.paused, pods: [agent]})).toMatchObject({state: 'paused', transition: '', runningPods: 0, otherPods: 1});
    });

    test("no hours, and Argo CD won't show any service: it doesn't guess", () => {
        const c = {now: JUL_NOW, annotations: {[ANN.enabled]: 'true'}, missedServices: 2};
        expect(status(c).state).toBe('');
        expect(status({...c, workloads: [pausedDeploy('web', 2)]}).state).toBe('paused');
        expect(status({...c, annotations: fixtures.paused.annotations}).state).toBe('paused');
    });

    test('both windows active is misconfigured; one expired and one active is not', () => {
        expect(status(fixtures.misconfigured).state).toBe('misconfigured');
        const s = status({
            now: JUL_NOW,
            annotations: {...fixtures.paused.annotations, [ANN.fu]: span(JUL_NOW - 3 * HOUR, JUL_NOW - HOUR), [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR)}
        });
        expect(s).toMatchObject({state: 'paused', pauseEnds: '2026-07-15T11:00:00Z'});
    });

    test('a pause that ends outside its running hours starts again when they next begin', () => {
        const annotations = {...fixtures.paused.annotations, [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR)};
        expect(status({now: JUL_NOW, annotations})).toMatchObject({pauseEnds: iso(JUL_NOW + HOUR), nextWake: '2026-07-15T20:00:00Z'});
    });

    test('a pause that ends inside its running hours starts again then', () => {
        const annotations = {...fixtures.scheduled.annotations, [ANN.fd]: span(JAN_NOW - MIN, JAN_NOW + HOUR)};
        expect(status({now: JAN_NOW, annotations})).toMatchObject({pauseEnds: iso(JAN_NOW + HOUR), nextWake: iso(JAN_NOW + HOUR)});
    });

    test('a resume that ends inside its running hours pauses when they end', () => {
        const annotations = {...fixtures.scheduled.annotations, [ANN.fu]: span(JAN_NOW - MIN, JAN_NOW + HOUR)};
        expect(status({now: JAN_NOW, annotations})).toMatchObject({resumeEnds: iso(JAN_NOW + HOUR), comesDownAt: '2026-01-15T07:00:00Z'});
    });

    test('force-uptime "true" pins it up', () => {
        expect(status(fixtures.pinned)).toMatchObject({state: 'pinned', onDemand: true});
    });

    test('force-downtime "true" is an open-ended pause: paused until someone resumes it, no scheduled wake', () => {
        const s = status({now: JUL_NOW, annotations: {...fixtures.paused.annotations, [ANN.fd]: 'true'}});
        expect(s).toMatchObject({state: 'paused', openEnded: true, nextWake: ''});
        expect(s.warnings).toEqual([]);
    });

    test('only on demand: a resume runs until its end, then it is paused until someone resumes it', () => {
        const ends = JUL_NOW + HOUR;
        const annotations = {[ANN.enabled]: 'true', [ANN.uptime]: 'never', [ANN.fu]: span(JUL_NOW - HOUR, ends)};
        expect(status({now: JUL_NOW, annotations})).toMatchObject({hours: 'never', state: 'on-demand-up', comesDownAt: iso(ends), exception: 'resumed'});
        expect(status({now: ends, annotations})).toMatchObject({state: 'paused', nextWake: '', exception: '', bySchedule: false});
    });

    test('only on demand: a timed pause has no end, because nothing starts it again', () => {
        const annotations = {[ANN.enabled]: 'true', [ANN.uptime]: 'never', [ANN.fd]: span(JUL_NOW - HOUR, JUL_NOW + HOUR)};
        expect(status({now: JUL_NOW, annotations})).toMatchObject({state: 'paused', openEnded: true, nextWake: '', pauseEnds: ''});
    });

    test('the opt-in under its old name, environment-parking/enabled, still enables pause', () => {
        const s = status({now: JUL_NOW, annotations: {[ANN.enabledLegacy]: 'true', [ANN.uptime]: fixtures.paused.annotations![ANN.uptime]}});
        expect(s).toMatchObject({enabled: true, state: 'paused'});
    });

    test('not enabled, and a Namespace Argo does not track', () => {
        expect(status(fixtures.notEnabled)).toMatchObject({state: 'disabled', enabled: false, tracked: true});
        expect(status(fixtures.untracked)).toMatchObject({state: 'disabled', enabled: false, tracked: false});
    });

    test('overnight hours: running at 23:00', () => {
        const at = Date.parse('2026-07-15T23:00:00Z');
        const s = status({now: at, annotations: {[ANN.enabled]: 'true', [ANN.uptime]: 'Mon-Sun 22:00-06:00 UTC'}, ...running});
        expect(s).toMatchObject({hours: 'read', state: 'scheduled-up', comesDownAt: '2026-07-16T06:00:00Z', transition: ''});
    });

    // The downscaler follows a schedule here that this panel can't see or read, so
    // it goes by what is running, and never claims to be pausing.
    test.each([
        ['no days', {[ANN.uptime]: '07:00-19:00 UTC'}, 'unreadable'],
        ['no timezone', {[ANN.uptime]: 'Mon-Fri 07:00-19:00'}, 'unreadable'],
        ['not hours at all', {[ANN.uptime]: 'weekdays 9 to 5'}, 'unreadable'],
        ['downtime', {'downscaler/downtime': 'Sat-Sun 00:00-24:00 UTC'}, 'unreadable'],
        ['a period', {'downscaler/upscale-period': 'Mon-Fri 07:00-08:00 UTC'}, 'unreadable'],
        ['downtime beside running hours', {[ANN.uptime]: 'Mon-Fri 07:00-19:00 UTC', 'downscaler/downtime': 'never'}, 'unreadable'],
        ['none on the namespace', {}, 'unset']
    ])('hours we cannot read (%s): running or paused by what is running', (_name, hours, want) => {
        const annotations: Record<string, string> = {[ANN.enabled]: 'true', ...(hours as Record<string, string>)};
        expect(status({now: JUL_NOW, annotations, ...running})).toMatchObject({hours: want, state: 'scheduled-up', transition: '', bySchedule: false});
        expect(status({now: JUL_NOW, annotations, workloads: [pausedDeploy('web', 2)], pods: []})).toMatchObject({hours: want, state: 'paused', transition: '', nextWake: ''});
    });

    test('hours we cannot read: some services at zero does not look like resuming', () => {
        const s = status({now: JUL_NOW, annotations: {[ANN.enabled]: 'true'}, workloads: [deploy('web', 2, 2), pausedDeploy('worker', 1)], pods: running.pods});
        expect(s).toMatchObject({state: 'scheduled-up', transition: ''});
    });

    test('hours we cannot read: a timed pause still says when it ends', () => {
        const s = status({now: JUL_NOW, annotations: {[ANN.enabled]: 'true', [ANN.fd]: span(JUL_NOW - MIN, JUL_NOW + HOUR)}});
        expect(s).toMatchObject({state: 'paused', nextWake: '', pauseEnds: iso(JUL_NOW + HOUR)});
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
