import * as React from 'react';
import type {ArgoError} from '../api/client';
import {getStatus} from '../api/status';
import type {PauseStatus} from '../core/status';
import type {Application} from '../types/argo';

// Transient feedback after an action. atState is the state the notice
// describes, so a poll can retire it once the namespace moves on.
export interface Notice {
    kind: 'busy' | 'ok' | 'warn' | 'err';
    text: string;
    atState?: string;
}

export type ActionFn = (app: Application, before: Partial<PauseStatus>) => Promise<PauseStatus>;
export type ActionLabel = 'resume' | 'pause' | 'clear';

export function usePause(application: Application) {
    const [status, setStatus] = React.useState<PauseStatus | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState<Notice | null>(null);

    // Argo's Application page re-renders off a watch stream and hands down a
    // fresh `application` object on each render. Keying the callback on the
    // object would tear down and recreate the poll on every render, so key it on
    // a stable primitive (namespace/name) and read the live app through a ref.
    const appKey = application && application.metadata ? `${application.metadata.namespace || 'argocd'}/${application.metadata.name}` : '';
    const appRef = React.useRef(application);
    // eslint-disable-next-line react-hooks/refs -- kept in step with each render on purpose
    appRef.current = application;
    // act() reads the latest status through a ref so its identity stays stable
    // and it never closes over a stale "before" snapshot.
    const statusRef = React.useRef(status);
    // eslint-disable-next-line react-hooks/refs -- kept in step with each render on purpose
    statusRef.current = status;
    // Synchronous in-flight flag for the re-entry guard in act().
    const busyRef = React.useRef(false);
    // Counts actions starting and finishing. A refresh that one overtook would put
    // the old state back, so its answer is dropped.
    const actionRef = React.useRef(0);

    const refresh = React.useCallback(() => {
        setError(null);
        const asked = actionRef.current;
        getStatus(appRef.current)
            .then(s => {
                if (asked !== actionRef.current) return;
                // Retire an ok/warn banner once the state it described has moved
                // on, so it stays long enough to read but never lingers.
                setNotice(n => {
                    if (n && (n.kind === 'ok' || n.kind === 'warn') && n.atState !== undefined && n.atState !== s.state) {
                        return null;
                    }
                    return n;
                });
                setStatus(s);
            })
            .catch((err: Error) => setError(err.message));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- appKey is the identity; the app is read through appRef
    }, [appKey]);

    // act() refreshes after a timeout; it reads refresh through a ref to keep its identity stable.
    const refreshRef = React.useRef(refresh);
    // eslint-disable-next-line react-hooks/refs -- kept in step with each render on purpose
    refreshRef.current = refresh;

    React.useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the first read starts with the mount, then the poll takes over
        refresh();
        const t = setInterval(refresh, 5000);
        return () => clearInterval(t);
    }, [refresh]);

    // act runs a mutation, then reports what actually changed. It compares the
    // force-* annotations before and after, so the UI never claims success on a
    // write that did nothing, and says the annotation is written but nothing has
    // scaled yet.
    const act = React.useCallback((fn: ActionFn, label: ActionLabel) => {
        // Re-entry guard through a ref, not the `busy` state: two rapid clicks in
        // the same render both see busy === false, so a state-only gate lets a
        // double-click fire two mutations. The ref flips synchronously.
        if (busyRef.current) return;
        busyRef.current = true;
        actionRef.current++;
        const before: Partial<PauseStatus> = statusRef.current || {};
        setBusy(true);
        setError(null);
        setNotice({kind: 'busy', text: 'Applying…'});
        fn(appRef.current, before)
            .then(after => {
                actionRef.current++;
                setStatus(after);
                const fuBefore = before.forceUptime || '';
                const fdBefore = before.forceDowntime || '';
                const fu = after.forceUptime || '';
                const fd = after.forceDowntime || '';
                const ok = (text: string) => setNotice({kind: 'ok', text, atState: after.state});
                const warn = (text: string) => setNotice({kind: 'warn', text, atState: after.state});
                if (fu === fuBefore && fd === fdBefore) {
                    // Nothing changed: explain why rather than silently "succeeding".
                    if (label === 'pause') {
                        warn("Nothing changed. The pause wasn't saved. Try again, or check the namespace's events in Argo CD.");
                    } else if (label === 'clear') {
                        warn("Nothing changed. The two settings are still there, so it still needs attention. Check the namespace's events in Argo CD.");
                    } else {
                        warn('Nothing changed. It was already set this way.');
                    }
                } else if (fu !== fuBefore && fu) {
                    ok('Resume saved. Its services start within a minute or two.');
                } else if (fd !== fdBefore && fd) {
                    // "true" is an open-ended pause, not a window.
                    ok(
                        fd.toLowerCase() === 'true'
                            ? 'Paused until someone resumes it. Its services stop within a minute or two.'
                            : 'Pause saved. Its services stop within a minute or two.'
                    );
                } else {
                    // Force keys were dropped: the schedule alone now decides.
                    ok('Back on its normal schedule.');
                }
            })
            .catch((err: ArgoError) => {
                if (err.timeout) {
                    // The request may have reached Argo CD before the answer was
                    // lost, so the action may have run. Say so, and read the state.
                    setNotice({kind: 'warn', text: `${err.message} The change may still have gone through. This panel updates on its own.`});
                    refreshRef.current();
                    return;
                }
                if (err.saved) {
                    setNotice({kind: 'warn', text: `Saved, but the panel couldn't refresh: ${err.message} It tries again on its own.`, atState: before.state});
                    return;
                }
                setError(err.message);
                setNotice({kind: 'err', text: err.message});
            })
            .finally(() => {
                busyRef.current = false;
                setBusy(false);
            });
    }, []);

    return {status, error, busy, notice, setNotice, refresh, act};
}
