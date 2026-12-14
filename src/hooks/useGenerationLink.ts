import { useEffect, useRef } from 'react';

import { parseAsString, useQueryStates } from '@/hooks/useQueryParam';
import type { MediaProviders } from '@/store/utils/reusableMediaModel';

interface GenerationLinkOptions {
  canGenerate: boolean;
  currentModel: string;
  currentProvider: string;
  generate: () => Promise<unknown>;
  isModelUnavailable: boolean;
  providers: MediaProviders;
  ready: boolean;
  selectModel: (model: string, provider: string, list: MediaProviders) => void;
  setPrompt: (prompt: string) => void;
}

/** Resolve Create links against the active payer's list before submitting a prompt. */
export const useGenerationLink = ({
  canGenerate,
  currentModel,
  currentProvider,
  generate,
  isModelUnavailable,
  providers,
  ready,
  selectModel,
  setPrompt,
}: GenerationLinkOptions) => {
  const [{ model, prompt }, clearLink] = useQueryStates(
    { model: parseAsString, prompt: parseAsString },
    { history: 'replace' },
  );
  const consumed = useRef(false);

  useEffect(() => {
    if (!model && !prompt) {
      consumed.current = false;
      return;
    }
    if (!ready || consumed.current) return;

    const target = model && providers.find((group) => group.children.some((m) => m.id === model));
    if (model && target && (currentModel !== model || currentProvider !== target.id)) {
      // Wait for the store and availability notice to reflect the selection.
      selectModel(model, target.id, providers);
      return;
    }
    if (prompt && !canGenerate) return;

    consumed.current = true;
    clearLink({ model: null, prompt: null });
    if (!prompt) return;
    // URLSearchParams has already decoded the text. A literal '%' is valid.
    setPrompt(prompt);
    // Never spend on a fallback when the requested model is unavailable.
    if (isModelUnavailable || (model && !target)) return;
    void generate();
  }, [
    canGenerate,
    clearLink,
    currentModel,
    currentProvider,
    generate,
    isModelUnavailable,
    model,
    prompt,
    providers,
    ready,
    selectModel,
    setPrompt,
  ]);
};
