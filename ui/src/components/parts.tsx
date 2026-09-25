import * as React from 'react';
import type {Notice} from '../state/useParking';

// Argo's system font stack, for the flyout and app view. No webfont is
// fetched: in an air-gapped cluster that request fails and trips
// argocd-server's CSP. The status-panel item inherits Argo's font instead.
export const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const DURATIONS = ['1h', '2h', '4h', 'End of day'];
export const DUR_CODE: Record<string, string> = {'1h': '1h', '2h': '2h', '4h': '4h', 'End of day': 'eod'};

type InteractiveProps = Pick<React.HTMLAttributes<HTMLElement>, 'onClick' | 'role' | 'tabIndex' | 'onKeyDown' | 'aria-checked' | 'aria-pressed' | 'aria-disabled'>;

// Accessibility props for a div or span acting as a control: a role, keyboard
// focus, and Enter/Space activation, so the flow isn't mouse-only. Pass role
// "radio" with `selected` for the duration pills, "button" otherwise. With no
// handler the control is marked disabled.
export function interactive(onClick: ((ev: React.SyntheticEvent) => void) | null | undefined, opts?: {role?: string; selected?: boolean}): InteractiveProps {
    opts = opts || {};
    if (!onClick) return {'aria-disabled': true};
    const role = opts.role || 'button';
    const props: InteractiveProps = {
        onClick,
        role,
        tabIndex: 0,
        onKeyDown: ev => {
            if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                onClick(ev);
            }
        }
    };
    if (role === 'radio') props['aria-checked'] = !!opts.selected;
    else if (opts.selected !== undefined) props['aria-pressed'] = !!opts.selected;
    return props;
}

// Inject the spin keyframes once, so the Parking and Starting glyphs turn.
//
// .parking-spin is ours, not Font Awesome's fa-spin: FA 6 switches fa-spin off
// under prefers-reduced-motion, which froze the glyph for anyone with that
// setting, and a frozen spinner reads as stuck. We keep it turning and only
// slow it down when the OS asks for less motion.
export function ensureSpinKeyframes(): void {
    try {
        if (document.getElementById('parking-spin-kf')) return;
        const st = document.createElement('style');
        st.id = 'parking-spin-kf';
        st.textContent =
            '@keyframes parkingSpin{to{transform:rotate(360deg)}}' +
            '.parking-spin{display:inline-block;animation:parkingSpin 1s linear infinite}' +
            '@media (prefers-reduced-motion:reduce){.parking-spin{animation-duration:2s}}';
        document.head.appendChild(st);
    } catch {
        // No document to style: the glyph simply doesn't turn.
    }
}

// Phase glyphs are Argo's own Font Awesome (6, where the bare `fa` prefix
// renders the solid style), so they carry the same weight and baseline as the
// sibling panels' heart and check.
export function glyph(cls: string, color: string, extraStyle?: React.CSSProperties): React.ReactElement {
    return <i className={'fa ' + cls} aria-hidden='true' style={Object.assign({color: color}, extraStyle || null)} />;
}

const NOTICE_COLORS: Record<string, {bg: string; fg: string; bd: string}> = {
    busy: {bg: '#EDF3F6', fg: '#495763', bd: '#D6E1E7'},
    ok: {bg: '#E9F7F1', fg: '#1B7A55', bd: '#B7E5D2'},
    warn: {bg: '#FDF6E3', fg: '#8A6D1F', bd: '#F0DFA8'},
    err: {bg: '#FDF1F2', fg: '#C04B4F', bd: '#F3C9CC'}
};

// The feedback banner after an action, shared by the flyout and the app view.
// "Written, not yet scaled" on success, an explanation on a no-op.
export function NoticeBanner({notice}: {notice: Notice | null}) {
    if (!notice) return null;
    const c = NOTICE_COLORS[notice.kind] || NOTICE_COLORS.busy;
    return (
        <div
            style={{
                background: c.bg,
                color: c.fg,
                border: '1px solid ' + c.bd,
                borderRadius: '4px',
                padding: '12px 14px',
                fontSize: '13px',
                lineHeight: 1.5
            }}>
            {notice.text}
        </div>
    );
}

// The PARKING label: a copy of Argo's own sectionLabel() inline style
// (application-status-panel.tsx): 12px / 600 / gray-6 / min-height 18px. One
// definition, so the loaded, loading and error states can never disagree.
export function PanelLabel() {
    return (
        <label
            style={{
                display: 'flex',
                alignItems: 'flex-start',
                fontSize: '12px',
                fontWeight: 600,
                color: 'rgb(109,127,139)',
                minHeight: '18px'
            }}>
            PARKING
            <span style={{marginLeft: '5px'}}>
                <span style={{fontSize: 'smaller'}}>
                    <i className='fa fa-question-circle help-tip' />
                </span>
            </span>
        </label>
    );
}
