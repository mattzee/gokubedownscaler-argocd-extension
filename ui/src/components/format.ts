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
