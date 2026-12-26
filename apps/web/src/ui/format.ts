const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

const moment = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export const formatTime = (timestamp: number) => time.format(timestamp);
export const formatMoment = (timestamp: number) => moment.format(timestamp);

/** "Today", "Yesterday" or undefined. */
function nearDay(timestamp: number): string | undefined {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (isSameDay(timestamp, Date.now())) return 'Today';
  return isSameDay(timestamp, yesterday.getTime()) ? 'Yesterday' : undefined;
}

export const formatDay = (timestamp: number) => nearDay(timestamp) ?? day.format(timestamp);

const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** From one moment until just before another. */
export const formatDates = (since: number, until: number) => dates.formatRange(since, until - 1);

/** For example 1:05. */
export function formatDuration(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

export function isSameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/** The time for today, and the day for anything older. */
export function formatRecent(timestamp: number): string {
  const near = nearDay(timestamp);
  return near === 'Today' ? time.format(timestamp) : (near ?? shortDay.format(timestamp));
}
