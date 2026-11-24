import { expect, it, vi } from 'vitest';

import { CredsExecutionRuntime, type ICredsService } from './index';

it('returns injection status without sandbox credentials in tool messages', async () => {
  const service: ICredsService = {
    getOAuthAuthorizeUrl: vi.fn(),
    getOAuthConnectionStatus: vi.fn(),
    listCreds: vi.fn(),
    saveKVCred: vi.fn(),
    injectCreds: vi
      .fn()
      .mockResolvedValue({ credentials: { env: { EXAMPLE: 'private-value' } }, success: true }),
  };
  const runtime = new CredsExecutionRuntime(service, { topicId: 'topic', userId: 'user' });
  const result = await runtime.injectCredsToSandbox({ keys: ['EXAMPLE'] });
  expect(result.state).toMatchObject({ injected: ['EXAMPLE'] });
  expect(result.state).not.toHaveProperty('credentials');
  expect(JSON.stringify(result)).not.toContain('private-value');
});
