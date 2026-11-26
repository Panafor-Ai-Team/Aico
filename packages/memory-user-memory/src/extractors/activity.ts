import { renderPlaceholderTemplate } from '@lobechat/context-engine';
import { z } from 'zod';

import { activityPrompt } from '../prompts';
import type { ActivityMemory } from '../schemas';
import { ActivityMemorySchema } from '../schemas';
import type { ExtractorTemplateProps } from '../types';
import { BaseMemoryExtractor } from './base';

const activityOutputShape = z.object({ memories: z.array(z.unknown()) });
const activityOutputSchema = z.custom<ActivityMemory>(
  (value) => activityOutputShape.safeParse(value).success,
);

export class ActivityExtractor extends BaseMemoryExtractor<ActivityMemory> {
  getPrompt(): string {
    return activityPrompt;
  }

  protected getPromptName(): string {
    return 'layer-activity';
  }

  getSchema() {
    return ActivityMemorySchema;
  }

  // Individual items are normalized and validated during persistence.
  protected getResultSchema() {
    return activityOutputSchema;
  }

  getTemplateProps(options: ExtractorTemplateProps) {
    return {
      availableCategories: options.availableCategories,
      language: options.language,
      retrievedContext: options.retrievedContexts?.join('\n\n') || 'No similar memories retrieved.',
      sessionDate: options.sessionDate,
      topK: options.topK,
      username: options.username,
    };
  }

  buildUserPrompt(options: ExtractorTemplateProps): string {
    if (!this.promptTemplate) {
      throw new Error('Prompt template not loaded');
    }

    return renderPlaceholderTemplate(this.promptTemplate!, this.getTemplateProps(options));
  }
}
