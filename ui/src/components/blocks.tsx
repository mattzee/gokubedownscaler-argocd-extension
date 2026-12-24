import * as React from 'react';
import {countText, MAX_ROWS, missedLine, moreLine, sortRows, waitingLine, type ServiceRow, type ServiceState} from '../core/services';
import type {ScheduleSource} from '../core/status';
import {runningHours} from '../core/schedule';
import {glyph, interactive} from './parts';
import {C} from './theme';
import type {ExceptionView} from './view';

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
            <span style={{flex: '0 0 28%', display: 'flex', alignItems: 'center', gap: '8px', color: C['text-1']}}>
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
    // A row with nothing to say is left out: the timezone when there are no
    // running hours, or where the schedule is defined when Argo CD can't tell us.
    const rows: [string, string][] = [
        ['RUNNING HOURS', runningHours(uptime)],
        ['TIMEZONE', timezone],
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

// Shown under the schedule only while someone has paused or started it by hand.
export function ExceptionBox({exception, onLink}: {exception: ExceptionView; onLink: (() => void) | null}) {
    return (
        <Box label='Exception to the schedule' style={{borderLeft: '3px solid ' + exception.color}}>
            <SectionLabel>EXCEPTION TO THE SCHEDULE</SectionLabel>
            <div style={{display: 'flex', alignItems: 'center', gap: '8px', fontSize: '18px', fontWeight: 500}}>
                {glyph(exception.icon, exception.color)}
                <span style={{minWidth: 0, overflowWrap: 'anywhere'}}>{exception.title}</span>
            </div>
            <div style={{fontSize: '14px', marginTop: '10px', lineHeight: 1.5}}>{exception.text}</div>
            {exception.link && (
                <div style={{marginTop: '16px', fontSize: '14px'}}>
                    <a className='pz-link' {...interactive(onLink)}>
                        {exception.link}
                    </a>
                </div>
            )}
        </Box>
    );
}
