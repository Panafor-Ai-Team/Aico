import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';

import { FileSnapshotStore } from './file-store';

it('retrieves the correct trace by full ID and preserves an occupied snapshot', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-trace-'));
  try {
    const store = new FileSnapshotStore(dir);
    const ids = ['op_1234567890000_first', 'op_1234567890000_second'];
    for (const [i, traceId] of ids.entries()) {
      await store.save({
        traceId,
        operationId: traceId,
        startedAt: 1 + i,
        steps: [],
        totalCost: 0,
        totalSteps: 0,
        totalTokens: 0,
      });
    }
    const files = await readdir(path.join(dir, '.agent-tracing'));
    expect(files).toContain('1970-01-01T00-00-00.001Z_op_123456789.json');
    for (const traceId of ids) expect((await store.get(traceId))?.traceId).toBe(traceId);
    const first = (await store.get(ids[0]))!;
    await expect(store.save({ ...first, traceId: ids[1] })).rejects.toThrow('already occupies');
    expect((await store.get(ids[0]))?.traceId).toBe(ids[0]);
    await store.save({ ...first, totalSteps: 1 });
    expect((await store.get(ids[0]))?.totalSteps).toBe(1);
    expect(await store.get('op_1234567890000_missing')).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
