import * as React from 'react';
import {doStart} from '../api/status';
import {useParking} from '../state/useParking';
import type {AppViewProps} from '../types/extensions';
import {DUR_CODE, DURATIONS} from './durations';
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
    const {status, error, busy, notice, act} = useParking(application);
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
                    ? `Pausing is not enabled for namespace ${status.namespace || '(unknown)'}: the Namespace is not declared in this Application's Git source, so Argo CD cannot read or act on it. Add the Namespace manifest, with namespace-pause/enabled: "true", to use pause.`
                    : `Pausing is not enabled for namespace ${status.namespace || '(unknown)'}.`}
            </div>
        );
    }
    const p = view(status);
    const parkedBy = status.openEnded ? 'Paused indefinitely' : status.forceDowntime ? 'Paused by a pause window' : 'Paused by schedule';
    const currently = p.phase === 'parked' ? parkedBy : p.phase === 'scheduled' ? 'Running on schedule' : p.phase === 'ondemand' ? 'Running on demand' : p.label;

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
                    <Row k='Uptime' v={status.uptime || 'on demand only'} />
                    <Row k='Timezone' v={status.timezone || '—'} />
                    <Row k='Next transition' v={p.nextTransition || '—'} />
                    <Row k='Currently' v={currently} color={p.color} />
                    <Row k='Defined in' v='Git' last />
                    <div style={{marginTop: '20px', fontSize: '14px', color: '#8FA4B1', lineHeight: 1.6}}>
                        The schedule is policy and lives in Git. Changing it goes through review; this view is read only.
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
                        {p.showStart
                            ? 'Resuming for a window overrides the schedule until it expires, then the schedule takes over again.'
                            : p.primary === 'clear'
                              ? 'This namespace is misconfigured. Clear the force windows from the status panel before resuming on demand.'
                              : `Resume on demand is not available while ${p.label.toLowerCase()}.`}
                    </div>
                    {p.showStart && <div style={{display: 'flex', flexWrap: 'wrap', gap: '8px'}}>{DURATIONS.map(pill)}</div>}
                    {p.showStart && (
                        <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '24px'}}>
                            <span style={{fontSize: '14px', color: '#8FA4B1'}}>Ready in about three minutes from cold</span>
                            <span
                                // Labelled "start" (the resume action) and gated on busy, so a double-click can't fire two mutations.
                                {...interactive(busy ? null : () => act((a, s) => doStart(a, s, DUR_CODE[chosen] || '1h'), 'start'))}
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
                                {`${p.startTitle || 'RESUME'} ${chosen}`.toUpperCase()}
                            </span>
                        </div>
                    )}
                    {error && <div style={{fontSize: '13px', color: '#E96D76', marginTop: '14px'}}>{error}</div>}
                </Card>
            </div>
            {/* right column */}
            <div style={{flex: 1, display: 'flex', flexDirection: 'column', gap: '32px', minWidth: '280px'}}>
                <Card extra={{flex: 1}}>
                    <CardTitle>{'WORKLOADS IN ' + (status.namespace || '').toUpperCase()}</CardTitle>
                    <div style={{fontSize: '15px', color: '#495763', lineHeight: 1.6}}>
                        {'Replica counts and readiness live in the Argo resource tree — switch to the '}
                        <span style={{fontWeight: 500}}>Tree</span>
                        {' or '}
                        <span style={{fontWeight: 500}}>Pods</span>
                        {' view to see them. When this namespace is paused, its workloads are scaled to zero but Argo still reports the Application '}
                        <span style={{fontWeight: 500}}>Healthy</span>
                        {", so this Pause view is the honest signal for the namespace's state."}
                    </div>
                </Card>
            </div>
        </div>
    );
}
