import * as React from 'react';
import {usePause} from '../state/usePause';
import type {StatusPanelProps} from '../types/extensions';
import {glyph, interactive, PanelLabel} from './parts';
import {C} from './theme';
import {view} from './view';

// The header row is the same element in every state, so React keeps the label
// node across loading -> loaded instead of remounting it.
function HeaderRow({children}: {children: React.ReactNode}) {
    return <div style={{display: 'flex', alignItems: 'center'}}>{children}</div>;
}

// The status-panel item: a PAUSE pill that opens the flyout.
export function StatusPanel({application, openFlyout}: StatusPanelProps) {
    const {status, error} = usePause(application);

    // Loading and error render inside the same Argo item structure as the
    // siblings, so they inherit Argo's font and the item's type scale. The error
    // text sits in __item-name, as Argo's own "Unable to load Progressive Sync
    // status" does.
    if (error && !status) {
        return (
            <div className='application-status-panel__item'>
                <HeaderRow>
                    <PanelLabel />
                </HeaderRow>
                <div className='application-status-panel__item-name' style={{color: C.failed, marginTop: 0}}>
                    {error}
                </div>
            </div>
        );
    }
    if (!status) {
        return (
            <div className='application-status-panel__item'>
                <HeaderRow>
                    <PanelLabel />
                </HeaderRow>
                <div className='application-status-panel__item-value' style={{color: C.label}}>
                    …
                </div>
            </div>
        );
    }
    if (!status.enabled) return null; // pause not enabled: render nothing

    const p = view(status, status.at);
    // Once there is a status, a failing poll dims the value and says it may be
    // stale, rather than showing the last-known state as current.
    const stale = !!error;
    // Argo's own status-panel classes, so PAUSE matches APP HEALTH, SYNC
    // STATUS and LAST SYNC exactly. No font-family override: the item inherits
    // Argo's UI font like its neighbours.
    return (
        <div className='application-status-panel__item' {...interactive(openFlyout)} style={{cursor: 'pointer'}}>
            {/* The sibling header markup: the label and the "..." more-button. */}
            <HeaderRow>
                <PanelLabel />
                <button
                    className='argo-button application-status-panel__more-button'
                    onClick={ev => {
                        ev.stopPropagation();
                        openFlyout();
                    }}>
                    <i className='fa fa-ellipsis-h' />
                </button>
            </HeaderRow>
            {/* __item-value gives the siblings' layout and size (flex, baseline,
                2em). Only the colour and staleness are ours. The glyph is sized by
                Argo's `.application-status-panel__item-value .fa` rule. */}
            <div className='application-status-panel__item-value' style={{color: p.color, opacity: stale ? 0.55 : 1}}>
                {glyph(p.icon, p.color)}
                {' ' /* Argo separates icon and text with &nbsp;, not a gap */}
                <span>{p.label}</span>
            </div>
            {/* The caption, like "Succeeded 40 minutes ago" under LAST SYNC.
                Argo gives __item-name `margin: auto 0`; PAUSE has no rows below
                it, so pin the caption under the value. */}
            <div className='application-status-panel__item-name' style={Object.assign({marginTop: 0}, stale ? {color: C.failed} : null)}>
                {stale ? "Can't reach Argo CD, so this may be out of date." : p.sub}
            </div>
        </div>
    );
}
