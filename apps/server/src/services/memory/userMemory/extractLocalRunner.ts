import debug from 'debug';
import pMap from 'p-map';

import { AsyncTaskModel } from '@/database/models/asyncTask';
import { type ListTopicsForMemoryExtractorCursor } from '@/database/models/topic';
import { getServerDB } from '@/database/server';
import { parseMemoryExtractionConfig } from '@/server/globalConfig/parseMemoryExtractionConfig';
import { AsyncTaskError, AsyncTaskErrorType, AsyncTaskStatus } from '@/types/asyncTask';
import { LayersEnum, MemorySourceType } from '@/types/userMemory';

import { MemoryExtractionExecutor } from './extract';
import { getMemoryExtractionErrorMessage } from './extractionError';

const log = debug('lobe-server:memory:extract:local');

const TOPIC_PAGE_SIZE = 50;

// Topic preparation can overlap while the managed generation queue paces model calls.
const DEFAULT_TOPIC_CONCURRENCY = 5;

// Share retrieval and the gatekeeper decision. Persistence still writes identity last.
const TOPIC_LAYERS: LayersEnum[] = [
  LayersEnum.Context,
  LayersEnum.Experience,
  LayersEnum.Preference,
  LayersEnum.Activity,
  LayersEnum.Identity,
];

export interface LocalUserTopicsRunParams {
  asyncTaskId: string;
  from?: Date;
  to?: Date;
  userId: string;
  workspaceId?: string;
}

/**
 * Runs a user-initiated chat-topic memory extraction inside the app server.
 *
 * Use when:
 * - Upstash Workflow is not usable (`MEMORY_USER_MEMORY_EXTRACTION_RUNNER=local`)
 * - The app runs as a long-lived Node server, so work can outlive the request
 *
 * Expects:
 * - `asyncTaskId` was created with `totalTopics` already counted by the same topic filters
 *
 * Returns:
 * - Nothing. Failures are written to the async task, never thrown to the caller
 */
export class MemoryExtractionLocalRunner {
  static schedule(params: LocalUserTopicsRunParams) {
    // NOTICE: let the tRPC mutation answer first; the run continues on the server's event loop.
    setTimeout(() => {
      void this.runUserTopics(params);
    }, 0);
  }

  static async runUserTopics(params: LocalUserTopicsRunParams) {
    const { asyncTaskId, from, to, userId, workspaceId } = params;

    try {
      const executor = await MemoryExtractionExecutor.create();
      const taskModel = new AsyncTaskModel(await getServerDB(), userId, workspaceId);
      const concurrency = parseMemoryExtractionConfig().concurrency ?? DEFAULT_TOPIC_CONCURRENCY;
      const startedAt = Date.now();
      let cursor: ListTopicsForMemoryExtractorCursor | undefined;
      let processed = 0;
      let invalidTopics = 0;
      // Set on cancellation or the first failure; topics not started yet are then skipped.
      let stopped = false;

      const extractTopic = async (topicId: string) => {
        if (stopped) return;
        if (await taskModel.isUserMemoryExtractionCancellationRequested(asyncTaskId)) {
          stopped = true;
          return;
        }

        const topicStartedAt = Date.now();
        const job = {
          asyncTaskId,
          continueOnInvalidOutput: true,
          forceAll: false,
          forceTopics: false,
          from,
          layers: TOPIC_LAYERS,
          reportProgress: false,
          source: MemorySourceType.ChatTopic,
          to,
          topicId,
          userId,
          userInitiated: true,
          workspaceId,
        };

        try {
          const result = await executor.extractTopic(job);
          if (result.invalidOutput) {
            invalidTopics += 1;
            return;
          }
        } catch (error) {
          stopped = true;
          throw error;
        }

        // Flips the task to Success once every counted topic is done.
        await taskModel.incrementUserMemoryExtractionProgress(asyncTaskId);
        processed += 1;
        log('user %s topic %s done in %dms', userId, topicId, Date.now() - topicStartedAt);
      };

      do {
        const page = await executor.getTopicsForUser(
          { cursor, forceAll: false, forceTopics: false, from, to, userId, workspaceId },
          TOPIC_PAGE_SIZE,
        );

        await pMap(page.ids, extractTopic, { concurrency });

        if (stopped) {
          log('cancelled user %s task %s after %d topics', userId, asyncTaskId, processed);
          return;
        }

        cursor = page.ids.length === TOPIC_PAGE_SIZE ? page.cursor : undefined;
      } while (cursor);

      if (
        invalidTopics > 0 &&
        !(await taskModel.isUserMemoryExtractionCancellationRequested(asyncTaskId))
      ) {
        await this.markFailed(
          params,
          new Error(
            `Invalid model output prevented analysis for ${invalidTopics} of the conversations. Retry to process the unfinished conversations.`,
          ),
        );
      }

      const durationMs = Date.now() - startedAt;
      console.info('[memory-extraction] local run finished', {
        // Wall time per topic with `concurrency` topics in flight; per-topic latency is in the debug log.
        wallMsPerTopic: processed > 0 ? Math.round(durationMs / processed) : 0,
        concurrency,
        durationMs,
        invalidTopics,
        processedTopics: processed,
        taskId: asyncTaskId,
      });
    } catch (error) {
      console.error('[memory-extraction] local run failed', error, 'userId:', userId);
      await this.markFailed(params, error);
    }
  }

  private static async markFailed(params: LocalUserTopicsRunParams, error: unknown) {
    try {
      const model = new AsyncTaskModel(await getServerDB(), params.userId, params.workspaceId);
      const task = await model.findById(params.asyncTaskId);
      const isActive =
        task?.status === AsyncTaskStatus.Pending || task?.status === AsyncTaskStatus.Processing;
      if (!isActive) return;

      await model.update(params.asyncTaskId, {
        error: new AsyncTaskError(
          AsyncTaskErrorType.ServerError,
          getMemoryExtractionErrorMessage(error),
        ),
        status: AsyncTaskStatus.Error,
      });
    } catch (taskError) {
      console.error('[memory-extraction] failed to update async task status', taskError);
    }
  }
}
