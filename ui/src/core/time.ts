export const MIN = 60000;

// Zone offsets, in minutes east of UTC. Intl is the only timezone database a
// browser has; asking it once per 15-minute bucket keeps a minute-by-minute scan
// of 8 days cheap, and is exact because every zone's transitions fall on a
// quarter hour.
const partsFmt: Record<string, Intl.DateTimeFormat> = {};
const offsets: Record<string, number> = {};
let offsetCount = 0;

export function offsetMin(tz: string, ms: number): number {
    const bucket = Math.floor(ms / (15 * MIN));
    const key = tz + '|' + bucket;
    if (key in offsets) return offsets[key];
    if (++offsetCount > 20000) {
        for (const k in offsets) delete offsets[k];
        offsetCount = 1;
    }
    const f =
        partsFmt[tz] ||
        (partsFmt[tz] = new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            hourCycle: 'h23',
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            second: 'numeric'
        }));
    const t = bucket * 15 * MIN;
    const p: Record<string, string> = {};
    f.formatToParts(new Date(t)).forEach(x => {
        p[x.type] = x.value;
    });
    const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return (offsets[key] = Math.round((wall - t) / MIN));
}

export interface LocalTime {
    y: number;
    mo: number;
    d: number;
    dow: number;
    mins: number;
}

// Wall-clock fields of an instant in a zone.
export function local(tz: string, ms: number): LocalTime {
    const d = new Date(ms + offsetMin(tz, ms) * MIN);
    return {y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay(), mins: d.getUTCHours() * 60 + d.getUTCMinutes()};
}

// The instant a wall-clock time in a zone happens (two passes settle DST).
export function zonedTime(tz: string, y: number, mo: number, d: number, h?: number, mi?: number): number {
    const wall = Date.UTC(y, mo, d, h || 0, mi || 0);
    let t = wall - offsetMin(tz, wall) * MIN;
    t = wall - offsetMin(tz, t) * MIN;
    return t;
}

export function validZone(tz: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', {timeZone: tz});
        return true;
    } catch {
        return false;
    }
}

export const viewerZone = (): string => {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
        return 'UTC';
    }
};

// Midnight at the end of today in a zone: the End of day preset.
export function endOfDay(now: number, tz: string): number {
    const l = local(tz, now);
    return zonedTime(tz, l.y, l.mo, l.d + 1, 0, 0);
}

// Local midnight at the start of the day `now` is in, in zone tz.
export function startOfDay(now: number, tz: string): number {
    const l = local(tz, now);
    return zonedTime(tz, l.y, l.mo, l.d, 0, 0);
}

export const floorMin = (ms: number): number => Math.floor(ms / MIN) * MIN;

// RFC3339 in UTC, without milliseconds: the form the Lua actions and the
// downscaler write.
export const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.000Z$/, 'Z');
