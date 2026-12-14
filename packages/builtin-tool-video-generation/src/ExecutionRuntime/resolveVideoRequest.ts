import type { RuntimeVideoGenParams, VideoModelParamsSchema } from 'model-bank';
import { extractVideoDefaultValues, resolveVideoModelParamsSchema } from 'model-bank';

import {
  DEFAULT_VIDEO_MODEL_PROVIDER,
  findVideoModelByRequestedId,
  pickDefaultVideoModel,
} from '../defaultModel';
import type { GeneratedVideoSettings, GenerateVideoParams } from '../types';
import {
  extractRequestedVideoAspectRatio,
  extractRequestedVideoDuration,
  extractRequestedVideoResolution,
} from '../videoGenerationIntent';

const REFERENCE_PARAM_KEYS = new Set(['endImageUrl', 'imageUrl', 'imageUrls', 'prompt']);
const OUTPUT_SETTING_KEYS = new Set(['aspectRatio', 'duration', 'resolution']);

export interface ResolvedVideoModel {
  model: string;
  parameters?: VideoModelParamsSchema;
  provider: string;
}

interface VideoModelCatalogEntry {
  id: string;
  models: Array<{ id: string; parameters?: VideoModelParamsSchema }>;
}

/** Schema defaults the request should carry; prompt and reference frames come from the call. */
const schemaDefaultParams = (schema: VideoModelParamsSchema): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(extractVideoDefaultValues(schema) as Record<string, unknown>).filter(
      ([key]) => !REFERENCE_PARAM_KEYS.has(key),
    ),
  );

const trimmedUrl = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const resolveReferenceParams = (
  args: GenerateVideoParams,
  schema: VideoModelParamsSchema,
): { ignoredReferenceCount: number; params: Record<string, unknown> } => {
  const candidates = [
    trimmedUrl(args.imageUrl),
    ...(args.imageUrls ?? []).map(trimmedUrl),
    trimmedUrl(args.parameters?.imageUrl),
    ...(Array.isArray(args.parameters?.imageUrls) ? args.parameters.imageUrls : []).map(trimmedUrl),
  ].filter((url): url is string => Boolean(url));
  const references = [...new Set(candidates)];
  const endImageUrl = trimmedUrl(args.endImageUrl) ?? trimmedUrl(args.parameters?.endImageUrl);

  const schemaRecord = schema as Record<string, { maxCount?: number } | undefined>;
  const params: Record<string, unknown> = {};
  let accepted = 0;

  if (references.length > 0) {
    if (schemaRecord.imageUrl && (endImageUrl || args.imageUrl || args.parameters?.imageUrl)) {
      params.imageUrl = references[0];
      accepted = 1;
    } else if (schemaRecord.imageUrls) {
      const maxCount = schemaRecord.imageUrls.maxCount ?? references.length;
      params.imageUrls = references.slice(0, maxCount);
      accepted = (params.imageUrls as string[]).length;
    } else if (schemaRecord.imageUrl) {
      params.imageUrl = references[0];
      accepted = 1;
    }
  }

  let ignoredEndImage = 0;
  if (endImageUrl) {
    if (schemaRecord.endImageUrl) params.endImageUrl = endImageUrl;
    else ignoredEndImage = 1;
  }

  return { ignoredReferenceCount: references.length - accepted + ignoredEndImage, params };
};

const toDurationSeconds = (value: unknown) => {
  const seconds = typeof value === 'string' ? Number(value) : value;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
    ? seconds
    : undefined;
};

const fitDuration = (
  requested: number,
  schema: NonNullable<VideoModelParamsSchema['duration']>,
) => {
  if (schema.enum?.length) {
    return schema.enum.reduce((best, value) =>
      Math.abs(value - requested) < Math.abs(best - requested) ? value : best,
    );
  }

  const step = schema.step && schema.step > 0 ? schema.step : 1;
  let seconds = Math.round(requested / step) * step;
  if (typeof schema.min === 'number') seconds = Math.max(schema.min, seconds);
  if (typeof schema.max === 'number') seconds = Math.min(schema.max, seconds);
  return seconds;
};

const toOption = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : undefined;

const resolutionHeight = (value: string) =>
  value.toLowerCase() === '4k' ? 2160 : Number.parseInt(value, 10);

const fitResolution = (requested: string, options: string[]) => {
  const exact = options.find((option) => option.toLowerCase() === requested);
  if (exact) return exact;

  const height = resolutionHeight(requested);
  if (!Number.isFinite(height)) return;
  return options
    .filter((option) => Number.isFinite(resolutionHeight(option)))
    .reduce<string | undefined>(
      (best, option) =>
        best === undefined ||
        Math.abs(resolutionHeight(option) - height) < Math.abs(resolutionHeight(best) - height)
          ? option
          : best,
      undefined,
    );
};

const resolveOutputSettings = (
  args: GenerateVideoParams,
  schema: VideoModelParamsSchema,
): { notes: string[]; params: GeneratedVideoSettings } => {
  const notes: string[] = [];
  const params: GeneratedVideoSettings = {};
  const prompt = typeof args.prompt === 'string' ? args.prompt : '';

  const duration = toDurationSeconds(
    args.duration ?? args.parameters?.duration ?? extractRequestedVideoDuration(prompt),
  );
  if (duration && schema.duration) {
    params.duration = fitDuration(duration, schema.duration);
    if (params.duration !== duration) {
      notes.push(
        `Note: the selected model cannot make a ${duration}s video; it was generated at the closest supported length, ${params.duration}s.`,
      );
    }
  }

  const resolution = toOption(
    args.resolution ?? args.parameters?.resolution ?? extractRequestedVideoResolution(prompt),
  );
  if (resolution) {
    const fitted = schema.resolution?.enum?.length
      ? fitResolution(resolution, schema.resolution.enum)
      : undefined;
    if (fitted) params.resolution = fitted;
    if (
      fitted?.toLowerCase() !== resolution &&
      (!fitted || resolutionHeight(fitted) !== resolutionHeight(resolution))
    ) {
      notes.push(
        fitted
          ? `Note: the selected model does not offer ${resolution}; it was generated at the closest supported quality, ${fitted}.`
          : `Note: the selected model does not let you choose ${resolution}; it used its default quality.`,
      );
    }
  }

  const aspectRatio = toOption(
    args.aspectRatio ?? args.parameters?.aspectRatio ?? extractRequestedVideoAspectRatio(prompt),
  );
  if (aspectRatio) {
    const offered = schema.aspectRatio?.enum?.find(
      (option) => option.toLowerCase() === aspectRatio,
    );
    if (offered) params.aspectRatio = offered;
    else {
      notes.push(
        `Note: the selected model does not offer a ${aspectRatio} frame; it used its default aspect ratio.`,
      );
    }
  }

  return { notes, params };
};

export const selectVideoModel = (
  providers: VideoModelCatalogEntry[],
  model?: string,
): ResolvedVideoModel | undefined => {
  const flat = providers.flatMap((providerItem) =>
    providerItem.models.map((candidate) => ({ candidate, providerId: providerItem.id })),
  );

  const matched = model
    ? findVideoModelByRequestedId(flat, (entry) => entry.candidate.id, model)
    : (pickDefaultVideoModel(
        flat.filter((entry) => entry.providerId === DEFAULT_VIDEO_MODEL_PROVIDER),
        (entry) => entry.candidate.id,
      ) ??
      pickDefaultVideoModel(flat, (entry) => entry.candidate.id) ??
      flat[0]);

  if (!matched) return;
  return {
    model: matched.candidate.id,
    parameters: matched.candidate.parameters,
    provider: matched.providerId,
  };
};

export const resolveVideoRequest = (
  args: GenerateVideoParams,
  parameters?: VideoModelParamsSchema,
) => {
  const schema = resolveVideoModelParamsSchema(parameters);
  const { ignoredReferenceCount, params: referenceParams } = resolveReferenceParams(args, schema);
  const { notes, params: settingParams } = resolveOutputSettings(args, schema);
  const callerParams = Object.fromEntries(
    Object.entries(args.parameters ?? {}).filter(
      ([key]) => !REFERENCE_PARAM_KEYS.has(key) && !OUTPUT_SETTING_KEYS.has(key),
    ),
  );
  const params = {
    ...schemaDefaultParams(schema),
    ...callerParams,
    ...settingParams,
    ...referenceParams,
    prompt: args.prompt?.trim() ?? '',
  } as RuntimeVideoGenParams & Record<string, unknown>;
  const settings: GeneratedVideoSettings = {
    aspectRatio: typeof params.aspectRatio === 'string' ? params.aspectRatio : undefined,
    duration: typeof params.duration === 'number' ? params.duration : undefined,
    resolution: typeof params.resolution === 'string' ? params.resolution : undefined,
  };

  return { ignoredReferenceCount, notes, params, settings };
};
