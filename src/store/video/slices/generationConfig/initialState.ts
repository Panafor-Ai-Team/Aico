/* eslint-disable perfectionist/sort-interfaces */
import { DEFAULT_PROVIDER } from '@lobechat/business-const';
import {
  extractVideoDefaultValues,
  type RuntimeVideoGenParams,
  type VideoModelParamsSchema,
} from 'model-bank/standardParameters';
import { cheapVibeCodeKlingVideoV3Parameters } from 'model-bank/videoParameters';

import type { VideoImageInputMode, VideoImageInputs } from './imageInputMode';

export const DEFAULT_AI_VIDEO_PROVIDER = DEFAULT_PROVIDER;
export const DEFAULT_AI_VIDEO_MODEL = 'kling-video-v3';

const defaultVideoParams: VideoModelParamsSchema = cheapVibeCodeKlingVideoV3Parameters;

export interface VideoGenerationConfigState {
  parameters: RuntimeVideoGenParams;
  parametersSchema: VideoModelParamsSchema;

  provider: string;
  model: string;

  /**
   * Object-URL previews for reference images currently being uploaded. Shared
   * across the inline reference frames and the page-level drag-upload zone so
   * both surfaces show the same in-flight loading placeholders.
   */
  uploadingImagePreviews: string[];

  /**
   * Whether uploaded images act as start/end frames or references, for models that accept both.
   * Ignored by models without both `imageUrl` and `imageUrls`.
   */
  imageInputMode: VideoImageInputMode;
  /**
   * Images of the inactive mode, restored when the user switches back so toggling never discards
   * uploads. Only the active mode's images live in `parameters` and get submitted.
   */
  stashedImageInputs: Partial<Record<VideoImageInputMode, VideoImageInputs>>;

  /**
   * Marks whether the configuration has been initialized (including restoration from memory)
   */
  isInit: boolean;
}

export const DEFAULT_VIDEO_GENERATION_PARAMETERS: RuntimeVideoGenParams =
  extractVideoDefaultValues(defaultVideoParams);

export const initialGenerationConfigState: VideoGenerationConfigState = {
  model: DEFAULT_AI_VIDEO_MODEL,
  provider: DEFAULT_AI_VIDEO_PROVIDER,
  parameters: DEFAULT_VIDEO_GENERATION_PARAMETERS,
  parametersSchema: defaultVideoParams,
  uploadingImagePreviews: [],
  imageInputMode: 'frames',
  stashedImageInputs: {},
  isInit: false,
};
