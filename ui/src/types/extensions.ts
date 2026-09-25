import type * as React from 'react';
import type {Application, ApplicationTree} from './argo';

// The props Argo CD passes to each kind of extension component.
export interface StatusPanelProps {
    application: Application;
    openFlyout: () => void;
}

export interface FlyoutProps {
    application: Application;
}

export interface AppViewProps {
    application: Application;
    tree?: ApplicationTree;
}

// The part of window.extensionsAPI this extension calls.
export interface ExtensionsAPI {
    registerStatusPanelExtension(component: React.ComponentType<StatusPanelProps>, title: string, id: string, flyout?: React.ComponentType<FlyoutProps>): void;
    registerAppViewExtension(component: React.ComponentType<AppViewProps>, title: string, icon: string, shouldDisplay?: (app: Application) => boolean): void;
}

declare global {
    interface Window {
        extensionsAPI?: ExtensionsAPI;
    }
}
