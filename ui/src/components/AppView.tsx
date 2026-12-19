import * as React from 'react';
import {doResume} from '../api/status';
import {usePause} from '../state/usePause';
import type {AppViewProps} from '../types/extensions';
import {DUR_CODE, DURATIONS, forOrUntil} from './durations';
import {FONT, interactive, NoticeBanner} from './parts';
import {view} from './view';

function Card({children, extra}: {children: React.ReactNode; extra?: React.CSSProperties}) {
    return (
        <div
            style={Object.assign(
                {
                    background: '#fff',
                    borderRadius: '5px',
                    boxShadow: '0 1px 2px rgba(0,0,0,.14)',
                    padding: '28px 32px'
                },
                extra || {}
            )}>
            {children}
        </div>
    );
}

function CardTitle({children}: {children: React.ReactNode}) {
    return <div style={{margin: '0 0 22px', fontSize: '13px', letterSpacing: '.05em', color: 'rgb(101,115,127)', fontWeight: 600}}>{children}</div>;
}

function Row({k, v, color, last}: {k: string; v: string; color?: string; last?: boolean}) {
    return (
        <div
            style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: '15px',
                color: '#434C57',
                lineHeight: '46px',
                borderBottom: last ? 'none' : '1px solid #EDF1F3'
            }}>
            <span style={{color: '#8FA4B1'}}>{k}</span>
            {/* Plain text: there is nothing to link to. */}
            <span style={{fontWeight: 500, color: color || '#434C57'}}>{v}</span>
        </div>
    );
}

// The "Pause" app view.
export function AppView({application}: AppViewProps) {
    const {status, error, busy, notice, act} = usePause(application);
    const [chosen, setChosen] = React.useState('2h');

    if (!status) {
        return <div style={{fontFamily: FONT, padding: '34px 38px', color: '#8FA4B1'}}>{error || 'Loading…'}</div>;
    }
    // shouldDisplay only knows the Namespace is in the tree, not whether pause
    // is enabled on it, so the enablement guard also lives here.
    if (!status.enabled) {
        return (
            <div style={{fontFamily: FONT, padding: '34px 38px', color: '#8FA4B1', fontSize: '15px', lineHeight: 1.6, maxWidth: '70ch'}}>
                {status.tracked === false
                    ? `Pause is not set up for namespace ${status.namespace || '(unknown)'}. Argo CD can't see the namespace because it isn't part of this Application in Git. Ask your platform team to add it, with namespace-pause/enabled: "true".`
                    : `Pause is not turned on for namespace ${status.namespace || '(unknown)'}. Ask your platform team to turn it on.`}
            </div>
        );
    }
    const p = view(status);
    const pausedBy = status.openEnded ? 'Paused until someone resumes it' : status.forceDowntime ? 'Paused by someone' : 'Paused by its schedule';
    const currently = p.phase === 'paused' ? pausedBy : p.phase === 'scheduled' ? 'Running on its schedule' : p.phase === 'ondemand' ? 'Running on demand' : p.label;

    const pill = (label: string) => {
        const active = label === chosen;
        return (
            <div
                key={label}
                {...interactive(() => setChosen(label), {role: 'radio', selected: active})}
                style={{
                    // Sized to the label, like the flyout's pills.
                    cursor: 'pointer',
                    flex: '0 0 auto',
                    minWidth: '52px',
                    padding: '0 16px',
                    boxSizing: 'border-box',
                    whiteSpace: 'nowrap',
                    textAlign: 'center',
                    fontSize: '14px',
                    fontWeight: 500,
                    lineHeight: '36px',
                    borderRadius: '18px',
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
                background: '#F4F6F8',
                padding: '34px 38px',
                display: 'flex',
                flexWrap: 'wrap',
                gap: '32px',
                color: '#434C57',
                minHeight: '100%',
                boxSizing: 'border-box'
            }}>
            {/* left column */}
            <div style={{width: '640px', maxWidth: '100%', flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '32px'}}>
                <Card>
                    <CardTitle>SCHEDULE</CardTitle>
                    <Row k='Running hours' v={status.uptime || 'None, it runs only when someone resumes it'} />
                    <Row k='Timezone' v={status.timezone || 'None'} />
                    <Row k='Next transition' v={p.nextTransition || 'None'} />
                    <Row k='Currently' v={currently} color={p.color} />
                    <Row k='Defined in' v='Git' last />
                    <div style={{marginTop: '20px', fontSize: '14px', color: '#8FA4B1', lineHeight: 1.6}}>
                        The schedule is set in Git, so you can't change it here. To change it, open a pull request or ask your platform team.
                    </div>
                </Card>
                {/* Driven by the same phase model as the flyout, so it never
                    contradicts the live state. When the phase offers no resume, it
                    says so instead of offering a RESUME that would be refused. */}
                <Card>
                    <CardTitle>RESUME ON DEMAND</CardTitle>
                    {notice && (
                        <div style={{marginBottom: '18px'}}>
                            <NoticeBanner notice={notice} />
                        </div>
                    )}
                    <div style={{fontSize: '15px', color: '#495763', lineHeight: 1.6, marginBottom: '22px'}}>
                        {p.showResume
                            ? 'Resuming keeps it running for the time you pick. After that, it goes back to its schedule.'
                            : p.primary === 'clear'
                              ? 'Two settings on this namespace conflict. Clear them first, from the PAUSE item at the top of the page.'
                              : `You can't resume on demand while the namespace is ${p.label.toLowerCase()}.`}
                    </div>
                    {p.showResume && <div style={{display: 'flex', flexWrap: 'wrap', gap: '8px'}}>{DURATIONS.map(pill)}</div>}
                    {p.showResume && (
                        <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '24px'}}>
                            <span style={{fontSize: '14px', color: '#8FA4B1'}}>Ready in about three minutes</span>
                            <span
                                // Labelled "start" (the resume action) and gated on busy, so a double-click can't fire two mutations.
                                {...interactive(busy ? null : () => act((a, s) => doResume(a, s, DUR_CODE[chosen] || '1h'), 'resume'))}
                                style={{
                                    cursor: busy ? 'default' : 'pointer',
                                    opacity: busy ? 0.6 : 1,
                                    fontSize: '14px',
                                    fontWeight: 600,
                                    letterSpacing: '.03em',
                                    padding: '11px 22px',
                                    borderRadius: '22px',
                                    color: '#F8FBFB',
                                    background: '#00A2B3'
                                }}>
                                {/* The card title ends in FOR (RESUME IT NOW FOR); End of day reads UNTIL. */}
                                {`${(p.resumeTitle || 'RESUME FOR').replace(/ FOR$/, '')} ${forOrUntil(chosen)} ${chosen}`.toUpperCase()}
                            </span>
                        </div>
                    )}
                    {error && <div style={{fontSize: '13px', color: '#E96D76', marginTop: '14px'}}>{error}</div>}
                </Card>
            </div>
            {/* right column */}
            <div style={{flex: 1, display: 'flex', flexDirection: 'column', gap: '32px', minWidth: '280px'}}>
                <Card extra={{flex: 1}}>
                    <CardTitle>{'SERVICES IN ' + (status.namespace || '').toUpperCase()}</CardTitle>
                    <div style={{fontSize: '15px', color: '#495763', lineHeight: 1.6}}>
                        {'To see each service and whether it is ready, switch to the '}
                        <span style={{fontWeight: 500}}>Tree</span>
                        {' or '}
                        <span style={{fontWeight: 500}}>Pods</span>
                        {' view. While this namespace is paused, Argo CD still shows the Application as '}
                        <span style={{fontWeight: 500}}>Healthy</span>
                        {', so check this Pause view to see whether the namespace is actually running.'}
                    </div>
                </Card>
            </div>
        </div>
    );
}
