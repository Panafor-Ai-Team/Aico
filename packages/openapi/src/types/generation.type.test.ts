import { describe, expect, it } from 'vitest';

import {
  CreateImageGenerationRequestSchema,
  CreateVideoGenerationRequestSchema,
} from './generation.type';

describe.each([CreateImageGenerationRequestSchema, CreateVideoGenerationRequestSchema])(
  'managed generation payer',
  (schema) => {
    it('requires an explicit valid payer', () => {
      const request = { model: 'model', provider: 'aico', prompt: 'hello' };
      const aicoBilling = { source: 'organization', organizationId: 'org-1' };
      expect(schema.safeParse(request).success).toBe(false);
      expect(
        schema.safeParse({ ...request, aicoBilling: { source: 'organization' } }).success,
      ).toBe(false);
      expect(schema.parse({ ...request, aicoBilling })).toMatchObject({ aicoBilling });
    });
  },
);
