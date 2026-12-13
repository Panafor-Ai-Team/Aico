import { cheapVibeCodeGptImage2Parameters, cheapVibeCodeGptImage2Pricing } from './imageParameters';
import {
  cheapVibeCodeKlingVideoV3Parameters,
  cheapVibeCodeKlingVideoV3Pricing,
  cheapVibeCodeMiniMaxVideoH3Parameters,
  cheapVibeCodeMiniMaxVideoH3Pricing,
} from './videoParameters';

// CVC publishes media separately from its text model feed. Keep the same
// controls and fixed per-image price across all five GPT Image variants.
const cvcImageCards = [
  {
    description:
      'Create illustrations and product mockups or edit an image while preserving source details.',
    displayName: 'GPT Image 2',
    id: 'gpt-image-2',
  },
  {
    description: 'GPT Image 2.5 Sunburst makes precise edits to reference images.',
    displayName: 'GPT Image 2.5 Sunburst',
    id: 'gpt-image-2.5-sunburst',
  },
  {
    description: 'GPT Image 2.5 Flare generates everyday images quickly.',
    displayName: 'GPT Image 2.5 Flare',
    id: 'gpt-image-2.5-flare',
  },
  {
    description:
      'GPT Image 2.6 Sunburst places small text and other elements precisely in complex layouts.',
    displayName: 'GPT Image 2.6 Sunburst',
    id: 'gpt-image-2.6-sunburst',
  },
  {
    description: 'GPT Image 2.6 Flare quickly creates variations and applies follow-up edits.',
    displayName: 'GPT Image 2.6 Flare',
    id: 'gpt-image-2.6-flare',
  },
].map((model) => ({
  ...model,
  parameters: cheapVibeCodeGptImage2Parameters,
  pricing: cheapVibeCodeGptImage2Pricing,
  type: 'image' as const,
}));

export const CHEAPVIBECODE_GENERATION_CATALOG_CARDS = [
  ...cvcImageCards,
  {
    description:
      'Kling Video V3 — 3–15 sec video at 720p, 1080p or 4K from text, a first frame, or first and last frames, with optional audio.',
    displayName: 'Kling Video V3',
    id: 'kling-video-v3',
    parameters: cheapVibeCodeKlingVideoV3Parameters,
    pricing: cheapVibeCodeKlingVideoV3Pricing,
    type: 'video' as const,
  },
  {
    description:
      'MiniMax Video H3 — 4–15 sec video with audio at 768p or 2K, from first/last frames or up to 4 reference images.',
    displayName: 'MiniMax Video H3',
    id: 'minimax-video-h3',
    parameters: cheapVibeCodeMiniMaxVideoH3Parameters,
    pricing: cheapVibeCodeMiniMaxVideoH3Pricing,
    type: 'video' as const,
  },
  {
    // `/v1/audio/transcriptions`: WAV only, up to 25 MiB, no `prompt`. Charged by
    // verified audio duration at coefficient ×1; CVC publishes no per-second rate,
    // so no price is shown rather than a guessed one.
    description: 'GPT-4o Transcribe — speech to text from WAV audio up to 25 MiB.',
    displayName: 'GPT-4o Transcribe',
    id: 'gpt-4o-transcribe',
    type: 'asr' as const,
  },
];
