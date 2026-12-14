import { MANAGED_EMBEDDING_MODEL } from '@lobechat/business-const';

import type { LobeRuntimeAI } from '../../core/BaseAI';
import { LobeOpenRouterAI } from './index';

/** Expose only the operation and model supported by the dedicated embedding account. */
export class OpenRouterEmbeddingRuntime implements LobeRuntimeAI {
  readonly embeddings: NonNullable<LobeRuntimeAI['embeddings']>;

  constructor(params: ConstructorParameters<typeof LobeOpenRouterAI>[0]) {
    const runtime = new LobeOpenRouterAI(params);
    this.embeddings = async (payload, options) => {
      if (payload.model !== MANAGED_EMBEDDING_MODEL) {
        throw new Error(`Only ${MANAGED_EMBEDDING_MODEL} is supported for managed embeddings`);
      }
      return runtime.embeddings(payload, options);
    };
  }
}
