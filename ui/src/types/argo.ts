// The few Argo CD and Kubernetes shapes the extension reads. Only the fields we
// use are declared; Argo returns more.

export interface OwnerReference {
    kind: string;
    controller?: boolean;
}

export interface ObjectMeta {
    name: string;
    namespace?: string;
    annotations?: Record<string, string>;
    labels?: Record<string, string>;
    ownerReferences?: OwnerReference[];
}

// A live manifest, as GET /api/v1/applications/{app}/resource returns it.
export interface KubeObject {
    apiVersion?: string;
    kind: string;
    metadata?: ObjectMeta;
    spec?: {
        replicas?: number | null;
        instances?: number;
    };
    status?: {
        readyReplicas?: number;
        readyInstances?: number;
    };
}

// A node of the Application's resource tree. The tree carries no pod phase,
// only Argo's display info ("Status Reason", "Node", ...).
export interface ResourceNode {
    group?: string;
    version?: string;
    kind: string;
    namespace?: string;
    name: string;
    info?: {name: string; value?: string}[];
}

export interface ApplicationTree {
    nodes?: ResourceNode[];
}

// One entry of application.status.resources: a resource declared in Git.
export interface ResourceStatus {
    group?: string;
    version?: string;
    kind: string;
    name: string;
    namespace?: string;
    status?: string;
}

export interface Application {
    metadata: {name: string; namespace?: string};
    spec?: {
        project?: string;
        destination?: {namespace?: string; server?: string; name?: string};
    };
    status?: {resources?: ResourceStatus[]};
}
