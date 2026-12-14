'use client';

import { Block, Center, Progress, Spin } from '@lobehub/ui';
import { memo } from 'react';

import GenerationElapsedTime from '@/components/GenerationElapsedTime';
import { MAX_ESTIMATED_PROGRESS, useEstimatedProgress } from '@/hooks/useEstimatedProgress';
import { AsyncTaskStatus } from '@/types/asyncTask';
import type { Generation } from '@/types/generation';

const DEFAULT_AVG_LATENCY_MS = 180_000;

const getSessionStorageKey = (generationId: string) => `generation_start_time_${generationId}`;

interface VideoLoadingItemProps {
  aspectRatio?: string;
  avgLatencyMs?: number | null;
  generation: Generation;
}

const VideoLoadingItem = memo<VideoLoadingItemProps>(
  ({ generation, aspectRatio, avgLatencyMs }) => {
    const latency = avgLatencyMs && avgLatencyMs > 0 ? avgLatencyMs : DEFAULT_AVG_LATENCY_MS;
    const isGenerating =
      generation.task.status === AsyncTaskStatus.Processing ||
      generation.task.status === AsyncTaskStatus.Pending;

    const progress = useEstimatedProgress({
      durationMs: latency,
      enabled: isGenerating,
      storageKey: getSessionStorageKey(generation.id),
    });

    return (
      <Block
        align={'center'}
        justify={'center'}
        variant={'filled'}
        style={{
          aspectRatio: aspectRatio?.includes(':') ? aspectRatio.replace(':', '/') : '16/9',
          maxHeight: '50vh',
        }}
      >
        <Center gap={8}>
          {progress !== null ? <Progress percent={progress} size={48} type="circle" /> : <Spin />}
          {progress === MAX_ESTIMATED_PROGRESS && (
            <GenerationElapsedTime isActive={isGenerating} timerKey={generation.id} />
          )}
        </Center>
      </Block>
    );
  },
);

VideoLoadingItem.displayName = 'VideoLoadingItem';

export default VideoLoadingItem;
