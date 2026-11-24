import { ssrfSafeFetch } from '@lobechat/ssrf-safe-fetch';
import { expect, it, vi } from 'vitest';

import type { FileService } from '@/server/services/file';

import { ingestAttachment } from '../ingestAttachment';

vi.mock('@lobechat/ssrf-safe-fetch', () => ({ ssrfSafeFetch: vi.fn() }));

it('applies the public-address policy to remote attachments before storing them', async () => {
  vi.mocked(ssrfSafeFetch).mockRejectedValue(new Error('Blocked address'));
  const source = { name: 'attachment', url: 'https://example.org/attachment' };
  await expect(ingestAttachment(source, {} as FileService, 'user')).rejects.toThrow(
    'Blocked address',
  );
  expect(ssrfSafeFetch).toHaveBeenCalledWith(source.url, undefined, {
    allowIPAddressList: [],
    allowPrivateIPAddress: false,
  });
});
