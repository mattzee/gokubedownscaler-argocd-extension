// The parts of the harness host shared by both React versions: a stand-in for
// window.extensionsAPI that captures what the extension registers, helpers the
// specs call to mount a component, and the loader for the built bundle.
//
// This is not the Argo UI. It is the smallest surface that runs the built
// extension on the globals Argo sets, with its API calls answered by
// fake-argo.ts through page.route().

const BUNDLE = '/dist/resources/extension-parking.js/extensions-parking.js';

// mount(el) returns {render(element), unmount()} for the React version in use.
export function installHarness(mount) {
    const registered = {statusPanel: null, flyout: null, appView: null};
    window.extensionsAPI = {
        registerStatusPanelExtension(component, title, id, flyout) {
            registered.statusPanel = {component, title, id};
            registered.flyout = {component: flyout};
        },
        registerAppViewExtension(component, title, icon, shouldDisplay) {
            registered.appView = {component, title, icon, shouldDisplay};
        }
    };
    window.__parking = {registered, flyoutOpened: 0, loaded: false};

    // Mount one registered component with an Application. Mounting the same
    // kind again re-renders the same root with the new props, as Argo does
    // when its watch stream hands down a fresh Application object.
    let current = null;
    window.__mountParking = function (kind, application) {
        const reg = registered[kind];
        if (!reg || !reg.component) throw new Error('not registered: ' + kind);
        const props = {
            application,
            tree: {nodes: []},
            openFlyout: () => {
                window.__parking.flyoutOpened++;
            }
        };
        const element = window.React.createElement(reg.component, props);
        if (!current || current.kind !== kind) {
            if (current) current.root.unmount();
            current = {kind, root: mount(document.getElementById('root'))};
        }
        current.root.render(element);
    };
}

// Load the built bundle the way argocd-server serves it: raw, as Argo CD
// 3.3-3.4 concatenate extension files, or wrapped in try/catch, as 3.5 does.
export async function loadExtension() {
    const framing = new URLSearchParams(location.search).get('framing') || 'raw';
    const src = await (await fetch(BUNDLE)).text();
    const script = document.createElement('script');
    script.textContent = framing === 'try' ? `try {\n${src}\n} catch (e) {\n  console.error(e);\n}` : src;
    document.head.appendChild(script);
    window.__parking.loaded = true;
}
