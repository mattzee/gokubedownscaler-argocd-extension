import type {Application, ApplicationTree, KubeObject} from '../types/argo';

// Everything goes through Argo's own API as the signed-in user, so Argo RBAC
// decides what each person may see and do. No backend of our own.
//   read   GET  /api/v1/applications/{app}/resource       the Namespace, each workload
//          GET  /api/v1/applications/{app}/resource-tree  pods
//   write  POST /api/v1/applications/{app}/resource/actions/v2
//          start | park | clear on the Namespace (Lua in argocd-cm; RBAC
//          action//Namespace/<action>)
// The Namespace has to be declared in the Application's Git source: Argo only
// reads or acts on resources that are nodes in the Application's tree.
const API = '/api/v1';
// Marks our calls apart from the Argo UI's own, in server logs and in tests.
const EXT_HEADER = {'X-Argo-Extension': 'parking'};

export type ArgoError = Error & {status?: number};

export interface ResourceRef {
    group?: string;
    version?: string;
    kind: string;
    namespace?: string;
    name: string;
}

export type ActionParams = Record<string, string | number>;

const appNs = (app: Application | null | undefined): string => (app && app.metadata && app.metadata.namespace) || 'argocd';
const appPath = (app: Application): string => `${API}/applications/${encodeURIComponent(app.metadata.name)}`;
export const destNamespace = (app: Application | null | undefined): string => (app && app.spec && app.spec.destination && app.spec.destination.namespace) || '';
const query = (o: Record<string, string | null | undefined>): string =>
    Object.keys(o)
        .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(o[k] == null ? '' : (o[k] as string))}`)
        .join('&');

async function argo<T>(url: string, init?: RequestInit): Promise<T | null> {
    const res = await fetch(
        url,
        Object.assign({credentials: 'same-origin'}, init || {}, {
            headers: Object.assign({'Content-Type': 'application/json'}, EXT_HEADER)
        })
    );
    const text = await res.text();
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
