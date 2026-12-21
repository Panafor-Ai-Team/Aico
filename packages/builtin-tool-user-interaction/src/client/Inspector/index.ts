import type { BuiltinInspector } from '@lobechat/types';

import { UserInteractionApiName } from '../../types';
import { AskUserQuestionInspector } from './AskUserQuestion';
import ShowSettingsInspector from './ShowSettings';

export const UserInteractionInspectors: Record<string, BuiltinInspector> = {
  [UserInteractionApiName.showWorkspaceActions]: ShowSettingsInspector as BuiltinInspector,
  [UserInteractionApiName.showSettings]: ShowSettingsInspector as BuiltinInspector,
  [UserInteractionApiName.askUserQuestion]: AskUserQuestionInspector as BuiltinInspector,
};

export { AskUserQuestionInspector } from './AskUserQuestion';
