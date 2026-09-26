// The choices the flyout and app view offer, and the codes the actions take.
export const DURATIONS = ['1h', '2h', '4h', 'End of day'];
// Park also offers "until the schedule wakes it" (when there is a wake ahead)
// and "indefinitely": until someone starts it or sends it back to the schedule.
export const UNTIL_WAKE = 'Until it wakes';
export const INDEFINITELY = 'Indefinitely';
export const PARK_DURATIONS = [...DURATIONS, INDEFINITELY];
export const DUR_CODE: Record<string, string> = {'1h': '1h', '2h': '2h', '4h': '4h', 'End of day': 'eod', [UNTIL_WAKE]: 'wake', [INDEFINITELY]: 'open'};
