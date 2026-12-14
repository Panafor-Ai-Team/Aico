import { AgentRuntimeErrorType, ChatErrorType } from '@lobechat/types';

const rateLimitMessage = 'The memory analysis provider rate limit was reached. Try again later.';

const runtimeErrorMessages = new Map<string, string>([
  [
    AgentRuntimeErrorType.InvalidProviderAPIKey,
    'The memory analysis provider could not authenticate. Check its credentials.',
  ],
  [AgentRuntimeErrorType.ModelNotFound, 'The configured memory analysis model was not found.'],
  [
    AgentRuntimeErrorType.NoAvailableProvider,
    'No provider is available for the memory analysis model.',
  ],
  [
    AgentRuntimeErrorType.PermissionDenied,
    'The memory analysis provider denied access to the request.',
  ],
  [AgentRuntimeErrorType.RateLimitExceeded, rateLimitMessage],
  ['QuotaLimitReached', 'The memory analysis provider reported insufficient quota.'],
  [
    AgentRuntimeErrorType.InsufficientQuota,
    'The memory analysis provider reported insufficient quota.',
  ],
]);

/** Format runtime failures for the task banner without copying raw provider responses. */
export const getMemoryExtractionErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message || 'Memory extraction failed';
  if (!error || typeof error !== 'object' || !('errorType' in error)) {
    return 'Memory extraction failed';
  }

  const { errorType } = error;
  const message = typeof errorType === 'string' ? runtimeErrorMessages.get(errorType) : undefined;
  if (message) return message;

  const response = 'error' in error ? error.error : undefined;
  const status =
    typeof errorType === 'number'
      ? errorType
      : response && typeof response === 'object' && 'status' in response
        ? response.status
        : undefined;
  if (status === ChatErrorType.TooManyRequests) return rateLimitMessage;
  if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 600) {
    return `The memory analysis provider returned HTTP ${status}.`;
  }

  return 'The memory analysis model request failed.';
};
