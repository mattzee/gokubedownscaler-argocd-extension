import {expect, test} from 'vitest';
import {pausePlan} from '../../src/core/plan';
import {deriveStatus, type StatusInput} from '../../src/core/status';
import {ANN, fixtures, HOUR, JAN_NOW, JUL_NOW, MIN, span} from '../fixtures';

const T = (s: string) => Date.parse(s);
const plan = (cluster: StatusInput, now: number) => pausePlan(deriveStatus({application: 'demo', namespace: 'team-a-dev', ...cluster}), now);
const until = (iso: string) => ({kind: 'until', until: T(iso) / 1000});

// Pause always pauses: until the schedule next wakes the namespace after its next
// down, or for a duration the user picks when there is no such wake. It never
// clears the force keys and never writes an unbounded window.

test('pausePlan: on schedule, pauses until the schedule next wakes it', () => {
    // Thu 10:00 NZDT, up until 20:00: paused until Fri 08:00 NZDT.
    expect(plan(fixtures.scheduled, JAN_NOW)).toEqual(until('2026-01-15T19:00:00Z'));
});

test('pausePlan: on demand inside scheduled hours pauses until the wake after the next down', () => {
    const onDemand = {...fixtures.scheduled, annotations: {...fixtures.scheduled.annotations, [ANN.fu]: span(JAN_NOW - MIN, JAN_NOW + 2 * HOUR)}};
    expect(plan(onDemand, JAN_NOW)).toEqual(until('2026-01-15T19:00:00Z'));
});

test('pausePlan: on demand outside scheduled hours pauses until the schedule wakes it', () => {
    // Wed 22:00 NZST: paused until Thu 08:00 NZST.
    expect(plan(fixtures.ondemand, JUL_NOW)).toEqual(until('2026-07-15T20:00:00Z'));
});

test('pausePlan: an expired force-uptime does not stop pause', () => {
    const expired = {now: JUL_NOW, annotations: {...fixtures.paused.annotations, [ANN.fu]: span(JUL_NOW - 3 * HOUR, JUL_NOW - HOUR)}};
    expect(plan(expired, JUL_NOW)).toEqual(until('2026-07-15T20:00:00Z'));
});

test('pausePlan: misconfigured and pinned namespaces pause too (pause replaces the force keys)', () => {
    expect(plan(fixtures.misconfigured, JUL_NOW)).toEqual(until('2026-07-15T20:00:00Z'));
    expect(plan(fixtures.pinned, JUL_NOW)).toEqual(until('2026-07-15T20:00:00Z'));
});

test('pausePlan: an always-up schedule has no wake ahead, so the user picks a duration', () => {
    expect(plan({now: JUL_NOW, annotations: {[ANN.enabled]: 'true', [ANN.uptime]: 'Mon-Sun 00:00-24:00 UTC'}}, JUL_NOW)).toEqual({kind: 'duration'});
});

test('pausePlan: an unreadable schedule has no wake ahead either', () => {
    expect(plan({now: JUL_NOW, annotations: {[ANN.enabled]: 'true', [ANN.uptime]: 'weekdays 9 to 5'}}, JUL_NOW)).toEqual({kind: 'duration'});
});

test('pausePlan: a wake under 2 minutes away asks for a duration; the Lua refuses an until under 60s ahead', () => {
    const wake = T('2026-07-15T20:00:00Z'); // Thu 08:00 NZST
    expect(plan(fixtures.paused, wake - 90 * 1000)).toEqual({kind: 'duration'});
    expect(plan(fixtures.paused, wake - 3 * MIN)).toEqual(until('2026-07-15T20:00:00Z'));
});
