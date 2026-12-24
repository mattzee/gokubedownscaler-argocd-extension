// Colours for both of Argo CD's themes. Argo puts `theme-light` or
// `theme-dark` on a wrapper around the whole app ("Auto" resolves to one of
// them), and the status panel and flyout render inside it. So every colour is
// a CSS variable, set once per theme here, and components use var(...) only.
//
// Backgrounds, text and borders are Argo's own themed tokens (argo-ui
// theme.scss). Status icons use Argo's own status colours, the same in both
// themes, and the word beside an icon is plain text, as in Argo. Links, labels
// and error messages are text, so they use a shade of Argo's hue that reaches
// 4.5:1. See docs/design/design-system.md. No other colours.

type Tokens = Record<string, string>;

// Argo CD's status colours (ui/src/app/shared/components/colors.ts). For icons and
// edges only: as text, some are too faint to read.
const STATUS: Tokens = {
    success: '#18BE94',
    running: '#0DADEA',
    paused: '#766F94',
    failed: '#E96D76',
    unknown: '#CCD6DD'
};

const LIGHT: Tokens = {
    ...STATUS,
    // Argo's themed tokens
    'bg-1': '#DEE6EB',
    'bg-2': '#FFFFFF',
    'ground': '#EFF3F5',
    'text-1': '#495763',
    'text-2': '#363C4A',
    'border': '#DEE6EB',
    // Coloured text
    'error': '#DF2B38',
    'link': '#007F8D',
    'label': '#667782',
    // Buttons and pills
    'btn-bg': '#5B6A75',
    'btn-hover': '#4A5761',
    'btn-fg': '#F8FBFB',
    'btn-off-bg': '#DEE6EB',
    'btn-off-fg': '#8FA4B1',
    'pill-on': '#007F8D'
};

const DARK: Tokens = {
    ...STATUS,
    'bg-1': '#100F0F',
    'bg-2': '#303237',
    'ground': '#28292A',
    'text-1': '#DEE6EB',
    'text-2': '#FFFFFF',
    'border': '#495763',
    'error': '#EB7880',
    'link': '#00ABBD',
    'label': '#8E9DA7',
    'btn-bg': '#5B6A75',
    'btn-hover': '#4A5761',
    'btn-fg': '#F8FBFB',
    'btn-off-bg': '#495763',
    'btn-off-fg': '#8E9DA7',
    'pill-on': '#007F8D'
};

const vars = (t: Tokens): string =>
    Object.keys(t)
        .map(k => `--pz-${k}:${t[k]}`)
        .join(';');

// var(--pz-<name>) for inline styles.
export const C = Object.keys(LIGHT).reduce((o, k) => Object.assign(o, {[k]: `var(--pz-${k})`}), {} as Record<keyof typeof LIGHT, string>);

const CSS = [
    // Light is the default, so a page without Argo's wrapper (tests) is light.
    `:root,.theme-light{${vars(LIGHT)}}`,
    `.theme-dark{${vars(DARK)}}`,
    // Spinner. Ours, not Font Awesome's fa-spin: FA 6 switches fa-spin off under
    // prefers-reduced-motion, and a frozen spinner reads as stuck. It keeps
    // turning, slower, when the OS asks for less motion.
    '@keyframes pauseSpin{to{transform:rotate(360deg)}}',
    '.pause-spin{display:inline-block;animation:pauseSpin 1s linear infinite}',
    '@media (prefers-reduced-motion:reduce){.pause-spin{animation-duration:2s}}',
    // Primary button: a dark grey pill in both themes.
    '.pz-btn{display:inline-block;cursor:pointer;font-size:13px;font-weight:500;letter-spacing:.03em;text-transform:uppercase;padding:8px 18px;border-radius:24px;',
    'background:var(--pz-btn-bg);color:var(--pz-btn-fg);user-select:none}',
    '.pz-btn:hover{background:var(--pz-btn-hover)}',
    '.pz-btn[aria-disabled=true]{cursor:not-allowed;background:var(--pz-btn-off-bg);color:var(--pz-btn-off-fg)}',
    // Duration pills: outlined, filled when chosen.
    '.pz-pill{cursor:pointer;flex:0 0 auto;min-width:48px;padding:0 14px;box-sizing:border-box;white-space:nowrap;text-align:center;font-size:13px;font-weight:500;',
    'text-transform:uppercase;line-height:32px;border-radius:16px;color:var(--pz-link);box-shadow:inset 0 0 0 1px var(--pz-link);transition:background .15s,color .15s}',
    '.pz-pill[aria-checked=true]{background:var(--pz-pill-on);color:var(--pz-btn-fg);box-shadow:none}',
    '.pz-link{cursor:pointer;color:var(--pz-link)}',
    '.pz-link[aria-disabled=true]{cursor:not-allowed;opacity:.6}',
    // Focus: a 2px teal ring, 2px out.
    '.pz-btn:focus-visible,.pz-pill:focus-visible,.pz-link:focus-visible{outline:2px solid var(--pz-link);outline-offset:2px}',
    // Two columns, stacked when the panel (not the window) is narrow.
    '.pz-wrap{container-type:inline-size}',
    '.pz-cols{display:flex;gap:30px;align-items:flex-start}',
    '.pz-cols>.pz-col{display:flex;flex-direction:column;gap:30px;min-width:0}',
    '.pz-cols>.pz-col-main{flex:5 1 0}',
    '.pz-cols>.pz-col-side{flex:4 1 0}',
    '@container (max-width:900px){.pz-cols{flex-direction:column;align-items:stretch}}'
].join('');

// Inject the theme and spinner styles once.
export function ensureStyles(): void {
    try {
        if (document.getElementById('pause-ext-styles')) return;
        const st = document.createElement('style');
        st.id = 'pause-ext-styles';
        st.textContent = CSS;
        document.head.appendChild(st);
    } catch {
        // No document to style: nothing to do.
    }
}
