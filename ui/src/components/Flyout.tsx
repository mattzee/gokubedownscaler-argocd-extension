import * as React from 'react';
import {doClear, doPark, doStart} from '../api/status';
import {useParking} from '../state/useParking';
import type {FlyoutProps} from '../types/extensions';
import {DUR_CODE, DURATIONS, INDEFINITELY, UNTIL_WAKE} from './durations';
import {FONT, glyph, interactive, NoticeBanner} from './parts';
import {view} from './view';

const sectionTitle: React.CSSProperties = {fontSize: '12.5px', fontWeight: 600, color: '#6D7F8B', letterSpacing: '.03em', marginBottom: '13px'};

function ScheduleRow({k, v, last}: {k: string; v: string; last?: boolean}) {
    return (
        <div
            style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '13.5px',
                color: '#495763',
                lineHeight: '36px',
                borderBottom: last ? 'none' : '1px solid #EDF1F3'
            }}>
            <span style={{color: '#8FA4B1'}}>{k}</span>
            <span style={{fontWeight: 500}}>{v}</span>
        </div>
    );
}

// The 640px flyout: the full state and the on-demand controls.
export function Flyout({application}: FlyoutProps) {
    const {status, error, busy, notice, act} = useParking(application);
    const [chosen, setChosen] = React.useState('2h');
    // How park should end; until chosen, the phase's default.
    const [parkChoice, setParkChoice] = React.useState<string | null>(null);

    if (!status) {
        return <div style={{fontFamily: FONT, padding: '30px', color: '#8FA4B1'}}>{error || 'Loading…'}</div>;
    }
    const p = view(status);
    const park = parkChoice && p.parkOptions.includes(parkChoice) ? parkChoice : p.parkDefault;
    const parkLabel = (choice: string) =>
        (choice === UNTIL_WAKE
            ? 'PARK UNTIL IT WAKES'
            : choice === INDEFINITELY
              ? 'PARK INDEFINITELY'
              : choice === 'End of day'
                ? 'PARK UNTIL END OF DAY'
                : `PARK FOR ${choice}`
        ).toUpperCase();

    const runPrimary = () => {
        if (p.primary === 'start') act((a, s) => doStart(a, s, DUR_CODE[chosen] || '1h'), 'start');
        else if (p.primary === 'park') act((a, s) => doPark(a, s, DUR_CODE[park] || 'wake'), 'park');
        // Clearing a misconfigured or pinned namespace removes both force keys.
        else if (p.primary === 'clear') act(doClear, 'clear');
    };

    const presetPill = (label: string, selected: string, select: (label: string) => void) => {
        const active = label === selected;
        return (
            <div
                key={label}
                {...interactive(() => select(label), {role: 'radio', selected: active})}
                style={{
                    cursor: 'pointer',
                    flex: label.length > 3 ? 1.6 : 1,
                    textAlign: 'center',
                    fontSize: '14px',
                    fontWeight: 500,
                    lineHeight: '38px',
                    borderRadius: '20px',
                    transition: 'all .15s',
                    color: active ? '#fff' : '#00A2B3',
                    background: active ? '#00A2B3' : 'transparent',
                    boxShadow: active ? 'none' : 'inset 0 0 0 1px #1FBDD0'
                }}>
                {label}
            </div>
        );
    };

    return (
        <div
            style={{
                fontFamily: FONT,
                width: '640px',
                maxWidth: '100%',
                background: '#fff',
                display: 'flex',
                flexDirection: 'column',
                height: '100%',
                color: '#434C57'
            }}>
            {/* header */}
            <div
                style={{
                    height: '56px',
                    padding: '0 30px',
                    background: '#EDF1F3',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexShrink: 0
                }}>
                <div style={{fontSize: '15px', fontWeight: 600, letterSpacing: '.03em', color: '#495763'}}>ENVIRONMENT PARKING</div>
            </div>
            {/* body */}
            <div
                style={{
                    flex: 1,
                    padding: '30px',
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '26px'
                }}>
                <NoticeBanner notice={notice} />
                {/* headline */}
                <div>
                    <div style={{display: 'flex', alignItems: 'baseline', gap: '11px'}}>
                        {glyph(p.icon, p.color, {fontSize: '22px'})}
                        <span style={{fontSize: '26px', fontWeight: 500, color: p.color}}>{p.label}</span>
                    </div>
                    <div style={{fontSize: '14px', color: '#495763', marginTop: '9px', lineHeight: 1.5}}>{p.detail}</div>
                    <div style={{fontSize: '13px', color: '#8FA4B1', marginTop: '5px'}}>
                        {'Namespace '}
                        <span style={{color: '#495763', fontWeight: 500}}>{status.namespace}</span>
                    </div>
                    {p.showParkLink && (
                        <div style={{marginTop: '11px'}}>
                            <a
                                // The secondary action is gated on busy too, like the footer.
                                style={{
                                    fontSize: '13.5px',
                                    color: '#00A2B3',
                                    cursor: busy ? 'default' : 'pointer',
                                    opacity: busy ? 0.6 : 1
                                }}
                                {...interactive(busy ? null : () => act((a, s) => doPark(a, s, p.parkDefault === UNTIL_WAKE ? 'wake' : DUR_CODE[chosen] || '1h'), 'park'))}>
                                {p.parkDefault === UNTIL_WAKE ? 'Park it now instead ›' : `Park for ${chosen} instead ›`}
                            </a>
                        </div>
                    )}
                    {p.showScheduleLink && (
                        <div style={{marginTop: '11px'}}>
                            <a
                                style={{
                                    fontSize: '13.5px',
                                    color: '#00A2B3',
                                    cursor: busy ? 'default' : 'pointer',
                                    opacity: busy ? 0.6 : 1
                                }}
                                {...interactive(busy ? null : () => act(doClear, 'clear'))}>
                                Back to the schedule ›
                            </a>
                        </div>
                    )}
                    {error && <div style={{fontSize: '13px', color: '#E96D76', marginTop: '9px'}}>{error}</div>}
                </div>
                {/* misconfigured */}
                {p.showMisconfig && (
                    <div
                        style={{
                            background: '#fdf1f2',
                            border: '1px solid #f3c9cc',
                            borderRadius: '4px',
                            padding: '19px 21px'
                        }}>
                        <div style={{fontSize: '12.5px', fontWeight: 600, color: '#c04b4f', letterSpacing: '.03em', marginBottom: '9px'}}>BOTH FORCE KEYS ARE SET</div>
                        <div style={{fontSize: '13.5px', color: '#495763', lineHeight: 1.55}}>
                            The downscaler is refusing to act on this namespace and reports a scaling invalid error. Neither the schedule nor an on-demand window takes effect until
                            one key is removed.
                        </div>
                        <div
                            style={{
                                fontFamily: 'ui-monospace,monospace',
                                fontSize: '12px',
                                color: '#495763',
                                background: '#fff',
                                border: '1px solid #f3c9cc',
                                borderRadius: '3px',
                                padding: '11px 13px',
                                marginTop: '13px',
                                lineHeight: 1.7
                            }}>
                            downscaler/force-uptime
                            <br />
                            downscaler/force-downtime
                        </div>
                    </div>
                )}
                {/* start / extend presets */}
                {p.showStart && (
                    <div>
                        <div style={sectionTitle}>{p.startTitle}</div>
                        <div style={{display: 'flex', gap: '9px'}}>{DURATIONS.map(d => presetPill(d, chosen, setChosen))}</div>
                        <div style={{fontSize: '13px', color: '#8FA4B1', marginTop: '13px', lineHeight: 1.5}}>{p.startNote}</div>
                    </div>
                )}
                {/* how park should end */}
                {p.parkOptions.length > 0 && (
                    <div>
                        <div style={sectionTitle}>PARK</div>
                        <div style={{display: 'flex', flexWrap: 'wrap', gap: '9px'}}>{p.parkOptions.map(o => presetPill(o, park, setParkChoice))}</div>
                        <div style={{fontSize: '13px', color: '#8FA4B1', marginTop: '13px', lineHeight: 1.5}}>{p.parkNote}</div>
                    </div>
                )}
                {/* the action, right under its choices (a footer pinned to the bottom
                    of Argo CD's panel can end up off-screen) */}
                {p.actionLabel && (
                    <div style={{display: 'flex', justifyContent: 'flex-end'}}>
                        <div
                            {...interactive(busy ? null : runPrimary)}
                            style={{
                                cursor: busy ? 'default' : 'pointer',
                                opacity: busy ? 0.6 : 1,
                                fontSize: '13px',
                                fontWeight: 600,
                                letterSpacing: '.03em',
                                padding: '9px 19px',
                                borderRadius: '18px',
                                color: p.actionColor,
                                background: p.actionBg
                            }}>
                            {p.primary === 'start' && (p.phase === 'parked' || p.phase === 'ondemand')
                                ? `${p.actionLabel} ${p.phase === 'parked' ? 'FOR ' : 'TO '}${chosen}`.toUpperCase()
                                : p.primary === 'park'
                                  ? parkLabel(park)
                                  : p.actionLabel}
                        </div>
                    </div>
                )}
                {/* schedule */}
                <div style={{borderTop: '1px solid #E7ECEF', paddingTop: '23px'}}>
                    <div style={sectionTitle}>SCHEDULE</div>
                    <ScheduleRow k='Uptime' v={status.uptime || 'on demand only'} />
                    <ScheduleRow k='Next transition' v={p.nextTransition || '—'} last />
                </div>
            </div>
        </div>
    );
}
