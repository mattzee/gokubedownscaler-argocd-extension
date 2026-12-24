import {describe, expect, test} from 'vitest';
import {countText, MAX_ROWS, moreLine, serviceRows, sortRows, summaryLine, waitingByWorkload, waitingLine, type ServiceRow} from '../../src/core/services';
import {actionUser, scheduleSourceOf} from '../../src/core/status';
import type {Workload} from '../../src/core/workloads';
import type {KubeObject, ResourceNode} from '../../src/types/argo';

const w = (kind: string, name: string, desired: number, ready: number, extra?: Partial<Workload>): Workload =>
    Object.assign({kind, name, desired, ready, paused: false, owner: '', ownerKind: '', ownerName: '', original: null}, extra || {});

const row = (rows: ServiceRow[], name: string) => rows.find(r => r.name === name) as ServiceRow;

describe('serviceRows while pausing', () => {
    test('a service with copies left is Stopping, with its original count', () => {
        const rows = serviceRows([w('Deployment', 'web', 0, 1, {original: 2})], 'down');
        expect(row(rows, 'web')).toMatchObject({state: 'stopping', ready: 1, wanted: 2, type: 'Deployment'});
        expect(countText(row(rows, 'web'))).toBe('1 of 2');
    });

    test('Stopping stays until its copies reach zero, then it is Paused', () => {
        expect(serviceRows([w('Deployment', 'api', 0, 0, {original: 2, paused: true})], 'down')[0]).toMatchObject({state: 'paused', wanted: 2});
        expect(serviceRows([w('Deployment', 'api', 2, 0)], 'down')[0].state).toBe('stopping');
    });

    test('a paused PostgreSQL shows Paused with no count', () => {
        const r = serviceRows([w('Cluster', 'orders-db', 0, 0, {paused: true, wakesTo: 3})], 'down')[0];
        expect(r).toMatchObject({state: 'paused', type: 'PostgreSQL', wanted: null});
        expect(countText(r)).toBe('');
    });

    test('an operator service is one row, with the count read from its own resource', () => {
        const ws = [
            w('StatefulSet', 'cache-a', 0, 0, {ownerKind: 'RedisReplication', ownerName: 'cache'}),
            w('StatefulSet', 'cache-b', 0, 0, {ownerKind: 'RedisReplication', ownerName: 'cache'})
        ];
        const rows = serviceRows(ws, 'down', null, {'RedisReplication/cache': 3});
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({name: 'cache', type: 'Redis', state: 'paused', wanted: 3});
    });

    test('without its own resource read, an operator row has no count', () => {
        const rows = serviceRows([w('StatefulSet', 'queue-server', 0, 0, {ownerKind: 'RabbitmqCluster', ownerName: 'queue'})], 'down');
        expect(rows[0]).toMatchObject({name: 'queue', type: 'RabbitMQ', wanted: null});
    });

    test('an operator resource with no count of its own keeps the counts its workloads recorded', () => {
        const ws = [
            w('StatefulSet', 'cache-a', 0, 0, {ownerKind: 'RedisReplication', ownerName: 'cache', original: 2}),
            w('StatefulSet', 'cache-b', 0, 0, {ownerKind: 'RedisReplication', ownerName: 'cache', original: 1})
        ];
        expect(serviceRows(ws, 'down', null, {'RedisReplication/cache': null})[0]).toMatchObject({state: 'paused', wanted: 3});
        // Resuming: it is coming back to 3, not 0.
        expect(serviceRows(ws, 'up', null, {'RedisReplication/cache': null})[0]).toMatchObject({state: 'starting', wanted: 3});
    });
});

describe('serviceRows while resuming', () => {
    test('coming back from zero: Starting, towards the recorded original', () => {
        expect(serviceRows([w('Deployment', 'worker', 0, 0, {original: 1, paused: true})], 'up')[0]).toMatchObject({state: 'starting', wanted: 1});
    });

    test('a PostgreSQL still asleep: Starting, towards the copies it wakes up with', () => {
        const r = serviceRows([w('Cluster', 'orders-db', 0, 0, {paused: true, wakesTo: 3})], 'up')[0];
        expect(r).toMatchObject({state: 'starting', wanted: 3});
        expect(countText(r)).toBe('0 of 3');
    });

    test('some copies ready: Starting; all ready: Running', () => {
        expect(serviceRows([w('StatefulSet', 'queue', 3, 1)], 'up')[0]).toMatchObject({state: 'starting', ready: 1, wanted: 3});
        expect(serviceRows([w('Deployment', 'api', 2, 2)], 'up')[0]).toMatchObject({state: 'running', ready: 2, wanted: 2});
    });

    test('a pod the cluster has not placed makes the row Waiting, with how long', () => {
        const rows = serviceRows([w('StatefulSet', 'search-es', 3, 0, {ownerKind: 'Elasticsearch', ownerName: 'search'})], 'up', {'StatefulSet/search-es': 1000});
        expect(rows[0]).toMatchObject({name: 'search', type: 'Elasticsearch', state: 'waiting', waitingSince: 1000});
    });
});

describe('waitingByWorkload', () => {
    const node = (kind: string, name: string, parent?: [string, string], extra?: Partial<ResourceNode>): ResourceNode =>
        Object.assign({kind, name, namespace: 'team-a-dev', parentRefs: parent ? [{kind: parent[0], name: parent[1]}] : undefined}, extra || {});
    const unplaced = (name: string, parent: [string, string], createdAt: string) =>
        node('Pod', name, parent, {group: '', createdAt, info: [{name: 'Status Reason', value: 'Pending'}]});

    test('follows a pod to its ReplicaSet and on to the Deployment', () => {
        const nodes = [node('ReplicaSet', 'web-7d9', ['Deployment', 'web']), unplaced('web-7d9-x', ['ReplicaSet', 'web-7d9'], '2026-07-15T09:54:00Z')];
        expect(waitingByWorkload(nodes)).toEqual({'Deployment/web': Date.parse('2026-07-15T09:54:00Z')});
    });

    test('a StatefulSet pod maps straight to it, keeping the oldest wait', () => {
        const nodes = [unplaced('data-0', ['StatefulSet', 'data'], '2026-07-15T09:50:00Z'), unplaced('data-1', ['StatefulSet', 'data'], '2026-07-15T09:55:00Z')];
        expect(waitingByWorkload(nodes)['StatefulSet/data']).toBe(Date.parse('2026-07-15T09:50:00Z'));
    });

    test('a pod with a node, or one already running, is not waiting', () => {
        const placed = node('Pod', 'data-0', ['StatefulSet', 'data'], {
            info: [
                {name: 'Status Reason', value: 'Pending'},
                {name: 'Node', value: 'n1'}
            ]
        });
        const running = node('Pod', 'data-1', ['StatefulSet', 'data'], {info: [{name: 'Status Reason', value: 'Running'}]});
        expect(waitingByWorkload([placed, running])).toEqual({});
    });
});

describe('the list around the rows', () => {
    const r = (name: string, state: ServiceRow['state']): ServiceRow => ({key: name, name, type: 'Deployment', state, ready: 0, wanted: 1, waitingSince: null});

    test('changing and stuck rows sort first, waiting at the very top', () => {
        expect(sortRows([r('a', 'running'), r('b', 'starting'), r('c', 'waiting'), r('d', 'paused')]).map(x => x.name)).toEqual(['c', 'b', 'a', 'd']);
    });

    test('after six rows, a line says how many more and what they are doing', () => {
        expect(MAX_ROWS).toBe(6);
        expect(moreLine([r('a', 'running'), r('b', 'running')])).toBe('2 more services, all running.');
        expect(moreLine([r('a', 'paused'), r('b', 'paused')])).toBe('2 more services, all paused.');
        expect(moreLine([r('a', 'running'), r('b', 'paused')])).toBe('2 more services.');
    });

    test('the folded summary', () => {
        expect(summaryLine([r('a', 'running'), r('b', 'running')])).toBe('All 2 services are running.');
        expect(summaryLine([r('a', 'paused'), r('b', 'paused')])).toBe('All 2 services are paused.');
    });

    test('the waiting line is neutral about why, and says how long', () => {
        expect(waitingLine(0, 6 * 60000)).toBe('Waiting 6 minutes for the cluster to start it. Its events in Argo CD say why.');
        expect(waitingLine(0, 30000)).toBe('Waiting for the cluster to start it. Its events in Argo CD say why.');
    });
});

describe('actionUser', () => {
    const from = Date.parse('2026-07-15T09:35:00Z');
    const ev = (message: string, at: string) => ({reason: 'ResourceActionRan', message, lastTimestamp: at});

    test('the pause event at the start of the window names who', () => {
        expect(actionUser([ev('sam.lee ran action pause on resource /Namespace/team-a-dev', '2026-07-15T09:35:01Z')], 'pause', 'team-a-dev', from)).toBe('sam.lee');
    });

    test('an older pause, a resume, another namespace or an unknown user names nobody', () => {
        const events = [
            ev('kim ran action pause on resource /Namespace/team-a-dev', '2026-07-15T08:00:00Z'),
            ev('kim ran action resume on resource /Namespace/team-a-dev', '2026-07-15T09:35:00Z'),
            ev('kim ran action pause on resource /Namespace/team-b-dev', '2026-07-15T09:35:00Z'),
            ev('Unknown user ran action pause on resource /Namespace/team-a-dev', '2026-07-15T09:35:00Z')
        ];
        expect(actionUser(events, 'pause', 'team-a-dev', from)).toBe('');
    });

    test('an open-ended pause takes the latest pause event', () => {
        const events = [
            ev('kim ran action pause on resource /Namespace/team-a-dev', '2026-07-15T08:00:00Z'),
            ev('sam.lee ran action pause on resource /Namespace/team-a-dev', '2026-07-15T09:00:00Z')
        ];
        expect(actionUser(events, 'pause', 'team-a-dev', null)).toBe('sam.lee');
    });
});

describe('where the schedule is defined', () => {
    const ns = (uptime?: string): KubeObject => ({apiVersion: 'v1', kind: 'Namespace', metadata: {name: 'team-a-dev', annotations: uptime ? {'downscaler/uptime': uptime} : {}}});
    const UP = 'Mon-Fri 07:00-19:00 Pacific/Auckland';

    test('Git when its manifest has the same running hours', () => expect(scheduleSourceOf(ns(UP), UP)).toBe('git'));
    test('the cluster when Git has different running hours', () => expect(scheduleSourceOf(ns('Mon-Fri 09:00-17:00 Pacific/Auckland'), UP)).toBe('cluster'));
    test('the cluster when Git has none', () => expect(scheduleSourceOf(ns(), UP)).toBe('cluster'));
    test('the cluster when Git has no manifest for the namespace', () => expect(scheduleSourceOf(null, UP)).toBe('cluster'));
    test("nothing when Argo CD couldn't show the manifest", () => expect(scheduleSourceOf(undefined, UP)).toBe(''));
});
