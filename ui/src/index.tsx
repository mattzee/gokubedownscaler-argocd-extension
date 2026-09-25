// Entry point for the environment-parking extension: registers a status-panel
// item with its flyout, and the "Parking" app view.
//
// It has no backend of its own. It reads the Application's Namespace, workloads
// and pods through Argo's API, works out the parking state here, and writes
// through Argo resource actions on the Namespace (start, park, clear), so Argo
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
    window.extensionsAPI.registerStatusPanelExtension(StatusPanel, 'Parking', 'environment-parking', Flyout);
    window.extensionsAPI.registerAppViewExtension(AppView, 'Parking', 'fa-power-off', shouldDisplay);
} else {
    console.error('parking extension: window.extensionsAPI not present');
}
