import {isUp, parseUptime} from './schedule';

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

// A force-uptime / force-downtime value, read the way the GoKubeDownscaler fork
// reads it: an absolute window is active inside it and unset once expired (stock
// GoKubeDownscaler instead keeps ignoring the schedule until the annotation is
// removed); "true"/"false" pin it; a relative span is evaluated like the
// schedule; a set value that is not active and not expired makes the downscaler
// ignore the schedule.
const RFC3339 = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})';
const ABSOLUTE = new RegExp(`^(${RFC3339}) *- *(${RFC3339})$`);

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
