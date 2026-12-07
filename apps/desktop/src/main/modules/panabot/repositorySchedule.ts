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

export type ExtendedScheduleRule =
  | { kind: 'daily'; time: string; timezone: string }
  | { daysOfWeek: number[]; kind: 'weekly'; time: string; timezone: string }
  | { dayOfMonth: number; kind: 'monthly'; time: string; timezone: string }
  | { everyMinutes: number; kind: 'interval' }
  | { expression: string; kind: 'cron'; timezone: string };

function matchesCronField(field: string, value: number, min: number, max: number): boolean {
  if (field === '*') return true;
  for (const part of field.split(',')) {
    if (part.startsWith('*/')) {
      const step = Number(part.slice(2));
      if (Number.isInteger(step) && step > 0 && (value - min) % step === 0) return true;
      continue;
    }
    if (part.includes('-')) {
      const [rangePart, stepPart] = part.split('/');
      const [start, end] = rangePart!.split('-').map(Number);
      const step = stepPart === undefined ? 1 : Number(stepPart);
      if (
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        Number.isInteger(step) &&
        step > 0 &&
        start >= min &&
        end <= max &&
        value >= start &&
        value <= end &&
        (value - start) % step === 0
      )
        return true;
      continue;
    }
    const exact = Number(part);
    if (Number.isInteger(exact) && exact === value) return true;
  }
  return false;
}

export function nextExtendedOccurrence(rule: ExtendedScheduleRule, now: number): number {
  if (rule.kind === 'daily') return routineOccurrence(rule.time, rule.timezone, now, 'next').at;
  if (rule.kind === 'interval') {
    if (
      !Number.isInteger(rule.everyMinutes) ||
      rule.everyMinutes < 1 ||
      rule.everyMinutes > 10_080
    ) {
      throw new Error('PANABOT_INVALID_SCHEDULE');
    }
    return now + rule.everyMinutes * MINUTE;
  }
  if (rule.kind === 'weekly') {
    if (
      !rule.daysOfWeek.length ||
      rule.daysOfWeek.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
    ) {
      throw new Error('PANABOT_INVALID_SCHEDULE');
    }
    let cursor = now;
    for (let i = 0; i < 14; i++) {
      const slot = routineOccurrence(rule.time, rule.timezone, cursor, 'next');
      const dayOfWeek = new Date(slot.day + 'T12:00:00Z').getUTCDay();
      if (rule.daysOfWeek.includes(dayOfWeek)) return slot.at;
      cursor = slot.at + MINUTE;
    }
    throw new Error('PANABOT_INVALID_SCHEDULE');
  }
  if (rule.kind === 'monthly') {
    if (!Number.isInteger(rule.dayOfMonth) || rule.dayOfMonth < 1 || rule.dayOfMonth > 31) {
      throw new Error('PANABOT_INVALID_SCHEDULE');
    }
    let cursor = now;
    for (let i = 0; i < 65; i++) {
      const slot = routineOccurrence(rule.time, rule.timezone, cursor, 'next');
      const dayNum = Number(slot.day.slice(8, 10));
      if (dayNum === rule.dayOfMonth) return slot.at;
      cursor = slot.at + MINUTE;
    }
    throw new Error('PANABOT_INVALID_SCHEDULE');
  }

  // 5-field cron: minute hour dayOfMonth month dayOfWeek
  const parts = rule.expression.trim().split(/\s+/u);
  if (parts.length !== 5) throw new Error('PANABOT_INVALID_SCHEDULE');
  const [minF, hourF, domF, monF, dowF] = parts;
  const formatter = calendarFormatter(rule.timezone);
  const startMinute = Math.floor(now / MINUTE) * MINUTE + MINUTE;
  for (let i = 0; i < 60 * 24 * 32; i++) {
    const candidate = startMinute + i * MINUTE;
    const localDate = new Date(localMinuteAsUtc(formatter, candidate));
    if (
      matchesCronField(minF!, localDate.getUTCMinutes(), 0, 59) &&
      matchesCronField(hourF!, localDate.getUTCHours(), 0, 23) &&
      matchesCronField(domF!, localDate.getUTCDate(), 1, 31) &&
      matchesCronField(monF!, localDate.getUTCMonth() + 1, 1, 12) &&
      matchesCronField(dowF!, localDate.getUTCDay(), 0, 6)
    ) {
      return candidate;
    }
  }
  throw new Error('PANABOT_INVALID_SCHEDULE');
}

export function extendedOccurrenceSlot(rule: ExtendedScheduleRule, at: number): string {
  if (rule.kind === 'interval') {
    const bucket = Math.floor(at / (rule.everyMinutes * MINUTE));
    return `interval:${rule.everyMinutes}:${bucket}`;
  }
  if (rule.kind === 'cron') {
    const formatter = calendarFormatter(rule.timezone);
    const localMs = localMinuteAsUtc(formatter, at);
    return `cron:${new Date(localMs).toISOString().slice(0, 16)}`;
  }
  const formatter = calendarFormatter(rule.timezone);
  const localMs = localMinuteAsUtc(formatter, at);
  return `${rule.kind}:${new Date(localMs).toISOString().slice(0, 10)}`;
}

export function exportRoutinesToIcs(
  routines: ReadonlyArray<{
    enabled: boolean;
    id: string;
    name: string;
    nextAt: number;
    prompt: string;
  }>,
): string {
  const formatUtc = (ms: number) =>
    new Date(ms)
      .toISOString()
      .replaceAll(/[-:]/gu, '')
      .replace(/\.\d{3}Z$/u, 'Z');
  const escape = (text: string) =>
    text
      .replaceAll('\\', '\\\\')
      .replaceAll(/\r\n|\r|\n/gu, '\\n')
      .replaceAll(',', '\\,')
      .replaceAll(';', '\\;');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PanaChat//PanaBot Routines//EN'];
  for (const r of routines) {
    if (!r.enabled) continue;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${r.id}@panabot.local`,
      `DTSTAMP:${formatUtc(Date.now())}`,
      `DTSTART:${formatUtc(r.nextAt)}`,
      `DTEND:${formatUtc(r.nextAt + 15 * MINUTE)}`,
      `SUMMARY:${escape(r.name)}`,
      `DESCRIPTION:${escape(r.prompt.slice(0, 500))}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
