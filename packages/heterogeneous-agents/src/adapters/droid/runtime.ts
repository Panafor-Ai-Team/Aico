import path from 'node:path';

import {
  DROID_SERVER_DEFAULT_ALIAS,
  DROID_SERVER_DEFAULT_NAME,
  formatServerDefaultHeterogeneousModel,
} from '@lobechat/types';

import type {
  HarnessRuntime,
  PrepareServerDefaultBindingContext,
  ProviderBindingPlan,
} from '../runtimeTypes';

/** Factory Droid prompts run through its native bidirectional ACP session. */
export class DroidRuntime implements HarnessRuntime {
  prepareServerDefaultBinding({
    args,
    endpoint,
    env,
    model,
    modelDescriptor,
    profileDir,
  }: PrepareServerDefaultBindingContext): ProviderBindingPlan {
    const sanitized: string[] = [];
    for (let index = 0; index < args.length; index += 1) {
      if (args[index] === '--settings') {
        index += 1;
        continue;
      }
      if (!args[index].startsWith('--settings=')) sanitized.push(args[index]);
    }
    const bindingEnv = { ...env };
    delete bindingEnv.LOBEHUB_DROID_API_KEY;
    const customModel = {
      apiKey: '${LOBEHUB_DROID_API_KEY}',
      baseUrl: `${endpoint}/api/v1/anthropic`,
      displayName: DROID_SERVER_DEFAULT_NAME,
      maxOutputTokens:
        modelDescriptor?.maxOutput && modelDescriptor.maxOutput > 0
          ? modelDescriptor.maxOutput
          : 16_384,
      model: formatServerDefaultHeterogeneousModel(model),
      noImageSupport: modelDescriptor?.abilities.vision !== true,
      provider: 'anthropic',
    };
    return {
      args: ['--settings', path.join(profileDir, 'settings.json'), ...sanitized],
      env: bindingEnv,
      model: DROID_SERVER_DEFAULT_ALIAS,
      operationTokenEnvKey: 'LOBEHUB_DROID_API_KEY',
      profileFiles: [
        {
          content: `${JSON.stringify({ customModels: [customModel] }, null, 2)}\n`,
          path: 'settings.json',
        },
      ],
    };
  }
}
