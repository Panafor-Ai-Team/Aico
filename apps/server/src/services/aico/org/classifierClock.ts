import { sql } from 'drizzle-orm';

// A day is the organization's reporting day, not a rolling UTC duration.
// Only sealed references survive until the overnight queue drains.
export const clock = { now: () => sql`clock_timestamp()` };
export const midnight = sql`((e.reporting_date + 1)::timestamp AT TIME ZONE o.reporting_time_zone)`;
export const linkDeadline = sql`(${midnight} + interval '6 hours')`;
export const sameDay = sql`o.reporting_time_zone_version=e.reporting_time_zone_version
  AND e.reporting_date=(e.authorized_at AT TIME ZONE o.reporting_time_zone)::date`;
export const overnight = () => sql`${sameDay}
  AND ${clock.now()} >= ${midnight}
  AND ${clock.now()} < LEAST(k.expires_at,${linkDeadline})`;
