import {nextScheduledWake, parseUptime, type UptimeWindow} from './schedule';
import type {ParkingStatus} from './status';
import {MIN} from './time';

// The UI does not park until a wake closer than this. The Lua refuses an
// `until` less than 60 seconds ahead, and the request takes time to arrive.
export const MIN_PARK_AHEAD = 2 * MIN;

// Park always parks: until the schedule next wakes the namespace, or for a
// duration the user picks. `until` is whole Unix seconds.
export type ParkPlan = {kind: 'until'; until: number} | {kind: 'duration'};

// What park-now writes. It parks until the schedule next brings the namespace
// up after its next down, whatever force values are set: park replaces them.
// With no such wake (an always-up, empty or unreadable schedule), or one under
// MIN_PARK_AHEAD away, the user picks a duration. It never clears the force
// keys and never writes an unbounded window.
export function parkPlan(status: Partial<Pick<ParkingStatus, 'uptime'>>, now: number): ParkPlan {
    let ws: UptimeWindow[] = [];
    try {
        ws = parseUptime(status.uptime);
    } catch {
        // An unreadable schedule has no wake.
    }
    const wake = nextScheduledWake(ws, now);
    if (wake == null || wake - now < MIN_PARK_AHEAD) return {kind: 'duration'};
    return {kind: 'until', until: Math.floor(wake / 1000)};
}
