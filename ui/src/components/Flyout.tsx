import * as React from 'react';
import {doClear, doPause, doResume} from '../api/status';
import {usePause} from '../state/usePause';
import type {FlyoutProps} from '../types/extensions';
import {DUR_CODE, DURATIONS, forOrUntil, INDEFINITELY, UNTIL_WAKE} from './durations';
import {missedLine} from '../core/services';
import {Box, DetailRow, ScheduleBox, sectionLabel, ServicesBox, TodayBar} from './blocks';
import {FONT, glyph, interactive, NoticeBanner} from './parts';
import {C} from './theme';
import {view} from './view';

// The flyout: the state and the one action that makes sense now on the left,
// the schedule and today's bar on the right. One column when the panel is narrow.
export function Flyout({application}: FlyoutProps) {
    const {status, error, busy, notice, act} = usePause(application);
    const [chosen, setChosen] = React.useState('2h');
    // How pause should end; until chosen, the phase's default.
    const [pauseChoice, setPauseChoice] = React.useState<string | null>(null);
    // The services list, opened from the summary line when nothing is changing.
    const [showServices, setShowServices] = React.useState(false);

    if (!status) {
        return <div style={{fontFamily: FONT, padding: '30px', color: C.label}}>{error || 'Loading…'}</div>;
    }
    const now = status.at || 0;
    const p = view(status, now);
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
    const pills = (options: string[], selected: string, select: (label: string) => void, label: string) => (
        <div role='radiogroup' aria-label={label} style={{display: 'flex', flexWrap: 'wrap', gap: '8px'}}>
            {options.map(o => (
                <div key={o} className='pz-pill' {...interactive(() => select(o), {role: 'radio', selected: o === selected})}>
                    {pillText(o)}
                </div>
            ))}
        </div>
    );
    const note = (text: string) => <div style={{fontSize: '13px', color: C['text-1'], marginTop: '14px', lineHeight: 1.5}}>{text}</div>;
    const button = (text: string) => (
        <div style={{marginTop: '20px'}}>
            <span className='pz-btn' {...interactive(busy ? null : runPrimary)}>
                {text}
            </span>
        </div>
    );
    const primaryText =
        p.primary === 'resume' && (p.phase === 'paused' || p.phase === 'ondemand')
            ? `${p.actionLabel} ${forOrUntil(chosen)} ${chosen}`.toUpperCase()
            : p.primary === 'pause'
              ? pauseLabel(pause)
              : p.actionLabel;
    const listing = p.listServices || showServices;

    return (
        <div className='pz-wrap' style={{fontFamily: FONT, color: C['text-1'], width: '100%'}}>
            <div className='pz-cols'>
                <div className='pz-col pz-col-main'>
                    <NoticeBanner notice={notice} />
                    {/* The state. No title bar: Argo CD's sliding panel has none, so
                        the label names the extension and the namespace. */}
                    <Box label='Pause'>
                        <div style={sectionLabel}>PAUSE · NAMESPACE {status.namespace}</div>
                        <div style={{display: 'flex', alignItems: 'center', gap: '12px'}}>
                            {glyph(p.icon, p.color, {fontSize: '24px'})}
                            <span style={{fontSize: '26px', fontWeight: 500, color: p.color}}>{p.label}</span>
                        </div>
                        <div style={{fontSize: '14px', color: C['text-1'], marginTop: '12px', lineHeight: 1.5}}>{p.detail}</div>
                        {!listing && p.servicesSummary && (
                            <div style={{fontSize: '13px', color: C['text-1'], marginTop: '10px'}}>
                                {p.servicesSummary} {missedLine(status.missedServices || 0)}{' '}
                                <a className='pz-link' {...interactive(() => setShowServices(true))}>
                                    Show services ›
                                </a>
                            </div>
                        )}
                        {p.showScheduleLink && (
                            <div style={{marginTop: '14px', fontSize: '14px'}}>
                                <a className='pz-link' {...interactive(busy ? null : () => act(doClear, 'clear'))}>
                                    Put it back on its normal schedule ›
                                </a>
                            </div>
                        )}
                        {p.pausedRow && (
                            <div style={{marginTop: '16px', borderTop: '1px solid ' + C.border}}>
                                <DetailRow k='PAUSED' v={p.pausedRow} last />
                            </div>
                        )}
                        {error && <div style={{fontSize: '13px', color: C.failed, marginTop: '10px'}}>{error}</div>}
                    </Box>
                    {listing && <ServicesBox rows={status.services || []} now={now} missed={status.missedServices} />}
                    {p.showMisconfig && (
                        <Box label='Two settings conflict' style={{borderTop: '4px solid ' + C.failed}}>
                            <div style={sectionLabel}>TWO SETTINGS CONFLICT</div>
                            <div style={{fontSize: '14px', color: C['text-1'], lineHeight: 1.55}}>
                                Pause and keep-running are both set, so nothing will change until one is cleared. If you're not sure which to keep, clear both and it goes back to
                                its normal schedule.
                            </div>
                            <div style={{fontFamily: 'ui-monospace,monospace', fontSize: '13px', color: C.failed, marginTop: '14px', lineHeight: 1.7}}>
                                downscaler/force-uptime
                                <br />
                                downscaler/force-downtime
                            </div>
                            {button(p.actionLabel)}
                        </Box>
                    )}
                    {p.primary === 'clear' && !p.showMisconfig && <Box label='Locked'>{button(p.actionLabel)}</Box>}
                    {p.showResume && (
                        <Box label={p.resumeTitle}>
                            <div style={sectionLabel}>{p.resumeTitle}</div>
                            {pills(DURATIONS, chosen, setChosen, p.resumeTitle)}
                            {note(p.resumeNote)}
                            {button(primaryText)}
                        </Box>
                    )}
                    {p.pauseOptions.length > 0 && (
                        <Box label='Pause for'>
                            <div style={sectionLabel}>PAUSE FOR</div>
                            {pills(p.pauseOptions, pause, setPauseChoice, 'Pause for')}
                            {note(p.pauseNote)}
                            {button(primaryText)}
                        </Box>
                    )}
                </div>
                <div className='pz-col pz-col-side'>
                    <ScheduleBox uptime={status.uptime} source={status.scheduleSource} timezone={status.timezone} nextChange={p.nextTransition} />
                    <TodayBar uptime={status.uptime} timezone={status.timezone} forceUptime={status.forceUptime} forceDowntime={status.forceDowntime} now={now} />
                </div>
            </div>
        </div>
    );
}
