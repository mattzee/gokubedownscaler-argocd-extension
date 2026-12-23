import {expect, test} from 'vitest';
import {endOfDay} from '../../src/core/time';
import {JUL_NOW} from '../fixtures';

const T = (s: string) => Date.parse(s);

test("endOfDay: midnight in the schedule's zone, including the 23-hour DST day", () => {
    expect(endOfDay(JUL_NOW, 'Pacific/Auckland')).toBe(T('2026-07-15T12:00:00Z')); // Thu 00:00 NZST
    expect(endOfDay(T('2026-09-26T21:00:00Z'), 'Pacific/Auckland')).toBe(T('2026-09-27T11:00:00Z')); // Mon 00:00 NZDT
});
