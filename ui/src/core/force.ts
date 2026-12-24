import {isUp, nextScheduledDown, nextUptimeStart, parseUptime} from './schedule';

// How a force-uptime or force-downtime value reads. Flags are only present
// where they apply, as the downscaler distinguishes these cases.
interface OtherForce {
    set: boolean;
    raw?: string;
    pinned?: boolean;
    relative?: boolean;
    active?: boolean;
    pending?: boolean;
    expired?: boolean;
    other?: boolean;
    absolute?: false;
    from?: undefined;
    to?: undefined;
}

// An RFC3339 window, "<from> - <to>". Times are epoch milliseconds.
interface AbsoluteForce {
    set: true;
    raw: string;
    absolute: true;
    from: number;
    to: number;
    active: boolean;
    expired: boolean;
    pending: boolean;
    pinned?: undefined;
    relative?: undefined;
    other?: undefined;
}

export type ForceValue = OtherForce | AbsoluteForce;

// A force-uptime / force-downtime value, read the way GoKubeDownscaler reads it: an
// absolute window is active inside it, and before and after it the schedule
// applies; "true" always applies and "false" never does; a relative span is
// evaluated like the schedule.
const RFC3339 = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})';
const ABSOLUTE = new RegExp(`^(${RFC3339}) *- *(${RFC3339})$`);

// A pause or resume someone has set to begin later. A repeating one, such as
// "Sat-Sun 10:00-12:00 UTC", gives the next time it applies.
export interface Planned {
    action: 'pause' | 'resume';
    from: number;
    to: number;
    repeats: boolean;
}

export function plannedOf(action: Planned['action'], f: ForceValue, now: number): Planned | null {
    if (!f.pending) return null;
    if (f.absolute) return {action, from: f.from, to: f.to, repeats: false};
    if (!f.relative) return null; // "false" or "never": it never applies
    const ws = parseUptime(f.raw);
    const from = nextUptimeStart(ws, now);
    const to = from == null ? null : nextScheduledDown(ws, from);
    return from == null || to == null ? null : {action, from, to, repeats: true};
}

export function parseForce(v: string | null | undefined, now: number): ForceValue {
    v = (v || '').trim();
    if (!v) return {set: false};
    const lower = v.toLowerCase();
    if (lower === 'true' || lower === 'always') return {set: true, raw: v, pinned: true, active: true};
    if (lower === 'false' || lower === 'never') return {set: true, raw: v, pinned: true, active: false, pending: true};
    const m = ABSOLUTE.exec(v);
    if (m) {
        const from = Date.parse(m[1]),
            to = Date.parse(m[2]);
        return {set: true, raw: v, absolute: true, from, to, active: from <= now && now < to, expired: to <= now, pending: now < from};
    }
    try {
        const ws = parseUptime(v);
        const active = isUp(ws, now);
        return {set: true, raw: v, pinned: true, relative: true, active, pending: !active};
    } catch {
        return {set: true, raw: v, other: true};
    }
}
