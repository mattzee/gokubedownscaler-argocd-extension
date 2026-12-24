import {describe, expect, test} from 'vitest';
import {isUp, lastScheduledChange, nextScheduledDown, nextScheduledWake, nextUptimeStart, parseUptime, runningHours} from '../../src/core/schedule';
import {endOfDay} from '../../src/core/time';
import {JUL_NOW} from '../fixtures';

const T = (s: string) => Date.parse(s);

describe('schedule', () => {
    test('parseUptime: days, clock and zone', () => {
        expect(parseUptime('Mon-Fri 08:00-20:00 UTC')).toEqual([{dayStart: 1, dayEnd: 5, from: 480, to: 1200, tz: 'UTC', raw: 'Mon-Fri 08:00-20:00 UTC'}]);
    });

    test.each([
        'Mon-Fri 08:00-20:00',
        '08:00-20:00 UTC',
        'Sat 09:00-12:00 UTC',
        'Mon-Fri 8:00-20:00 UTC',
        'Xxx 08:00-20:00 UTC',
        'Mon 25:00-26:00 UTC',
        'Mon 08:00 UTC',
        'Mon 08:00-20:00 Not/AZone'
    ])('parseUptime: rejects what the downscaler rejects, or fills in from settings hidden from us: %s', bad => {
        expect(() => parseUptime(bad)).toThrow();
    });

    test.each([
        ['2026-09-14T09:00:00Z', true],
        ['2026-09-14T07:59:00Z', false],
        ['2026-09-14T20:00:00Z', false],
        ['2026-09-13T12:00:00Z', false]
    ])('isUp: inside, before open, at close (exclusive), weekend: %s', (when, want) => {
        expect(isUp(parseUptime('Mon-Fri 08:00-20:00 UTC'), T(when))).toBe(want);
    });

    test('isUp: 00:00-24:00 every day is always up', () => {
        expect(isUp(parseUptime('Mon-Sun 00:00-24:00 Pacific/Auckland'), JUL_NOW)).toBe(true);
    });

    test.each([
        ['2026-09-14T23:00:00Z', true], // Mon 23:00
        ['2026-09-15T05:59:00Z', true],
        ['2026-09-15T06:00:00Z', false],
        ['2026-09-14T03:00:00Z', true], // Mon 03:00: the downscaler checks today's day, not last night's
        ['2026-09-19T03:00:00Z', false] // Sat 03:00
    ])('isUp: overnight hours run past midnight, as in the downscaler: %s', (when, want) => {
        expect(isUp(parseUptime('Mon-Fri 22:00-06:00 UTC'), T(when))).toBe(want);
    });

    test('overnight hours: the next pause and start', () => {
        const ws = parseUptime('Mon-Sun 22:00-06:00 UTC');
        expect(nextScheduledDown(ws, T('2026-09-14T23:00:00Z'))).toBe(T('2026-09-15T06:00:00Z'));
        expect(nextUptimeStart(ws, T('2026-09-14T12:00:00Z'))).toBe(T('2026-09-14T22:00:00Z'));
    });

    test('always and never, in any case, and their other names', () => {
        for (const v of ['always', 'Always', 'true']) expect(isUp(parseUptime(v), JUL_NOW)).toBe(true);
        for (const v of ['never', 'Never', 'false']) {
            expect(isUp(parseUptime(v), JUL_NOW)).toBe(false);
            expect(nextUptimeStart(parseUptime(v), JUL_NOW)).toBe(null);
        }
    });

    test('nextUptimeStart: Saturday → Monday 08:00; inside the window → now', () => {
        const ws = parseUptime('Mon-Fri 08:00-20:00 UTC');
        expect(nextUptimeStart(ws, T('2026-09-12T12:00:00Z'))).toBe(T('2026-09-14T08:00:00Z'));
        expect(nextUptimeStart(ws, T('2026-09-14T10:00:00Z'))).toBe(T('2026-09-14T10:00:00Z'));
    });

    test('nextUptimeStart: an empty schedule never comes up', () => {
        expect(nextUptimeStart([], JUL_NOW)).toBe(null);
    });

    test('NZ daylight time: wall-clock windows hold across the September change', () => {
        // NZ moves to NZDT on 2026-09-27, 02:00 → 03:00. 10:00 NZDT that Sunday is 21:00 UTC Saturday.
        expect(isUp(parseUptime('Mon-Sun 09:00-17:00 Pacific/Auckland'), T('2026-09-26T21:00:00Z'))).toBe(true);
        // Paused on Saturday in NZST, wakes Monday 09:00 NZDT = Sunday 20:00 UTC.
        expect(nextUptimeStart(parseUptime('Mon-Fri 09:00-17:00 Pacific/Auckland'), T('2026-09-26T00:00:00Z'))).toBe(T('2026-09-27T20:00:00Z'));
    });

    test('nextScheduledDown / nextScheduledWake: weekday close, weekend wake, always-up has neither', () => {
        const ws = parseUptime('Mon-Fri 08:00-20:00 Pacific/Auckland');
        // Fri 17 Jul 2026 10:00 NZST: down Fri 20:00, wakes Mon 08:00.
        const fri = T('2026-07-16T22:00:00Z');
        expect(nextScheduledDown(ws, fri)).toBe(T('2026-07-17T08:00:00Z'));
        expect(nextScheduledWake(ws, fri)).toBe(T('2026-07-19T20:00:00Z'));
        expect(nextScheduledWake(parseUptime('Mon-Sun 00:00-24:00 UTC'), fri)).toBe(null);
    });
});

describe('lastScheduledChange', () => {
    const ws = parseUptime('Mon-Fri 07:00-19:00 Pacific/Auckland');

    test('the last change is the start of the stretch it is in', () => {
        // Wed 15 Jul 2026, 22:00 NZST: paused since 19:00 that evening.
        const at = Date.parse('2026-07-15T10:00:00Z');
        expect(new Date(lastScheduledChange(ws, at) as number).toISOString()).toBe('2026-07-15T07:00:00.000Z');
    });

    test('an always-up schedule has no last change', () => {
        expect(lastScheduledChange(parseUptime('Mon-Sun 00:00-24:00 UTC'), Date.parse('2026-07-15T10:00:00Z'))).toBeNull();
    });

    test('a daylight-saving day is 25 hours long, not 24', () => {
        // Sun 5 Apr 2026: New Zealand clocks go back an hour, so midnight to midnight is 25 hours.
        expect(endOfDay(Date.parse('2026-04-05T00:00:00Z'), 'Pacific/Auckland') - endOfDay(Date.parse('2026-04-04T00:00:00Z'), 'Pacific/Auckland')).toBe(25 * 3600000);
    });
});

describe('running hours in plain words', () => {
    test.each([
        ['Mon-Sun 00:00-24:00 UTC', 'Every day, all day'],
        ['Sat-Fri 00:00-24:00 UTC', 'Every day, all day'],
        ['Mon-Fri 07:00-19:00 Pacific/Auckland', 'Mon-Fri 07:00-19:00'],
        ['mon-fri 07:00-19:00 UTC', 'Mon-Fri 07:00-19:00'],
        ['Mon-Fri 00:00-24:00 UTC', 'Mon-Fri, all day'],
        ['Mon-Sun 08:00-24:00 UTC', 'Every day 08:00-24:00'],
        ['Sat-Sat 09:00-12:00 UTC', 'Sat 09:00-12:00'],
        ['Mon-Fri 22:00-06:00 UTC', 'Mon-Fri 22:00-06:00'],
        ['always', 'Every day, all day'],
        ['never', 'None, only on demand'],
        ['Mon-Fri 07:00-19:00 UTC, Sat-Sat 09:00-12:00 UTC', 'Mon-Fri 07:00-19:00; Sat 09:00-12:00'],
        ['Mon-Fri 07:00-19:00 UTC, Sat-Sat 09:00-12:00 Asia/Tokyo', 'Mon-Fri 07:00-19:00 UTC; Sat 09:00-12:00 Asia/Tokyo'],
        ['', 'Not set on this namespace'],
        ['weekdays', 'weekdays']
    ])('%s', (uptime, want) => {
        expect(runningHours(uptime)).toBe(want);
    });
});
