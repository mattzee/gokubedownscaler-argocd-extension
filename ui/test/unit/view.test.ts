import {expect, test} from 'vitest';
import {shouldDisplay} from '../../src/api/status';
import {view} from '../../src/components/view';
import {application} from '../fixtures';

test('an unrecognised state renders Unknown, never Parked', () => {
    const v = view({state: 'some-new-state', enabled: true});
    expect(v.label).toBe('Unknown');
    expect(v.detail).not.toMatch(/backend/i);
});

test('shouldDisplay: only when the Namespace is declared in the Application', () => {
    expect(shouldDisplay(application)).toBe(true);
    expect(shouldDisplay({...application, status: {resources: []}})).toBe(false);
});
