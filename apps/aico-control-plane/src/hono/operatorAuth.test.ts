// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';

import { createOperatorAuthApp } from './operatorAuth';

const findByEmail = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock('@/database/utils/operatorPassword', () => ({ ADMIN_SESSION_COOKIE: 'session' }));
vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: async () => ({}) }));
vi.mock('@/database/models/platformAdminUser', () => ({
  PlatformAdminUserModel: class {
    findByEmail = findByEmail;
  },
}));
afterEach(() => {
  vi.useRealTimers();
});

it('limits repeated rejected sign-ins in this instance without blocking other accounts or permanently locking the user', async () => {
  vi.useFakeTimers();
  const app = createOperatorAuthApp();
  const request = (email: string) =>
    app.request('/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'invalid' }),
    });
  const account = 'operator@example.test';
  for (let n = 0; n < 10; n++) expect((await request(account)).status).toBe(401);
  const limited = await request(account.toUpperCase());
  expect(limited.status).toBe(429);
  expect(limited.headers.get('Retry-After')).toBe('60');
  expect(findByEmail).toHaveBeenCalledTimes(10);
  expect((await request('other@example.test')).status).toBe(401);
  vi.advanceTimersByTime(60_001);
  expect((await request(account)).status).toBe(401);
});
