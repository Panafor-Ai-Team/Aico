import { execa } from 'execa';
import { expect, it, vi } from 'vitest';

import { WindowsContentSearchImpl } from '../../contentSearch/impl/windows';
import { WindowsSearchServiceImpl } from '../impl/windows';

vi.mock('execa', () => ({ execa: vi.fn() }));

it('passes findstr a literal argument for a multiword pattern', async () => {
  vi.mocked(execa)
    .mockRejectedValueOnce(new Error('no rg'))
    .mockResolvedValue({ stdout: '', exitCode: 0 } as never);
  await new WindowsContentSearchImpl().grep({ pattern: 'blue & green' });
  expect(execa).toHaveBeenCalledWith(
    'findstr.exe',
    expect.arrayContaining(['/C:blue & green']),
    expect.anything(),
  );
});

it('passes quoted folder names and keywords outside the PowerShell command', async () => {
  vi.mocked(execa)
    .mockRejectedValueOnce(new Error('no fd'))
    .mockResolvedValue({ stdout: '', exitCode: 0 } as never);
  await new WindowsSearchServiceImpl().search({ directory: "Bob's files", keywords: "May's" });
  expect(execa).toHaveBeenCalledWith(
    'powershell',
    expect.arrayContaining([expect.not.stringContaining("Bob's files")]),
    expect.objectContaining({
      env: { LOBE_SEARCH_DIR: "Bob's files", LOBE_SEARCH_FILTER: "*May's*" },
    }),
  );
});
