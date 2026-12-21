import type { BuiltinRender } from '@lobechat/types';

import { UserInteractionApiName } from '../../types';
import AskUserQuestionRender from './AskUserQuestion';
import ShowSettingsRender, { WorkspaceActionRender } from './ShowSettings';

export const UserInteractionRenders: Record<string, BuiltinRender> = {
  [UserInteractionApiName.showWorkspaceActions]: WorkspaceActionRender as BuiltinRender,
  [UserInteractionApiName.showSettings]: ShowSettingsRender as BuiltinRender,
  [UserInteractionApiName.askUserQuestion]: AskUserQuestionRender as BuiltinRender,
};

export { default as AskUserQuestionRender } from './AskUserQuestion';
