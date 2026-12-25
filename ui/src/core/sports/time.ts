/** Türkiye has kept UTC+3 all year since 2016, so calendar days are plain arithmetic. */
const OFFSET = 3 * 3600_000;
export const DAY = 86_400_000;

/** Number of the Istanbul calendar day. */
export const dayOf = (time: number) => Math.floor((time + OFFSET) / DAY);
export const dayStart = (day: number) => day * DAY - OFFSET;
/** Monday of the week holding the day (1970-01-05 was a Monday: day 4). */
export const weekOf = (day: number) => day - ((((day - 4) % 7) + 7) % 7);
export const weekStart = (time: number) => dayStart(weekOf(dayOf(time)));

const format = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', ...options });
  return (time: number) => f.format(time);
};

export const hourText = format({ hour: '2-digit', minute: '2-digit' });
export const weekdayText = format({ weekday: 'short' });
export const dayNumber = format({ day: 'numeric' });
export const monthText = format({ month: 'long', year: 'numeric' });
export const dateText = format({ day: 'numeric', month: 'long', weekday: 'long' });
export const shortDate = format({ day: 'numeric', month: 'short' });
export const stampText = format({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
