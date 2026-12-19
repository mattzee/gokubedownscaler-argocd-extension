import * as React from 'react';
import type {ArgoError} from '../api/client';
import {getStatus} from '../api/status';
import type {ParkingStatus} from '../core/status';
import type {Application} from '../types/argo';

// Transient feedback after an action. atState is the state the notice
// describes, so a poll can retire it once the namespace moves on.
export interface Notice {
    kind: 'busy' | 'ok' | 'warn' | 'err';
    text: string;
    atState?: string;
}

export type ActionFn = (app: Application, before: Partial<ParkingStatus>) => Promise<ParkingStatus>;
export type ActionLabel = 'start' | 'park' | 'clear';

export function useParking(application: Application) {
    const [status, setStatus] = React.useState<ParkingStatus | null>(null);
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

    const refresh = React.useCallback(() => {
        setError(null);
        getStatus(appRef.current)
            .then(s => {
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
        const before: Partial<ParkingStatus> = statusRef.current || {};
        setBusy(true);
        setError(null);
        setNotice({kind: 'busy', text: 'Applying…'});
        fn(appRef.current, before)
            .then(after => {
                setStatus(after);
                const fuBefore = before.forceUptime || '';
                const fdBefore = before.forceDowntime || '';
                const fu = after.forceUptime || '';
                const fd = after.forceDowntime || '';
                const ok = (text: string) => setNotice({kind: 'ok', text, atState: after.state});
                const warn = (text: string) => setNotice({kind: 'warn', text, atState: after.state});
                if (fu === fuBefore && fd === fdBefore) {
                    // Nothing changed: explain why rather than silently "succeeding".
                    if (label === 'park') {
                        warn('Nothing changed. The pause window was not written; check the events on the Namespace in Argo CD.');
                    } else if (label === 'clear') {
                        warn('Nothing changed. Both force keys are still set, so the clear did not take. Check the events on the Namespace in Argo CD; it is still misconfigured.');
                    } else {
                        warn('No change — the annotations were already in this state.');
                    }
                } else if (fu !== fuBefore && fu) {
                    ok('Resume window written. The downscaler resumes the namespace on its next scan — nothing has scaled yet.');
                } else if (fd !== fdBefore && fd) {
                    // "true" is an open-ended pause, not a window.
                    ok(
                        fd.toLowerCase() === 'true'
                            ? 'Paused indefinitely. The downscaler pauses the namespace on its next scan — nothing has scaled yet.'
                            : 'Pause window written. The downscaler pauses the namespace on its next scan — nothing has scaled yet.'
                    );
                } else {
                    // Force keys were dropped: the schedule alone now decides.
                    ok('Force annotations cleared; the schedule now decides.');
                }
            })
            .catch((err: ArgoError) => {
                if (err.timeout) {
                    // The request may have reached Argo CD before the answer was
                    // lost, so the action may have run. Say so, and read the state.
                    setNotice({kind: 'warn', text: `${err.message} The action may still have been applied; the panel refreshes on its own.`});
                    refreshRef.current();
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
