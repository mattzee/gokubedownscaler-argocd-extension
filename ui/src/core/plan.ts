import {nextScheduledWake, parseUptime, type UptimeWindow} from './schedule';
import type {ParkingStatus} from './status';
import {MIN} from './time';

export type ParkPlan = {action: 'clear'} | {action: 'park'; params: {until: number}};

// What park-now writes. With any force-uptime present (even an expired one), or
// a pinned or misconfigured state, it clears the force keys and leaves the
// namespace to the schedule. Otherwise it parks until the schedule next wakes
// the namespace after its next down. With no wake ahead (an always-up or
// never-matching schedule), or a wake under 2 minutes away, it clears rather
// than write an unbounded force-downtime.
export function parkPlan(status: Partial<Pick<ParkingStatus, 'forceUptime' | 'state' | 'uptime'>>, now: number): ParkPlan {
    if (status.forceUptime || status.state === 'misconfigured' || status.state === 'pinned') return {action: 'clear'};
    let ws: UptimeWindow[] = [];
    try {
        ws = parseUptime(status.uptime);
    } catch {
        // An unreadable schedule has no wake: clear.
    }
    const wake = nextScheduledWake(ws, now);
    if (wake == null || wake - now < 2 * MIN) return {action: 'clear'};
    return {action: 'park', params: {until: Math.floor(wake / 1000)}};
}
