import type {Application, ApplicationTree, EventList, KubeObject} from '../types/argo';

// Everything goes through Argo's own API as the signed-in user, so Argo RBAC
// decides what each person may see and do. No backend of our own.
//   read   GET  /api/v1/applications/{app}/resource       the Namespace, each workload
//          GET  /api/v1/applications/{app}/resource-tree  pods
//   write  POST /api/v1/applications/{app}/resource/actions/v2
//          resume | pause | clear on the Namespace (Lua in argocd-cm; RBAC
//          action//Namespace/<action>)
// The Namespace has to be declared in the Application's Git source: Argo only
// reads or acts on resources that are nodes in the Application's tree.
//
// Argo CD can run under a path, such as /argocd. It puts that path in the page's
// <base href>, and its own UI adds it to every call too.
function apiRoot(): string {
    const base = typeof document === 'undefined' ? null : document.querySelector('base');
    return `${((base && base.getAttribute('href')) || '').replace(/\/+$/, '')}/api/v1`;
}
// The extension's id, kept through the pause rename. Marks our calls apart from the Argo UI's own, in server logs and in tests.
const EXT_HEADER = {'X-Argo-Extension': 'parking'};

// status: the HTTP status Argo CD answered with. timeout: no answer at all.
// saved: the action itself worked, and only reading the result back failed.
export type ArgoError = Error & {status?: number; timeout?: boolean; saved?: boolean};

// How long to wait for Argo CD before giving up on a request. Without a limit,
// a lost response (argocd-server restarting mid-call) would wait forever.
export const REQUEST_TIMEOUT_MS = 15000;

export interface ResourceRef {
    group?: string;
    version?: string;
    kind: string;
    namespace?: string;
    name: string;
}

export type ActionParams = Record<string, string | number>;

const appNs = (app: Application | null | undefined): string => (app && app.metadata && app.metadata.namespace) || 'argocd';
const appPath = (app: Application): string => `${apiRoot()}/applications/${encodeURIComponent(app.metadata.name)}`;
export const destNamespace = (app: Application | null | undefined): string => (app && app.spec && app.spec.destination && app.spec.destination.namespace) || '';
const query = (o: Record<string, string | null | undefined>): string =>
    Object.keys(o)
        .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(o[k] == null ? '' : (o[k] as string))}`)
        .join('&');

async function argo<T>(url: string, init?: RequestInit): Promise<T | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let res: Response;
    let text: string;
    try {
        res = await fetch(
            url,
            Object.assign({credentials: 'same-origin'}, init || {}, {
                headers: Object.assign({'Content-Type': 'application/json'}, EXT_HEADER),
                signal: controller.signal
            })
        );
        text = await res.text();
    } catch (e) {
        if (controller.signal.aborted) {
            const err: ArgoError = new Error(`Argo CD didn't answer within ${REQUEST_TIMEOUT_MS / 1000} seconds.`);
            err.timeout = true;
            throw err;
        }
        throw e;
    } finally {
        clearTimeout(timer);
    }
    let body = null;
    try {
        body = text ? JSON.parse(text) : null;
    } catch {
        // Not JSON: treated as no body.
    }
    if (!res.ok) {
        const err: ArgoError = new Error((body && (body.message || body.error)) || `${res.status} ${res.statusText}`);
        err.status = res.status;
        throw err;
    }
    return body;
}

export async function getResource(app: Application, ref: ResourceRef): Promise<KubeObject> {
    const b = await argo<{manifest: string}>(
        `${appPath(app)}/resource?` +
            query({
                appNamespace: appNs(app),
                namespace: ref.namespace || '',
                resourceName: ref.name,
                version: ref.version || 'v1',
                kind: ref.kind,
                group: ref.group || ''
            })
    );
    return JSON.parse((b as {manifest: string}).manifest);
}

export const getTree = (app: Application): Promise<ApplicationTree | null> => argo<ApplicationTree>(`${appPath(app)}/resource-tree?` + query({appNamespace: appNs(app)}));

// The Application's events: the same list as Argo CD's Events tab.
export const getEvents = (app: Application): Promise<EventList | null> => argo<EventList>(`${appPath(app)}/events?` + query({appNamespace: appNs(app)}));

// The manifest Argo CD takes from Git for one resource (the "desired" side of
// its diff), or null when Git has none. Needs the same permission as reading
// the resource.
export async function getTargetManifest(app: Application, ref: ResourceRef): Promise<KubeObject | null> {
    const b = await argo<{items?: {targetState?: string}[]}>(
        `${appPath(app)}/managed-resources?` +
            query({
                appNamespace: appNs(app),
                namespace: ref.namespace || '',
                name: ref.name,
                version: ref.version || 'v1',
                kind: ref.kind,
                group: ref.group || ''
            })
    );
    // Anything but a list (an empty body, or a sign-in page from a proxy) says
    // nothing about Git, so it must not read as "Git has no manifest".
    if (!b || !Array.isArray(b.items)) throw new Error("Argo CD didn't answer with the namespace's Git manifest.");
    const item = b.items[0];
    return item && item.targetState ? JSON.parse(item.targetState) : null;
}

export function runAction(app: Application, action: string, params?: ActionParams): Promise<unknown> {
    return argo(`${appPath(app)}/resource/actions/v2`, {
        method: 'POST',
        body: JSON.stringify({
            name: app.metadata.name,
            appNamespace: appNs(app),
            namespace: '',
            resourceName: destNamespace(app),
            version: 'v1',
            kind: 'Namespace',
            group: '',
            action,
            resourceActionParameters: Object.keys(params || {}).map(k => ({name: k, value: String((params as ActionParams)[k])}))
        })
    });
}
