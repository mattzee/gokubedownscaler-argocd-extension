import {expect, test} from 'vitest';
import {parkPlan} from '../../src/core/plan';
import {deriveStatus, type StatusInput} from '../../src/core/status';
import {ANN, fixtures, JAN_NOW, JUL_NOW} from '../fixtures';

const T = (s: string) => Date.parse(s);
const plan = (cluster: StatusInput, now: number) => parkPlan(deriveStatus({application: 'demo', namespace: 'demo-parking', ...cluster}), now);

test('parkPlan: on schedule → park until the next wake; on demand, pinned, always-up → clear', () => {
    expect(plan(fixtures.scheduled, JAN_NOW)).toEqual({action: 'park', params: {until: T('2026-01-15T19:00:00Z') / 1000}});
    expect(plan(fixtures.ondemand, JUL_NOW)).toEqual({action: 'clear'});
    expect(plan(fixtures.pinned, JUL_NOW)).toEqual({action: 'clear'});
    expect(plan(fixtures.misconfigured, JUL_NOW)).toEqual({action: 'clear'});
    expect(plan({now: JUL_NOW, annotations: {[ANN.enabled]: 'true', [ANN.uptime]: 'Mon-Sun 00:00-24:00 UTC'}}, JUL_NOW)).toEqual({action: 'clear'});
});
