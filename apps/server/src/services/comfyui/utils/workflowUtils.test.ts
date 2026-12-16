import { describe, expect, it } from 'vitest';

import { getWorkflowFilenamePrefix } from './workflowUtils';

describe('ComfyUI output folders', () => {
  it.each<[string, string | undefined, string]>([
    ['buildFluxDevWorkflow', undefined, 'FLUX_Dev'],
    ['buildSimpleSDWorkflow', undefined, 'SD15'],
    ['buildSimpleSDWorkflow', 'sdxl-i2i', 'SDXL'],
    ['unknown', undefined, 'Unknown'],
  ])(
    'uses the product folder and preserves the date and model for %s',
    (workflow, variant, model) => {
      expect(getWorkflowFilenamePrefix(workflow, variant)).toBe(
        `PanaChat/%year%-%month%-%day%/${model}`,
      );
    },
  );
});
