// The choices the flyout and app view offer, and the codes the actions take.
export const DURATIONS = ['1h', '2h', '4h', 'End of day'];
// Pause also offers "until the schedule resumes it" (when it will) and
// "indefinitely": until someone resumes it or sends it back to the schedule.
export const UNTIL_WAKE = 'Until it resumes';
export const INDEFINITELY = 'Indefinitely';
// A button names hours with "for" and End of day with "until": RESUME FOR 2H,
// RESUME UNTIL END OF DAY.
export const forOrUntil = (choice: string): string => (choice === 'End of day' ? 'UNTIL' : 'FOR');
export const PAUSE_DURATIONS = [...DURATIONS, INDEFINITELY];
export const DUR_CODE: Record<string, string> = {'1h': '1h', '2h': '2h', '4h': '4h', 'End of day': 'eod', [UNTIL_WAKE]: 'wake', [INDEFINITELY]: 'open'};
