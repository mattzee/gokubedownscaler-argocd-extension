import {describe, expect, test} from 'vitest';
import {todayBar, todaySegments} from '../../src/core/today';
import {isUp, lastScheduledChange, nextScheduledDown, nextScheduledWake, nextUptimeStart, parseUptime} from '../../src/core/schedule';
import {endOfDay, startOfDay} from '../../src/core/time';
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

describe('lastScheduledChange and the TODAY bar', () => {
    const ws = parseUptime('Mon-Fri 07:00-19:00 Pacific/Auckland');

    test('the last change is the start of the stretch it is in', () => {
        // Wed 15 Jul 2026, 22:00 NZST: paused since 19:00 that evening.
        const at = Date.parse('2026-07-15T10:00:00Z');
        expect(new Date(lastScheduledChange(ws, at) as number).toISOString()).toBe('2026-07-15T07:00:00.000Z');
    });

    test('an always-up schedule has no last change', () => {
        expect(lastScheduledChange(parseUptime('Mon-Sun 00:00-24:00 UTC'), Date.parse('2026-07-15T10:00:00Z'))).toBeNull();
    });

    test('a weekday: paused, on schedule 07:00 to 19:00, paused', () => {
        const now = Date.parse('2026-07-15T01:00:00Z'); // Wed 13:00 NZST
        const start = startOfDay(now, 'Pacific/Auckland');
        const end = endOfDay(now, 'Pacific/Auckland');
        const segs = todaySegments(ws, '', '', start, end, now);
        expect(segs.map(s => s.kind)).toEqual(['paused', 'schedule', 'paused']);
        expect(segs[1].to - segs[1].from).toBe(12 * 3600000);
    });

    test('a daylight-saving day is 25 hours long, not 24', () => {
        // Sun 5 Apr 2026: New Zealand clocks go back an hour.
        const now = Date.parse('2026-04-05T00:00:00Z');
        expect(endOfDay(now, 'Pacific/Auckland') - startOfDay(now, 'Pacific/Auckland')).toBe(25 * 3600000);
    });

    test('a keep-running window shows on demand, laid over the schedule', () => {
        const now = Date.parse('2026-07-15T07:30:00Z'); // Wed 19:30 NZST
        const fu = '2026-07-15T07:00:00Z - 2026-07-15T09:30:00Z';
        const segs = todaySegments(ws, fu, '', startOfDay(now, 'Pacific/Auckland'), endOfDay(now, 'Pacific/Auckland'), now);
        expect(segs.map(s => s.kind)).toEqual(['paused', 'schedule', 'demand', 'paused']);
    });
});

describe("TODAY bar from the viewer's zone", () => {
    const UP = 'Mon-Fri 07:00-19:00 Pacific/Auckland';
    // Wed 15 Jul 2026, 11:00 in Toronto (EDT) and 03:00 Thu in Auckland (NZST).
    const now = Date.parse('2026-07-15T15:00:00Z');

    test('a viewer in Toronto sees their own day, with Auckland running hours moved into it', () => {
        const m = todayBar(UP, '', '', 'America/Toronto', 'Pacific/Auckland', now);
        // Auckland's Wed 07:00-19:00 ends at 03:00 Toronto, and Thu starts at 15:00 Toronto.
        expect(m.segs.map(s => s.kind)).toEqual(['schedule', 'paused', 'schedule']);
        expect(m.labels.map(l => l.text)).toEqual(['00:00', '03:00', '15:00', '24:00']);
        expect(m.summary).toBe('Today: on schedule 00:00 to 03:00, on schedule 15:00 to 24:00');
        expect(m.note).toBe('Times in your zone, EDT. The schedule is set in Pacific/Auckland.');
    });

    test('a viewer in Auckland sees the schedule as written, with no zone note', () => {
        const m = todayBar(UP, '', '', 'Pacific/Auckland', 'Pacific/Auckland', now);
        expect(m.labels.map(l => l.text)).toEqual(['00:00', '07:00', '19:00', '24:00']);
        expect(m.note).toBe('');
    });

    test('a viewer in Vancouver: the same running hours land at different times again', () => {
        const m = todayBar(UP, '', '', 'America/Vancouver', 'Pacific/Auckland', now);
        expect(m.labels.map(l => l.text)).toEqual(['00:00', '12:00', '24:00']);
        expect(m.note).toBe('Times in your zone, PDT. The schedule is set in Pacific/Auckland.');
    });

    test("the viewer's daylight-saving day sets the length, not the schedule's", () => {
        // Sun 1 Nov 2026: Toronto's clocks go back, so its day is 25 hours long.
        const m = todayBar(UP, '', '', 'America/Toronto', 'Pacific/Auckland', Date.parse('2026-11-01T15:00:00Z'));
        expect(m.dayEnd - m.dayStart).toBe(25 * 3600000);
    });
});

describe('TODAY bar labels', () => {
    // Sun 20 Dec 2026, 19:47 NZDT: always running in UTC, paused for two hours.
    const now = Date.parse('2026-12-20T06:47:00Z');
    const fd = '2026-12-20T06:47:00Z - 2026-12-20T08:47:00Z';

    test('a change close to the end of the day keeps its time and drops 24:00', () => {
        const m = todayBar('Mon-Sun 00:00-24:00 UTC', '', fd, 'Pacific/Auckland', 'UTC', now);
        expect(m.labels.map(l => [l.text, l.align])).toEqual([
            ['00:00', 'start'],
            ['19:47', 'middle'],
            ['21:47', 'end']
        ]);
    });

    test('a change close to the start of the day keeps its time and drops 00:00', () => {
        // Wed 15 Jul 2026, running from 01:00 Auckland time.
        const m = todayBar('Mon-Fri 01:00-19:00 Pacific/Auckland', '', '', 'Pacific/Auckland', 'Pacific/Auckland', Date.parse('2026-07-15T03:00:00Z'));
        expect(m.labels.map(l => [l.text, l.align])).toEqual([
            ['01:00', 'start'],
            ['19:00', 'middle'],
            ['24:00', 'end']
        ]);
    });
});
