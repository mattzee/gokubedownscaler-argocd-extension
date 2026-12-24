import {expect, test} from 'vitest';
import type {KubeObject} from '../../src/types/argo';
import {podCounts, workloadOf} from '../../src/core/workloads';
import {ANN, deploy, pausedDeploy, pod, sts} from '../fixtures';

test('workloadOf: a stale original-replicas on a running workload is not paused', () => {
    // Seen in testing: rabbitmq-server and redis at 1/1 still carrying the annotation.
    expect(workloadOf(sts('rabbitmq-server', 1, 1, {[ANN.orig]: '1'}))).toMatchObject({desired: 1, ready: 1, paused: false});
    expect(workloadOf(pausedDeploy('web', 2))).toMatchObject({desired: 0, paused: true});
});

test('workloadOf: CloudNativePG hibernation is paused; unset replicas means 1', () => {
    const cnpg: KubeObject = {
        apiVersion: 'postgresql.cnpg.io/v1',
        kind: 'Cluster',
        metadata: {name: 'pg', annotations: {'cnpg.io/hibernation': 'on'}},
        spec: {instances: 3},
        status: {readyInstances: 0}
    };
    expect(workloadOf(cnpg)).toMatchObject({kind: 'Cluster', desired: 0, paused: true, wakesTo: 3});
    const d = deploy('web', 1, 1);
    delete d.spec!.replicas;
    expect(workloadOf(d)).toMatchObject({desired: 1});
});

test("podCounts: finished pods don't count, terminating ones do, unscheduled pending ones wait for a node", () => {
    const pods = [pod('a', 'Running'), pod('b', 'Completed'), pod('c', 'Terminating'), pod('d', 'Pending', ''), pod('e', 'ContainerCreating')];
    expect(podCounts(pods)).toEqual({runningPods: 4, otherPods: 0, pendingPods: 2, unschedulablePods: 1});
});

test("podCounts: a DaemonSet's or a Job's pods are counted apart, because pausing doesn't stop them", () => {
    const owned = (kind: string) => ({...pod(kind, 'Running'), parentRefs: [{kind, name: 'x'}]});
    expect(podCounts([owned('DaemonSet'), owned('Job'), owned('StatefulSet'), owned('ReplicaSet')])).toMatchObject({runningPods: 2, otherPods: 2});
});
