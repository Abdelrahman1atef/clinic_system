/**
 * A time zone whose day is never the UTC day at this moment, and stays put for at least an hour. A clinic set to it tells a day taken from the clinic from
 * one taken from UTC at any hour the suite runs, and a run that crosses midnight cannot come out a day short (#838, #975).
 */
export const zoneOffUtcDay = (now: Date = new Date()): string => (now.getUTCHours() < 11 ? 'Etc/GMT+12' : 'Pacific/Kiritimati');
