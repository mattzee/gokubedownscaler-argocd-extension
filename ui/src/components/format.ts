// Times are formatted with Intl: Argo exposes plain moment (window.Moment, no
// timezone data), and Intl can render either the viewer's zone or the
// schedule's zone with an explicit zone label.

interface FmtOptions {
    withDay?: boolean;
    tz?: string;
    locale?: string;
}

function fmt(rfc3339: string, opts?: FmtOptions): string {
    opts = opts || {};
    if (!rfc3339) return '';
    const d = new Date(rfc3339);
    if (isNaN(d.getTime())) return rfc3339;
    const o: Intl.DateTimeFormatOptions = {hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short'};
    if (opts.withDay) o.weekday = 'short';
    if (opts.tz) o.timeZone = opts.tz;
    try {
        return new Intl.DateTimeFormat(opts.locale, o).format(d);
    } catch {
        // A zone Intl does not know: fall back to the viewer's zone.
        delete o.timeZone;
        return new Intl.DateTimeFormat(undefined, o).format(d);
    }
}

// The locale that yields NZDT/NZST for New Zealand zones; otherwise Intl picks
// the viewer's locale.
const zoneLocale = (tz: string): string | undefined => (tz && tz.indexOf('Pacific/Auckland') >= 0 ? 'en-NZ' : undefined);

// An instant rendered in the schedule's zone. With no zone, it renders in the
// viewer's zone, still labelled.
export const schedTime = (t: string, tz: string): string => fmt(t, {tz: tz, locale: zoneLocale(tz)});
export const schedDay = (t: string, tz: string): string => fmt(t, {withDay: true, tz: tz, locale: zoneLocale(tz)});

// How long ago, for sentences: "40 seconds ago", "9 minutes ago", "3 hours ago".
// Empty for a missing or future time.
export function ago(rfc3339: string, now: number, short?: boolean): string {
    const t = rfc3339 ? Date.parse(rfc3339) : NaN;
    if (isNaN(t) || t > now + 5000) return '';
    const s = Math.max(0, Math.floor((now - t) / 1000));
    const unit = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many} ago`;
    if (s < 60) return short ? 'just now' : s < 10 ? 'a few seconds ago' : unit(s, 'second', 'seconds');
    const m = Math.floor(s / 60);
    if (m < 60) return short ? `${m} min ago` : unit(m, 'minute', 'minutes');
    const h = Math.floor(m / 60);
    if (h < 48) return unit(h, 'hour', 'hours');
    return unit(Math.floor(h / 24), 'day', 'days');
}
