import {parseForce} from './force';
import {daySpans, parseUptime, type UptimeWindow} from './schedule';
import {endOfDay, local, startOfDay} from './time';

// What the TODAY bar draws: each stretch of the day and why it runs.
export type Kind = 'schedule' | 'demand' | 'paused';
export interface Seg {
    from: number;
    to: number;
    kind: Kind;
}

// Today's segments: the schedule, with keep-running and pause windows laid
// over it.
export function todaySegments(ws: UptimeWindow[], forceUptime: string, forceDowntime: string, dayStart: number, dayEnd: number, now: number): Seg[] {
    const segs: Seg[] = daySpans(ws, dayStart, dayEnd).map(s => ({from: s.from, to: s.to, kind: s.up ? 'schedule' : 'paused'}));
    const lay = (from: number, to: number, kind: Kind) => {
        from = Math.max(from, dayStart);
        to = Math.min(to, dayEnd);
        if (from >= to) return;
        const out: Seg[] = [];
        segs.forEach(s => {
            if (s.to <= from || s.from >= to) out.push(s);
            else {
                if (s.from < from) out.push({from: s.from, to: from, kind: s.kind});
                if (s.to > to) out.push({from: to, to: s.to, kind: s.kind});
            }
        });
        out.push({from, to, kind});
        out.sort((a, b) => a.from - b.from);
        segs.length = 0;
        out.forEach(s => {
            const last = segs[segs.length - 1];
            if (last && last.kind === s.kind && last.to === s.from) last.to = s.to;
            else segs.push(s);
        });
    };
    const fu = parseForce(forceUptime, now);
    const fd = parseForce(forceDowntime, now);
    if (fu.absolute) lay(fu.from, fu.to, 'demand');
    if (fd.absolute) lay(fd.from, fd.to, 'paused');
    // An open-ended pause: we know it holds from now on, not when it began.
    else if (fd.pinned && fd.active && !fd.relative) lay(now, dayEnd, 'paused');
    return segs;
}

export interface TodayLabel {
    at: number;
    text: string;
    // How the label sits on its time: 'start' and 'end' hold it inside the bar's
    // edges, 'middle' centres it.
    align: 'start' | 'middle' | 'end';
}

export interface TodayBarModel {
    dayStart: number;
    dayEnd: number;
    segs: Seg[];
    // Times under the bar, in the viewer's zone.
    labels: TodayLabel[];
    // "Times in your zone, EST. The schedule is set in Pacific/Auckland.", or ''
    // when the viewer is in the schedule's zone.
    note: string;
    // The bar read aloud: "Today: on schedule 13:00 to 24:00".
    summary: string;
}

// Smallest gaps between labels, as a share of the bar. A five-character label
// at 12px is about 32px; on a 500px bar, 8% leaves room for two centred labels
// and 12% for a centred one beside one held inside an edge.
const LABEL_GAP = 0.08;
const EDGE_GAP = 0.12;

const WORD: Record<Kind, string> = {schedule: 'on schedule', demand: 'on demand', paused: 'paused'};

// The locale whose short zone names people in that region use: NZST in
// New Zealand, EDT in North America, BST in the UK, AEST in Australia.
// Elsewhere Intl falls back to an offset such as GMT+9.
const zoneLocale = (tz: string): string =>
    /^(Pacific\/Auckland|Pacific\/Chatham|NZ)/.test(tz) ? 'en-NZ' : /^Europe\//.test(tz) ? 'en-GB' : /^Australia\//.test(tz) ? 'en-AU' : 'en-US';

// The short name of a zone at an instant, such as NZDT or EST.
export function zoneName(tz: string, ms: number): string {
    try {
        const part = new Intl.DateTimeFormat(zoneLocale(tz), {timeZone: tz, timeZoneName: 'short'}).formatToParts(new Date(ms)).find(x => x.type === 'timeZoneName');
        return part ? part.value : tz;
    } catch {
        return tz;
    }
}

const hhmm = (tz: string, ms: number, dayEnd: number): string => {
    if (ms >= dayEnd) return '24:00';
    const m = local(tz, ms).mins;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

// Everything the TODAY bar draws. The day is the viewer's own, in their zone,
// so someone in Canada sees when it runs during their day; whether it runs is
// still worked out from the schedule, in the schedule's zone. On a
// daylight-saving day the day is 23 or 25 hours long.
export function todayBar(uptime: string, forceUptime: string, forceDowntime: string, viewerTz: string, scheduleTz: string, now: number): TodayBarModel {
    let ws: UptimeWindow[] = [];
    try {
        ws = parseUptime(uptime);
    } catch {
        // An unreadable schedule draws as paused all day; the status box says why.
    }
    const dayStart = startOfDay(now, viewerTz);
    const dayEnd = endOfDay(now, viewerTz);
    const span = dayEnd - dayStart;
    const segs = todaySegments(ws, forceUptime, forceDowntime, dayStart, dayEnd, now);
    // Labels at the day's ends and where the running changes. A label at an end
    // sits inside the edge, so it takes a whole label width on one side, where a
    // centred one takes half: next to an end the gap must be wider. When a change
    // crowds an end, the change wins, because it says more than "midnight".
    const changes = segs.map(s => s.from).filter(t => t > dayStart && t < dayEnd);
    const mid: number[] = [];
    changes.forEach(t => {
        const prev = mid[mid.length - 1];
        if (prev === undefined || (t - prev) / span >= LABEL_GAP) mid.push(t);
    });
    const nearStart = mid.length > 0 && (mid[0] - dayStart) / span < EDGE_GAP;
    const nearEnd = mid.length > 0 && (dayEnd - mid[mid.length - 1]) / span < EDGE_GAP;
    const labels: TodayLabel[] = [];
    if (!nearStart) labels.push({at: dayStart, text: hhmm(viewerTz, dayStart, dayEnd), align: 'start'});
    mid.forEach((t, i) =>
        labels.push({
            at: t,
            text: hhmm(viewerTz, t, dayEnd),
            align: i === 0 && nearStart ? 'start' : i === mid.length - 1 && nearEnd ? 'end' : 'middle'
        })
    );
    if (!nearEnd) labels.push({at: dayEnd, text: hhmm(viewerTz, dayEnd, dayEnd), align: 'end'});
    const running = segs.filter(s => s.kind !== 'paused');
    const other = !!scheduleTz && zoneName(scheduleTz, now) !== zoneName(viewerTz, now);
    return {
        dayStart,
        dayEnd,
        segs,
        labels,
        note: other ? `Times in your zone, ${zoneName(viewerTz, now)}. The schedule is set in ${scheduleTz}.` : '',
        summary: running.length
            ? 'Today: ' + running.map(s => `${WORD[s.kind]} ${hhmm(viewerTz, s.from, dayEnd)} to ${hhmm(viewerTz, s.to, dayEnd)}`).join(', ')
            : 'Today: paused all day'
    };
}
