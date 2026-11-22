import { type ActionKeys } from '@/features/ChatInput';

/**
 * Left-hand composer actions for the agent chat page. `reasoningEffort` is the
 * inline thinking level (`chatConfig.reasoningEffort`) next to the model
 * trigger, matching the home composer; it is not the user-level model-instance
 * default from the "+" menu.
 */
export const MAIN_CHAT_INPUT_LEFT_ACTIONS: ActionKeys[] = ['model', 'reasoningEffort', 'plus'];
