import * as React from 'react';
import {doResume} from '../api/status';
import {countText, headingOf, serviceRows, type ServiceState} from '../core/services';
import {usePause} from '../state/usePause';
import type {AppViewProps} from '../types/extensions';
import {missedLine} from '../core/services';
import {Box, ScheduleRows, sectionLabel} from './blocks';
import {DUR_CODE, DURATIONS, forOrUntil} from './durations';
import {FONT, glyph, interactive, NoticeBanner} from './parts';
import {C} from './theme';
import {view} from './view';

const STATE: Record<ServiceState, {word: string; icon: string; color: string}> = {
    stopping: {word: 'Stopping', icon: 'fa-arrows-rotate pause-spin', color: C.running},
    starting: {word: 'Starting', icon: 'fa-arrows-rotate pause-spin', color: C.running},
    running: {word: 'Running', icon: 'fa-circle-check', color: C.success},
    paused: {word: 'Paused', icon: 'fa-pause-circle', color: C.paused},
    waiting: {word: 'Waiting', icon: 'fa-hourglass-half', color: C.failed}
};

const KIND_LABEL: Record<string, string> = {Cluster: 'Cluster (CNPG)'};

const cols: React.CSSProperties[] = [{flex: '0 0 28%'}, {flex: '1 1 0', minWidth: 0}, {flex: '0 0 15%'}, {flex: '0 0 20%'}];

// The "Pause" app view.
export function AppView({application}: AppViewProps) {
    const {status, error, busy, notice, act} = usePause(application);
    const [chosen, setChosen] = React.useState('2h');

    if (!status) {
        return <div style={{fontFamily: FONT, padding: '34px 38px', color: C.label}}>{error || 'Loading…'}</div>;
    }
    // shouldDisplay only knows the Namespace is in the tree, not whether pause
    // is enabled on it, so the enablement guard also lives here.
    if (!status.enabled) {
        return (
            <div style={{fontFamily: FONT, padding: '34px 38px', color: C['text-1'], fontSize: '15px', lineHeight: 1.6, maxWidth: '70ch'}}>
                {status.tracked === false
                    ? `Pause is not set up for namespace ${status.namespace || '(unknown)'}. Argo CD can't see the namespace because it isn't part of this Application in Git. To set it up, add the namespace to the Application in Git with namespace-pause/enabled: "true".`
                    : `Pause is not turned on for namespace ${status.namespace || '(unknown)'}. To turn it on, add namespace-pause/enabled: "true" to the namespace in Git.`}
            </div>
        );
    }
    const now = status.at || 0;
    const p = view(status, now);
    const heading = headingOf(status.state);
    // One row per workload here, as Argo names them; the flyout groups by operator.
    const table = serviceRows(
        (status.workloads || []).map(w => Object.assign({}, w, {ownerKind: '', ownerName: ''})),
        heading,
        status.waiting
    );

    return (
        <div className='pz-wrap' style={{fontFamily: FONT, color: C['text-1'], padding: '34px 38px', boxSizing: 'border-box', minHeight: '100%'}}>
            <div className='pz-cols'>
                <div className='pz-col pz-col-main'>
                    <Box label='Pause'>
                        <div style={sectionLabel}>PAUSE · NAMESPACE {status.namespace}</div>
                        <div style={{display: 'flex', alignItems: 'center', gap: '12px'}}>
                            {glyph(p.icon, p.color, {fontSize: '24px'})}
                            <span style={{fontSize: '26px', fontWeight: 500}}>{p.label}</span>
                        </div>
                        <div style={{fontSize: '14px', marginTop: '12px', lineHeight: 1.5}}>{p.detail}</div>
                    </Box>
                    <Box label='Schedule'>
                        <div style={sectionLabel}>SCHEDULE</div>
                        <ScheduleRows uptime={status.uptime} source={status.scheduleSource} timezone={status.timezone} nextChange={p.nextTransition} lastChange={p.lastChange} />
                    </Box>
                    {/* Driven by the same phase model as the flyout, so it never
                        contradicts the live state. When the phase offers no resume, it
                        says so instead of offering a RESUME that would be refused. */}
                    <Box label='Resume on demand'>
                        <div style={sectionLabel}>RESUME ON DEMAND</div>
                        {notice && (
                            <div style={{marginBottom: '16px'}}>
                                <NoticeBanner notice={notice} />
                            </div>
                        )}
                        <div style={{fontSize: '14px', lineHeight: 1.6, marginBottom: '16px'}}>
                            {p.showResume
                                ? 'Runs outside its normal hours until the time is up, then goes back to its normal schedule.'
                                : p.showMisconfig
                                  ? 'Two settings on this namespace conflict. Clear them first, from the PAUSE item at the top of the page.'
                                  : p.primary === 'clear'
                                    ? 'A setting on this namespace keeps it as it is. Clear it first, from the PAUSE item at the top of the page.'
                                    : p.phase === 'unknown'
                                      ? "You can't resume it here, because this panel can't tell whether it's running."
                                      : `You can't resume on demand while the namespace is ${p.label.toLowerCase()}.`}
                        </div>
                        {p.showResume && (
                            <div role='radiogroup' aria-label='Resume for' style={{display: 'flex', flexWrap: 'wrap', gap: '8px'}}>
                                {DURATIONS.map(d => (
                                    <div key={d} className='pz-pill' {...interactive(() => setChosen(d), {role: 'radio', selected: d === chosen})}>
                                        {d}
                                    </div>
                                ))}
                            </div>
                        )}
                        {p.showResume && (
                            <div style={{marginTop: '20px'}}>
                                <span className='pz-btn' {...interactive(busy ? null : () => act((a, s) => doResume(a, s, DUR_CODE[chosen] || '1h'), 'resume'))}>
                                    {/* The phase title ends in FOR (RESUME IT NOW FOR); the button
                                        reads RESUME FOR 2H, or UNTIL for End of day. */}
                                    {`${(p.resumeTitle || 'RESUME FOR').replace(/ IT NOW/, '').replace(/ FOR$/, '')} ${forOrUntil(chosen)} ${chosen}`.toUpperCase()}
                                </span>
                            </div>
                        )}
                        {error && <div style={{fontSize: '13px', color: C.error, marginTop: '14px'}}>{error}</div>}
                    </Box>
                </div>
                <div className='pz-col pz-col-side'>
                    <section aria-label={'Services in ' + status.namespace}>
                        <div style={sectionLabel}>{'SERVICES IN ' + (status.namespace || '').toUpperCase()}</div>
                        <div role='table' aria-label={'Services in ' + status.namespace}>
                            <div
                                role='row'
                                style={{display: 'flex', gap: '12px', padding: '0 32px 10px', fontSize: '12px', fontWeight: 500, color: C.label, textTransform: 'uppercase'}}>
                                {['Kind', 'Name', 'Ready', 'State'].map((h, i) => (
                                    <span key={h} role='columnheader' style={cols[i]}>
                                        {h}
                                    </span>
                                ))}
                            </div>
                            {(status.workloads || []).map((w, i) => {
                                const r = table[i];
                                const s = STATE[r.state];
                                return (
                                    <div
                                        key={`${w.kind}/${w.name}`}
                                        role='row'
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '12px',
                                            minHeight: '52px',
                                            padding: '0 32px',
                                            marginBottom: '8px',
                                            background: C['bg-2'],
                                            borderRadius: '4px',
                                            boxShadow: '1px 2px 3px rgba(0,0,0,.1)',
                                            fontSize: '14px'
                                        }}>
                                        <span role='cell' style={cols[0]}>
                                            {KIND_LABEL[w.kind] || w.kind}
                                        </span>
                                        <span role='cell' style={Object.assign({color: C['text-2']}, cols[1])}>
                                            {w.name}
                                        </span>
                                        <span role='cell' style={cols[2]}>
                                            {`${w.ready} / ${heading === 'up' ? r.wanted : w.desired}`}
                                        </span>
                                        <span role='cell' style={Object.assign({display: 'flex', alignItems: 'center', gap: '8px'}, cols[3])} title={countText(r) || undefined}>
                                            {glyph(s.icon, s.color)}
                                            {s.word}
                                        </span>
                                    </div>
                                );
                            })}
                            {!(status.workloads || []).length && !status.missedServices && <div style={{fontSize: '14px'}}>No services found in this namespace.</div>}
                        </div>
                        {status.missedServices ? <div style={{fontSize: '14px', marginTop: '14px'}}>{missedLine(status.missedServices)}</div> : null}
                        <div style={{fontSize: '14px', marginTop: '14px', lineHeight: 1.6}}>
                            While paused, Argo CD still shows the Application as Healthy. This list shows what is really running.
                        </div>
                    </section>
                </div>
            </div>
        </div>
    );
}
