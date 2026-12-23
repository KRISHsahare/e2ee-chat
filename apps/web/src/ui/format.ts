const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

const moment = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export const formatTime = (timestamp: number) => time.format(timestamp);
export const formatMoment = (timestamp: number) => moment.format(timestamp);
export const formatDay = (timestamp: number) => day.format(timestamp);

/** For example 1:05. */
export function formatDuration(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

export function isSameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/** The time for today, and the date for anything older. */
export function formatRecent(timestamp: number): string {
  return isSameDay(timestamp, Date.now()) ? time.format(timestamp) : shortDay.format(timestamp);
}
