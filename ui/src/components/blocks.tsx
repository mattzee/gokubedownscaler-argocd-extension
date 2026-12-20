import * as React from 'react';
import {countText, MAX_ROWS, missedLine, moreLine, sortRows, waitingLine, type ServiceRow, type ServiceState} from '../core/services';
import {viewerZone} from '../core/time';
import type {ScheduleSource} from '../core/status';
import {todayBar, type Kind} from '../core/today';
import {glyph, interactive} from './parts';
import {C} from './theme';

// A white box: Argo's background-2, 30px padding, 4px radius.
export function Box({children, label, style}: {children: React.ReactNode; label?: string; style?: React.CSSProperties}) {
    return (
        <section
            aria-label={label}
            style={
                Object.assign(
                    {background: C['bg-2'], color: C['text-1'], borderRadius: '4px', boxShadow: '1px 2px 3px rgba(0,0,0,.1)', padding: '30px', boxSizing: 'border-box'},
                    style || null
                ) as React.CSSProperties
            }>
            {children}
        </section>
    );
}

export const sectionLabel: React.CSSProperties = {fontSize: '12px', fontWeight: 600, textTransform: 'uppercase', color: C.label, letterSpacing: '.02em', marginBottom: '16px'};

export function SectionLabel({children}: {children: React.ReactNode}) {
    return <div style={sectionLabel}>{children}</div>;
}

// A label and value on one line, with a rule under it.
export function DetailRow({k, v, last}: {k: string; v: React.ReactNode; last?: boolean}) {
    return (
        <div style={{display: 'flex', alignItems: 'baseline', gap: '16px', padding: '12px 0', borderBottom: last ? 'none' : '1px solid ' + C.border, fontSize: '13px'}}>
            <span style={{flex: '0 0 38%', color: C.label, textTransform: 'uppercase', fontSize: '12px', fontWeight: 500}}>{k}</span>
            <span style={{flex: 1, color: C['text-2'], minWidth: 0}}>{v}</span>
        </div>
    );
}

const STATE: Record<ServiceState, {word: string; icon: string; color: string}> = {
    stopping: {word: 'Stopping', icon: 'fa-arrows-rotate pause-spin', color: C.running},
    starting: {word: 'Starting', icon: 'fa-arrows-rotate pause-spin', color: C.running},
    running: {word: 'Running', icon: 'fa-circle-check', color: C.success},
    paused: {word: 'Paused', icon: 'fa-pause-circle', color: C.paused},
    waiting: {word: 'Waiting', icon: 'fa-hourglass-half', color: C.failed}
};

function Row({r, now, last}: {r: ServiceRow; now: number; last: boolean}) {
    const s = STATE[r.state];
    return (
        <li style={{display: 'flex', alignItems: 'center', gap: '16px', padding: '12px 0', borderBottom: last ? 'none' : '1px solid ' + C.border, fontSize: '13px'}}>
            <span style={{flex: '0 0 28%', display: 'flex', alignItems: 'center', gap: '8px', color: s.color}}>
                {glyph(s.icon, s.color)}
                <span>{s.word}</span>
            </span>
            <span style={{flex: 1, minWidth: 0}}>
                <span style={{color: C['text-2']}}>{r.name}</span> <span style={{color: C.label}}>({r.type})</span>
                {r.state === 'waiting' && r.waitingSince != null && <div style={{color: C['text-1'], marginTop: '4px', lineHeight: 1.5}}>{waitingLine(r.waitingSince, now)}</div>}
            </span>
            <span style={{flex: '0 0 auto', color: C['text-1'], whiteSpace: 'nowrap'}}>{countText(r)}</span>
        </li>
    );
}

// The SERVICES box: changing and stuck services first, at most six rows
// until "Show all".
export function ServicesBox({rows, now, missed}: {rows: ServiceRow[]; now: number; missed?: number}) {
    const [all, setAll] = React.useState(false);
    const sorted = sortRows(rows);
    const shown = all ? sorted : sorted.slice(0, MAX_ROWS);
    const rest = sorted.slice(shown.length);
    return (
        <Box label='Services'>
            <SectionLabel>SERVICES</SectionLabel>
            <ul aria-live='polite' style={{listStyle: 'none', margin: 0, padding: 0}}>
                {shown.map((r, i) => (
                    <Row key={r.key} r={r} now={now} last={i === shown.length - 1} />
                ))}
            </ul>
            {rest.length > 0 && (
                <div style={{marginTop: '14px', fontSize: '13px', color: C['text-1']}}>
                    {moreLine(rest)}{' '}
                    <a className='pz-link' {...interactive(() => setAll(true))}>
                        Show all ›
                    </a>
                </div>
            )}
            {missed ? <div style={{marginTop: '14px', fontSize: '13px', color: C['text-1']}}>{missedLine(missed)}</div> : null}
            <div style={{marginTop: '14px', fontSize: '12px', color: C.label}}>Updates every 5 seconds.</div>
        </Box>
    );
}

export interface ScheduleProps {
    uptime: string;
    source: ScheduleSource;
    timezone: string;
    nextChange: string;
    lastChange?: string;
}

const DEFINED_IN: Record<ScheduleSource, string> = {'git': 'Git (read only here)', 'cluster': 'The cluster, not Git', '': ''};

export function ScheduleRows({uptime, source, timezone, nextChange, lastChange}: ScheduleProps) {
    // When Argo CD can't say where the schedule comes from, the row is left out.
    const rows: [string, string][] = [
        ['RUNNING HOURS', uptime || 'None'],
        ['TIMEZONE', timezone || 'None'],
        ['NEXT CHANGE', nextChange || 'None'],
        ['LAST CHANGE', lastChange || ''],
        ['DEFINED IN', DEFINED_IN[source]]
    ].filter((r): r is [string, string] => !!r[1]);
    return (
        <>
            {rows.map(([k, v], i) => (
                <DetailRow key={k} k={k} v={v} last={i === rows.length - 1} />
            ))}
        </>
    );
}

export function ScheduleBox(props: ScheduleProps) {
    return (
        <Box label='Schedule'>
            <SectionLabel>SCHEDULE</SectionLabel>
            <ScheduleRows {...props} />
        </Box>
    );
}

const KIND_COLOR: Record<Kind, string> = {schedule: C.success, demand: C.running, paused: C.track};
const KIND_WORD: Record<Kind, string> = {schedule: 'on schedule', demand: 'on demand', paused: 'paused'};

// The TODAY bar: the viewer's own day, coloured by why it runs, with a marker
// for now. The model (core/today.ts) works out the day, segments and labels.
export function TodayBar({uptime, timezone, forceUptime, forceDowntime, now}: {uptime: string; timezone: string; forceUptime: string; forceDowntime: string; now: number}) {
    const tz = viewerZone();
    // Recomputed per minute, not per render: it samples every minute of the day.
    const minute = Math.floor(now / 60000);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- now is covered by minute
    const m = React.useMemo(() => todayBar(uptime, forceUptime, forceDowntime, tz, timezone, now), [uptime, forceUptime, forceDowntime, tz, timezone, minute]);
    const {dayStart, dayEnd, segs} = m;
    const span = dayEnd - dayStart;
    const pct = (t: number) => `${((100 * (t - dayStart)) / span).toFixed(3)}%`;
    return (
        <Box label='Today'>
            <SectionLabel>TODAY</SectionLabel>
            {m.note && <div style={{fontSize: '12px', color: C['text-1'], marginTop: '-8px', marginBottom: '12px'}}>{m.note}</div>}
            <div role='img' aria-label={m.summary} style={{position: 'relative', height: '22px', borderRadius: '4px', overflow: 'hidden', background: C.track}}>
                {segs
                    .filter(s => s.kind !== 'paused')
                    .map(s => (
                        <div
                            key={s.from}
                            style={{
                                position: 'absolute',
                                top: 0,
                                bottom: 0,
                                left: pct(s.from),
                                width: `${((100 * (s.to - s.from)) / span).toFixed(3)}%`,
                                background: KIND_COLOR[s.kind]
                            }}
                        />
                    ))}
                {now >= dayStart && now < dayEnd && (
                    <div
                        style={{
                            position: 'absolute',
                            top: 0,
                            bottom: 0,
                            left: pct(now),
                            width: '2px',
                            marginLeft: '-1px',
                            background: C['text-2'],
                            boxShadow: '0 0 0 1px ' + C['bg-2']
                        }}
                    />
                )}
            </div>
            <div aria-hidden='true' style={{position: 'relative', height: '18px', marginTop: '8px', fontSize: '12px', color: C.label}}>
                {m.labels.map(({at: t, text, align}) => (
                    <span
                        key={t}
                        style={
                            Object.assign(
                                {position: 'absolute', whiteSpace: 'nowrap'},
                                align === 'start' ? {left: 0} : align === 'end' ? {right: 0} : {left: pct(t), transform: 'translateX(-50%)'}
                            ) as React.CSSProperties
                        }>
                        {text}
                    </span>
                ))}
            </div>
            <div aria-hidden='true' style={{display: 'flex', flexWrap: 'wrap', gap: '14px', marginTop: '14px', fontSize: '12px', color: C['text-1']}}>
                {(['schedule', 'demand', 'paused'] as Kind[]).map(k => (
                    <span key={k} style={{display: 'flex', alignItems: 'center', gap: '6px'}}>
                        <span
                            style={{
                                width: '10px',
                                height: '10px',
                                borderRadius: '2px',
                                background: KIND_COLOR[k],
                                boxShadow: k === 'paused' ? 'inset 0 0 0 1px ' + C.border : 'none'
                            }}
                        />
                        {KIND_WORD[k].charAt(0).toUpperCase() + KIND_WORD[k].slice(1)}
                    </span>
                ))}
            </div>
        </Box>
    );
}
