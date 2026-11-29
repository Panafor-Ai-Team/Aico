const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Use the Gregorian calendar for the persisted wall-clock rule, independently of the UI locale.
function calendarFormatter(timezone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    calendar: 'gregory',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    month: '2-digit',
    timeZone: timezone,
    year: 'numeric',
  });
}

function localMinuteAsUtc(formatter: Intl.DateTimeFormat, at: number) {
  const fields = Object.fromEntries(
    formatter.formatToParts(at).map(({ type, value }) => [type, value]),
  );
  return Date.UTC(+fields.year, +fields.month - 1, +fields.day, +fields.hour, +fields.minute);
}

/** Select the first real instant for a local minute during a fold. A missing minute is skipped. */
function instantOfMinute(formatter: Intl.DateTimeFormat, target: number) {
  const matches: number[] = [];
  for (let hours = -24; hours <= 24; hours += 6) {
    const sample = target + hours * HOUR;
    const offset = localMinuteAsUtc(formatter, sample) - sample;
    const candidate = target - offset;
    if (localMinuteAsUtc(formatter, candidate) === target) matches.push(candidate);
  }
  return matches.length ? Math.min(...matches) : undefined;
}

/**
 * Find a daily calendar slot without iterating over every minute missed over a shutdown.
 * The date key ensures that clock rollbacks and the second copy of a DST fold cannot re-issue it.
 */
export function routineOccurrence(
  time: string,
  timezone: string,
  now: number,
  direction: 'next' | 'previous',
) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) || !timezone) {
    throw new Error('PANABOT_INVALID_SCHEDULE');
  }
  const formatter = calendarFormatter(timezone);
  const localDate = new Date(localMinuteAsUtc(formatter, now));
  const [hour, minute] = time.split(':').map(Number);
  const today = Date.UTC(
    localDate.getUTCFullYear(),
    localDate.getUTCMonth(),
    localDate.getUTCDate(),
    hour,
    minute,
  );
  const step = direction === 'next' ? DAY : -DAY;
  for (let offset = 0; offset < 7; offset++) {
    const target = today + offset * step;
    const at = instantOfMinute(formatter, target);
    if (at !== undefined && (direction === 'next' ? at > now : at <= now)) {
      return { at, day: new Date(target).toISOString().slice(0, 10) };
    }
  }
  throw new Error('PANABOT_INVALID_SCHEDULE');
}
