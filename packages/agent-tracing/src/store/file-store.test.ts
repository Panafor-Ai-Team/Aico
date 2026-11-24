import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';

import { FileSnapshotStore } from './file-store';

it('retrieves both snapshots with identical timestamp and operation prefix', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-trace-'));
  try {
    const store = new FileSnapshotStore(dir);
    const ids = ['op_1234567890000_first', 'op_1234567890000_second'];
    for (const traceId of ids) {
      await store.save({
        traceId,
        operationId: traceId,
        startedAt: 1,
        steps: [],
        totalCost: 0,
        totalSteps: 0,
        totalTokens: 0,
      });
    }
    for (const traceId of ids) expect((await store.get(traceId))?.traceId).toBe(traceId);
    expect(await store.get('op_1234567890000_missing')).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
