import { AicoManagedPolicyError } from '@/server/services/aico/managedPolicy';
import { AsyncTaskError, AsyncTaskErrorType } from '@/types/asyncTask';

export const createVideoTaskSubmitError = (
  error: unknown,
  providerContentPolicyMessage?: string,
) => {
  if (error instanceof AicoManagedPolicyError) {
    const taskError = new AsyncTaskError(
      AsyncTaskErrorType.InvalidProviderAPIKey,
      error.code || error.message || 'Billing or authorization error',
    );
    if (error.quotaFailure) taskError.body.quotaFailure = error.quotaFailure;
    return taskError;
  }

  return new AsyncTaskError(
    providerContentPolicyMessage
      ? AsyncTaskErrorType.ProviderContentModeration
      : AsyncTaskErrorType.TaskTriggerError,
    providerContentPolicyMessage ??
      'Failed to submit video task: ' + (error instanceof Error ? error.message : 'Unknown error'),
  );
};
