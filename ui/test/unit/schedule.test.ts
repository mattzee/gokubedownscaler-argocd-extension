import {describe, expect, test} from 'vitest';
import {isUp, nextScheduledDown, nextScheduledWake, nextUptimeStart, parseUptime} from '../../src/core/schedule';
import {JUL_NOW} from '../fixtures';

const T = (s: string) => Date.parse(s);

describe('schedule', () => {
    test('parseUptime: days, clock and zone', () => {
        expect(parseUptime('Mon-Fri 08:00-20:00 UTC')).toEqual([{dayStart: 1, dayEnd: 5, from: 480, to: 1200, tz: 'UTC', raw: 'Mon-Fri 08:00-20:00 UTC'}]);
    });

    test.each(['Mon-Fri 08:00-20:00', 'Xxx 08:00-20:00 UTC', 'Mon 25:00-26:00 UTC', 'Mon 08:00 UTC', 'Mon 08:00-20:00 Not/AZone'])(
        'parseUptime: rejects what the downscaler would reject: %s',
        bad => {
            expect(() => parseUptime(bad)).toThrow();
        }
    );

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
        // Parked on Saturday in NZST, wakes Monday 09:00 NZDT = Sunday 20:00 UTC.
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
