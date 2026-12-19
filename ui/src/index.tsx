// Entry point for the namespace pause extension: registers a status-panel item
// with its flyout, and the "Pause" app view.
//
// It has no backend of its own. It reads the Application's Namespace, workloads
// and pods through Argo's API, works out the pause state here, and writes
// through Argo resource actions on the Namespace (resume, pause, clear), so Argo
// RBAC and Argo's audit events cover every change.
//
// The extension runs on React 16 (Argo CD 3.3-3.4) and React 19 (3.5). It never
// bundles React: `React` and `ReactDOM` come from the globals Argo provides.

import {shouldDisplay} from './api/status';
import {AppView} from './components/AppView';
import {Flyout} from './components/Flyout';
import {ensureSpinKeyframes} from './components/parts';
import {StatusPanel} from './components/StatusPanel';
import './types/extensions';

ensureSpinKeyframes();

if (window.extensionsAPI) {
    // 'environment-parking' is the registration id, kept through the pause rename.
    window.extensionsAPI.registerStatusPanelExtension(StatusPanel, 'Pause', 'environment-parking', Flyout);
    window.extensionsAPI.registerAppViewExtension(AppView, 'Pause', 'fa-pause-circle', shouldDisplay);
} else {
    console.error('parking extension: window.extensionsAPI not present');
}
