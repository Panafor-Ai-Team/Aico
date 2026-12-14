import { BRANDING_CLOUD_NAME, BRANDING_NAME } from '@lobechat/business-const';

import type { ModelProviderCard } from '../types';

const LobeHub: ModelProviderCard = {
  chatModels: [],
  description: `${BRANDING_CLOUD_NAME} uses official APIs to access AI models and measures usage with Credits tied to model tokens.`,
  enabled: true,
  id: 'lobehub',
  name: BRANDING_NAME,
  settings: {
    modelEditable: false,
    showAddNewModel: false,
    showModelFetcher: false,
  },
  showConfig: false,
  url: '',
};

export default LobeHub;

export const planCardModels = [
  'deepseek-v4-pro',
  'claude-sonnet-4-6',
  'gemini-3.1-pro-preview',
  'gpt-5.5',
];
