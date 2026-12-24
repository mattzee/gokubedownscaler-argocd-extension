// Shared by the integration tests and the screen tests (../screens): mounting one
// component of the built extension in the harness page, and the larger clusters.
import {test, type Page} from '@playwright/test';
import type {KubeObject} from '../../src/types/argo';
import {ANN, application, deploy, fixtures, HOUR, iso, JUL_NOW, MIN, NS, pausedDeploy, pod, span, sts} from '../fixtures';
import {fakeArgo, type FakeCluster, type FakeOptions} from './fake-argo';

export type Kind = 'statusPanel' | 'flyout' | 'appView';

// The harness globals, as the specs read them inside the page.
export interface HarnessWindow {
    React: {version: string};
    ReactJSXRuntime?: unknown;
    __pause?: {loaded: boolean; registered: Record<Kind, unknown>};
    __mountPause(kind: Kind, application: unknown): void;
}

export async function open(page: Page, kind: Kind) {
    const {react, framing, styles} = test.info().project.metadata;
    await page.goto(`/test/integration/harness.html?react=${react}&framing=${framing}${styles ? '&styles=' + styles : ''}`);
    await page.waitForFunction(k => {
        const w = window as unknown as HarnessWindow;
        return !!(w.__pause && w.__pause.registered[k]);
    }, kind);
    await page.evaluate(({kind, application}) => (window as unknown as HarnessWindow).__mountPause(kind, application), {kind, application});
}

// Serve `cluster`, mount `kind`, return the fake's state (calls, cluster).
export async function mount(page: Page, kind: Kind, cluster: FakeCluster, opts?: FakeOptions) {
    const fake = await fakeArgo(page, cluster, opts);
    await open(page, kind);
    return fake;
}

export const pausedAnn = fixtures.paused.annotations as Record<string, string>;

// A StatefulSet run by an operator resource, and that resource.
const ownedBy = (w: KubeObject, apiVersion: string, kind: string, name: string): KubeObject => ({
    ...w,
    metadata: {...w.metadata!, ownerReferences: [{apiVersion, kind, name, controller: true}]}
});
const operator = (apiVersion: string, kind: string, name: string, ann?: Record<string, string>): KubeObject => ({
    apiVersion,
    kind,
    metadata: {name, namespace: NS, annotations: ann || {}}
});
export const pgCluster = (name: string, instances: number, ready: number, hibernated: boolean): KubeObject => ({
    apiVersion: 'postgresql.cnpg.io/v1',
    kind: 'Cluster',
    metadata: {name, namespace: NS, annotations: hibernated ? {'cnpg.io/hibernation': 'on'} : {}},
    spec: {instances},
    status: {readyInstances: ready}
});
const REDIS = 'redis.redis.opstreelabs.in/v1beta2',
    ES = 'elasticsearch.k8s.elastic.co/v1';

// Pausing: two services still stopping, three already paused, one of them run by an operator.
export const pausingMix: FakeCluster = {
    now: JUL_NOW,
    annotations: {...pausedAnn, [ANN.fd]: span(JUL_NOW - 40_000, JUL_NOW + HOUR)},
    workloads: [
        deploy('web', 0, 1, {[ANN.orig]: '2'}),
        deploy('worker', 0, 1, {[ANN.orig]: '1'}),
        pausedDeploy('api', 2),
        ownedBy(sts('cache-redis', 0, 0), REDIS, 'RedisReplication', 'cache'),
        pgCluster('orders-db', 1, 0, true)
    ],
    owners: [operator(REDIS, 'RedisReplication', 'cache', {[ANN.orig]: '3'})],
    pods: [pod('web-1', 'Running'), pod('worker-1', 'Running')]
};

// Resuming: an Elasticsearch waiting for a node, one service starting, eight running.
const running = Array.from({length: 8}, (_, i) => deploy(`svc-${i + 1}`, 2, 2));
export const resumingStuck: FakeCluster = {
    now: JUL_NOW,
    annotations: {...pausedAnn, [ANN.fu]: span(JUL_NOW - 9 * MIN, JUL_NOW + 2 * HOUR)},
    workloads: [ownedBy(sts('search-es-default', 3, 0), ES, 'Elasticsearch', 'search'), deploy('reports', 1, 0), ...running],
    owners: [operator(ES, 'Elasticsearch', 'search')],
    pods: [
        {
            ...pod('search-es-default-0', 'Pending', ''),
            parentRefs: [{group: 'apps', kind: 'StatefulSet', namespace: NS, name: 'search-es-default'}],
            createdAt: iso(JUL_NOW - 6 * MIN)
        },
        pod('reports-1', 'ContainerCreating')
    ]
};

// Paused by a person 25 minutes ago.
export const byPerson = (events: FakeCluster['events']): FakeCluster => ({
    ...fixtures.paused,
    annotations: {...pausedAnn, [ANN.fd]: span(JUL_NOW - 25 * MIN, JUL_NOW + HOUR)},
    events
});
