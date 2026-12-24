import {floorMin, local, MIN, validZone} from './time';

const HORIZON = 8 * 24 * 60 * MIN; // any weekly window repeats within 8 days
const WEEKDAYS: Record<string, number> = {sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6};

// One span of a downscaler/uptime value. Days are 0 (Sunday) to 6; times are
// minutes after local midnight, `to` exclusive (24:00 is 1440).
export interface UptimeWindow {
    dayStart: number;
    dayEnd: number;
    from: number;
    to: number;
    tz: string;
    raw: string;
    // "always" or "never", which have no zone of their own.
    fixed?: boolean;
}

// The downscaler's relative timespan, "Mon-Fri 08:00-20:00 Pacific/Auckland", or
// "always" or "never", comma-separated for several. The downscaler fills in missing
// days or a missing timezone from its own settings, which we can't see, so those
// can't be read here. Neither can its one-off spans between two dates. It answers "when does it next come up" for the
// display, and also sets the `until` that pause-now writes. The downscaler, not
// this parser, decides scaling.
function parseDays(s: string): [number, number] {
    const parts = s.toLowerCase().split('-');
    if (parts.length !== 2 || !(parts[0] in WEEKDAYS) || !(parts[1] in WEEKDAYS)) {
        throw new Error(`bad weekday range "${s}"`);
    }
    return [WEEKDAYS[parts[0]], WEEKDAYS[parts[1]]];
}

function parseHM(s: string): number {
    const m = /^(\d{2}):(\d{2})$/.exec(s);
    if (!m) throw new Error(`bad time "${s}"`);
    const h = +m[1],
        mi = +m[2];
    if (h === 24 && mi === 0) return 24 * 60; // end of day
    if (h > 23 || mi > 59) throw new Error(`time out of range "${s}"`);
    return h * 60 + mi;
}

function parseSpan(s: string): UptimeWindow {
    const all = {dayStart: 0, dayEnd: 6, from: 0, tz: 'UTC', raw: s, fixed: true};
    if (/^(always|true)$/i.test(s)) return {...all, to: 24 * 60};
    if (/^(never|false)$/i.test(s)) return {...all, to: 0};
    const f = s.split(/\s+/);
    if (f.length !== 3) throw new Error(`expected 'Days HH:MM-HH:MM TZ', got "${s}"`);
    const [dayStart, dayEnd] = parseDays(f[0]);
    const clock = f[1].split('-');
    if (clock.length !== 2) throw new Error(`bad clock range "${f[1]}"`);
    if (!validZone(f[2])) throw new Error(`bad timezone "${f[2]}"`);
    return {dayStart, dayEnd, from: parseHM(clock[0]), to: parseHM(clock[1]), tz: f[2], raw: s};
}

// Throws on a value it cannot read; an empty value is an empty schedule.
export function parseUptime(v: string | null | undefined): UptimeWindow[] {
    v = (v || '').trim();
    return v ? v.split(',').map(s => parseSpan(s.trim())) : [];
}

const dayInRange = (d: number, a: number, b: number): boolean => (a <= b ? d >= a && d <= b : d >= a || d <= b); // Fri-Mon wraps

function covers(w: UptimeWindow, ms: number): boolean {
    const l = local(w.tz, ms);
    // Past midnight, "22:00-06:00", the downscaler checks the day it is now.
    const inHours = w.from > w.to ? l.mins >= w.from || l.mins < w.to : l.mins >= w.from && l.mins < w.to;
    return inHours && dayInRange(l.dow, w.dayStart, w.dayEnd);
}

export const isUp = (ws: UptimeWindow[], ms: number): boolean => ws.some(w => covers(w, ms));

// Next instant at or after `from` the schedule has it up (null: never).
export function nextUptimeStart(ws: UptimeWindow[], from: number): number | null {
    if (!ws.length) return null;
    if (isUp(ws, from)) return from;
    for (let t = floorMin(from) + MIN; t < from + HORIZON; t += MIN) if (isUp(ws, t)) return t;
    return null;
}

// Next instant at or after `from` the schedule takes it down (null: always up).
export function nextScheduledDown(ws: UptimeWindow[], from: number): number | null {
    if (!ws.length) return null;
    for (let t = floorMin(from); t < from + HORIZON; t += MIN) if (!isUp(ws, t)) return t;
    return null;
}

// Pause-now's question: paused now, when does the schedule bring it back?
// Null for an always-up schedule (never goes down) and a never-matching one.
export function nextScheduledWake(ws: UptimeWindow[], from: number): number | null {
    if (!ws.length) return null;
    let t = floorMin(from);
    const limit = from + HORIZON;
    while (t < limit && isUp(ws, t)) t += MIN;
    if (t >= limit) return null;
    for (; t < limit; t += MIN) if (isUp(ws, t)) return t;
    return null;
}

// When the schedule last changed state at or before `at`: the first minute of
// the stretch `at` is in. Null for an empty schedule, or one that hasn't
// changed within the horizon (always up, or never up).
export function lastScheduledChange(ws: UptimeWindow[], at: number): number | null {
    if (!ws.length) return null;
    const up = isUp(ws, at);
    let t = floorMin(at);
    for (const limit = at - HORIZON; t > limit; t -= MIN) if (isUp(ws, t - MIN) !== up) return t;
    return null;
}

// Running hours of "never": it only runs when someone resumes it.
export const neverUp = (ws: UptimeWindow[]): boolean => ws.length > 0 && ws.every(w => w.fixed && w.to === 0);

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const clock = (mins: number): string => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

// The running hours in plain words: "Every day, all day", "Mon-Fri 07:00-19:00".
// The zone is left out, because it has a row of its own, unless the spans are in
// different zones. A value this parser can't read is shown as it is written.
export function runningHours(uptime: string): string {
    let ws: UptimeWindow[];
    try {
        ws = parseUptime(uptime);
    } catch {
        return uptime;
    }
    if (!ws.length) return 'Not set on this namespace';
    if (neverUp(ws)) return 'None, only on demand';
    const oneZone = ws.every(w => w.tz === ws[0].tz);
    return ws
        .map(w => {
            const everyDay = [0, 1, 2, 3, 4, 5, 6].every(d => dayInRange(d, w.dayStart, w.dayEnd));
            const days = everyDay ? 'Every day' : w.dayStart === w.dayEnd ? DAY_NAMES[w.dayStart] : `${DAY_NAMES[w.dayStart]}-${DAY_NAMES[w.dayEnd]}`;
            const hours = w.from === 0 && w.to === 24 * 60 ? ', all day' : ` ${clock(w.from)}-${clock(w.to)}`;
            return days + hours + (oneZone ? '' : ` ${w.tz}`);
        })
        .join('; ');
}
