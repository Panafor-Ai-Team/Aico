import { BRANDING_NAME } from '@lobechat/business-const';

import type { ModelProviderCard } from '../types';

const OpenRouter: ModelProviderCard = {
  chatModels: [],
  description: 'Gemini Embedding 2',
  id: 'openrouter',
  name: BRANDING_NAME,
  settings: {
    disableBrowserRequest: true,
    modelEditable: false,
    showAddNewModel: false,
    showChecker: false,
    showModelFetcher: false,
  },
  url: 'https://openrouter.ai',
};

export default OpenRouter;
