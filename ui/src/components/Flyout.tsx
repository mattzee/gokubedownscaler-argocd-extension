import * as React from 'react';
import {doClear, doPause, doResume} from '../api/status';
import {usePause} from '../state/usePause';
import type {FlyoutProps} from '../types/extensions';
import {DUR_CODE, DURATIONS, forOrUntil, INDEFINITELY, UNTIL_WAKE} from './durations';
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
    const {status, error, busy, notice, act} = usePause(application);
    const [chosen, setChosen] = React.useState('2h');
    // How pause should end; until chosen, the phase's default.
    const [pauseChoice, setPauseChoice] = React.useState<string | null>(null);

    if (!status) {
        return <div style={{fontFamily: FONT, padding: '30px', color: '#8FA4B1'}}>{error || 'Loading…'}</div>;
    }
    const p = view(status);
    const pause = pauseChoice && p.pauseOptions.includes(pauseChoice) ? pauseChoice : p.pauseDefault;
    const pauseLabel = (choice: string) =>
        (choice === UNTIL_WAKE
            ? `PAUSE ${p.untilLabel || 'until the schedule resumes it'}`
            : choice === INDEFINITELY
              ? 'PAUSE INDEFINITELY'
              : choice === 'End of day'
                ? 'PAUSE UNTIL END OF DAY'
                : `PAUSE FOR ${choice}`
        ).toUpperCase();

    const runPrimary = () => {
        if (p.primary === 'resume') act((a, s) => doResume(a, s, DUR_CODE[chosen] || '1h'), 'resume');
        else if (p.primary === 'pause') act((a, s) => doPause(a, s, DUR_CODE[pause] || 'wake'), 'pause');
        // Clearing a misconfigured or pinned namespace removes both force keys.
        else if (p.primary === 'clear') act(doClear, 'clear');
    };

    // The until-resume choice reads as the time it ends; the others as they are.
    const pillText = (label: string) => (label === UNTIL_WAKE && p.untilLabel ? p.untilLabel : label);
    const presetPill = (label: string, selected: string, select: (label: string) => void) => {
        const active = label === selected;
        return (
            <div
                key={label}
                {...interactive(() => select(label), {role: 'radio', selected: active})}
                style={{
                    // Sized to the label, not stretched across the row, so a long
                    // choice keeps its padding and the short ones stay compact.
                    cursor: 'pointer',
                    flex: '0 0 auto',
                    minWidth: '48px',
                    padding: '0 14px',
                    boxSizing: 'border-box',
                    whiteSpace: 'nowrap',
                    textAlign: 'center',
                    fontSize: '13px',
                    fontWeight: 500,
                    lineHeight: '32px',
                    borderRadius: '16px',
                    transition: 'all .15s',
                    color: active ? '#fff' : '#00A2B3',
                    background: active ? '#00A2B3' : 'transparent',
                    boxShadow: active ? 'none' : 'inset 0 0 0 1px #1FBDD0'
                }}>
                {pillText(label)}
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
                {/* headline. No title bar: Argo CD's sliding panel has none, so the
                    section label names the extension and the namespace. */}
                <div>
                    <div style={sectionTitle}>PAUSE · NAMESPACE {status.namespace}</div>
                    <div style={{display: 'flex', alignItems: 'baseline', gap: '11px'}}>
                        {glyph(p.icon, p.color, {fontSize: '22px'})}
                        <span style={{fontSize: '26px', fontWeight: 500, color: p.color}}>{p.label}</span>
                    </div>
                    <div style={{fontSize: '14px', color: '#495763', marginTop: '9px', lineHeight: 1.5}}>{p.detail}</div>
                    {p.showPauseLink && (
                        <div style={{marginTop: '11px'}}>
                            <a
                                // The secondary action is gated on busy too, like the footer.
                                style={{
                                    fontSize: '13.5px',
                                    color: '#00A2B3',
                                    cursor: busy ? 'default' : 'pointer',
                                    opacity: busy ? 0.6 : 1
                                }}
                                {...interactive(busy ? null : () => act((a, s) => doPause(a, s, p.pauseDefault === UNTIL_WAKE ? 'wake' : DUR_CODE[chosen] || '1h'), 'pause'))}>
                                {p.pauseDefault === UNTIL_WAKE ? 'Pause it now instead ›' : `Pause for ${chosen} instead ›`}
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
                                Put it back on its normal schedule ›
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
                        <div style={{fontSize: '12.5px', fontWeight: 600, color: '#c04b4f', letterSpacing: '.03em', marginBottom: '9px'}}>TWO SETTINGS CONFLICT</div>
                        <div style={{fontSize: '13.5px', color: '#495763', lineHeight: 1.55}}>
                            It has been told to stay running and to stay paused at the same time, so it does neither, and its schedule is ignored. Clear both settings to put it
                            back on its schedule. If you are not sure, ask your platform team. The two settings are:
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
                {/* resume / extend presets */}
                {p.showResume && (
                    <div>
                        <div style={sectionTitle}>{p.resumeTitle}</div>
                        <div style={{display: 'flex', flexWrap: 'wrap', gap: '8px'}}>{DURATIONS.map(d => presetPill(d, chosen, setChosen))}</div>
                        <div style={{fontSize: '13px', color: '#8FA4B1', marginTop: '13px', lineHeight: 1.5}}>{p.resumeNote}</div>
                    </div>
                )}
                {/* how pause should end */}
                {p.pauseOptions.length > 0 && (
                    <div>
                        <div style={sectionTitle}>PAUSE FOR</div>
                        <div style={{display: 'flex', flexWrap: 'wrap', gap: '8px'}}>{p.pauseOptions.map(o => presetPill(o, pause, setPauseChoice))}</div>
                        <div style={{fontSize: '13px', color: '#8FA4B1', marginTop: '13px', lineHeight: 1.5}}>{p.pauseNote}</div>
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
                            {p.primary === 'resume' && (p.phase === 'paused' || p.phase === 'ondemand')
                                ? `${p.actionLabel} ${forOrUntil(chosen)} ${chosen}`.toUpperCase()
                                : p.primary === 'pause'
                                  ? pauseLabel(pause)
                                  : p.actionLabel}
                        </div>
                    </div>
                )}
                {/* schedule */}
                <div style={{borderTop: '1px solid #E7ECEF', paddingTop: '23px'}}>
                    <div style={sectionTitle}>SCHEDULE</div>
                    <ScheduleRow k='Running hours' v={status.uptime || 'None, it runs only when someone resumes it'} />
                    <ScheduleRow k='Next transition' v={p.nextTransition || 'None'} last />
                </div>
            </div>
        </div>
    );
}
