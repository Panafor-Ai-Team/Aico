export type Preset = 'week' | 'month' | 'previous' | 'quarter';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const shift = (day: string, n: number) => iso(new Date(Date.parse(day) + n * 86400000));

export function reportPreset(preset: Preset, language: string, zone: string, now = new Date()) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(now);
  if (preset === 'week') return { from: shift(today, -6), to: today };

  // Localize the day of month in the display calendar. Subtracting it from
  // the Gregorian day avoids fixed-length assumptions about Persian months.
  const calendar = new Intl.DateTimeFormat(
    language.startsWith('fa') ? 'en-u-ca-persian' : 'en-u-ca-gregory',
    { day: 'numeric', timeZone: 'UTC' },
  );
  const first = (day: string) => shift(day, 1 - Number(calendar.format(new Date(day))));
  const current = first(today);
  if (preset === 'month') return { from: current, to: today };
  const end = shift(current, -1);
  if (preset === 'previous') return { from: first(end), to: end };
  return { from: first(shift(first(end), -1)), to: today };
}

export function localDay(day: string, language: string) {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(day),
  );
}

export function validRange(from: string, to: string) {
  const valid = (d: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && iso(new Date(d)) === d;
  return (
    valid(from) && valid(to) && from <= to && Date.parse(to) - Date.parse(from) < 366 * 86400000
  );
}

export function relativeTime(value: Date | number | string, language: string, now = Date.now()) {
  const time = typeof value === 'number' ? value : new Date(value).getTime();
  if (!Number.isFinite(time)) return '';
  const seconds = Math.round((time - now) / 1000);
  const abs = Math.abs(seconds);
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  if (abs < 60) return format.format(0, 'minute');
  if (abs < 3600) return format.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return format.format(Math.round(seconds / 3600), 'hour');
  if (abs < 2592000) return format.format(Math.round(seconds / 86400), 'day');
  if (abs < 31536000) return format.format(Math.round(seconds / 2592000), 'month');
  return format.format(Math.round(seconds / 31536000), 'year');
}
