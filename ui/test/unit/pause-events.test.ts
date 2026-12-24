import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import type {Application, KubeEvent} from '../../src/types/argo';

// The Argo CD client, faked: one namespace whose force-downtime and event list
// each test sets.
const fake = vi.hoisted(() => ({forceDowntime: '', forceUptime: '', events: [] as KubeEvent[], eventReads: 0}));
vi.mock('../../src/api/client', () => ({
    destNamespace: () => 'team-a-dev',
    getResource: async () => ({
        apiVersion: 'v1',
        kind: 'Namespace',
        metadata: {
            name: 'team-a-dev',
            annotations: Object.assign(
                {'namespace-pause/enabled': 'true', 'downscaler/uptime': 'Mon-Sun 00:00-24:00 UTC'},
                fake.forceDowntime ? {'downscaler/force-downtime': fake.forceDowntime} : {},
                fake.forceUptime ? {'downscaler/force-uptime': fake.forceUptime} : {}
            )
        }
    }),
    getTree: async () => ({nodes: []}),
    getEvents: async () => {
        fake.eventReads++;
        return {items: fake.events};
    },
    getTargetManifest: async () => null,
    runAction: async () => ({})
}));

import {getStatus} from '../../src/api/status';

// Each test gets its own Application, because the event cache lives for the page.
let n = 0;
let app: Application;
const newApp = () => ({metadata: {name: `demo-${++n}`, namespace: 'argocd'}, spec: {destination: {namespace: 'team-a-dev'}}}) as unknown as Application;
const event = (user: string, action: string, at: string, ns = 'team-a-dev'): KubeEvent =>
    ({reason: 'ResourceActionRan', message: `${user} ran action ${action} on resource /Namespace/${ns}`, lastTimestamp: at}) as KubeEvent;

beforeEach(() => {
    vi.useFakeTimers();
    fake.forceDowntime = '';
    fake.forceUptime = '';
    fake.events = [];
    fake.eventReads = 0;
    app = newApp();
});
afterEach(() => vi.useRealTimers());

describe('who paused it, across pauses', () => {
    test('a second open-ended pause names the new person, not the first', async () => {
        vi.setSystemTime(new Date('2026-12-20T06:00:00Z'));
        fake.forceDowntime = 'true';
        fake.events = [event('kim', 'pause', '2026-12-20T06:00:00Z')];
        expect((await getStatus(app)).pausedBy).toBe('kim');

        // Resumed, then sam pauses open-ended five minutes later.
        vi.setSystemTime(new Date('2026-12-20T06:05:00Z'));
        fake.forceDowntime = '';
        await getStatus(app);
        fake.forceDowntime = 'true';
        fake.events.push(event('sam', 'resume', '2026-12-20T06:04:00Z'), event('sam', 'pause', '2026-12-20T06:05:00Z'));
        // Within the minute the old list may still show; after it, sam.
        vi.setSystemTime(new Date('2026-12-20T06:06:01Z'));
        expect((await getStatus(app)).pausedBy).toBe('sam');
    });

    test('a timed pause whose event lands late is named once it arrives, even with an older pause in the list', async () => {
        vi.setSystemTime(new Date('2026-12-20T06:47:00Z'));
        fake.forceDowntime = '2026-12-20T06:47:00Z - 2026-12-20T08:47:00Z';
        fake.events = [event('kim', 'pause', '2026-12-20T05:00:00Z')];
        expect((await getStatus(app)).pausedBy).toBe('');

        fake.events.push(event('sam', 'pause', '2026-12-20T06:47:10Z'));
        vi.setSystemTime(new Date('2026-12-20T06:48:01Z'));
        expect((await getStatus(app)).pausedBy).toBe('sam');

        // Found: no more reads for this pause.
        const reads = fake.eventReads;
        vi.setSystemTime(new Date('2026-12-20T07:30:00Z'));
        expect((await getStatus(app)).pausedBy).toBe('sam');
        expect(fake.eventReads).toBe(reads);
    });

    test('a pause in a namespace whose name only starts the same does not count', async () => {
        vi.setSystemTime(new Date('2026-12-20T06:47:00Z'));
        fake.forceDowntime = '2026-12-20T06:47:00Z - 2026-12-20T08:47:00Z';
        fake.events = [event('kim', 'pause', '2026-12-20T06:47:05Z', 'team-a-dev-2')];
        expect((await getStatus(app)).pausedBy).toBe('');
    });

    test('who resumed it is named too, and read once', async () => {
        vi.setSystemTime(new Date('2026-12-20T06:47:30Z'));
        fake.forceUptime = '2026-12-20T06:47:00Z - 2026-12-20T08:47:00Z';
        fake.events = [event('kim', 'pause', '2026-12-20T06:46:30Z'), event('sam', 'resume', '2026-12-20T06:47:01Z')];
        const st = await getStatus(app);
        expect([st.resumedBy, st.pausedBy, st.exception]).toEqual(['sam', '', 'resumed']);
        await getStatus(app);
        expect(fake.eventReads).toBe(1);
    });

    test('on its schedule, the events are not read at all', async () => {
        await getStatus(app);
        expect(fake.eventReads).toBe(0);
    });
});
