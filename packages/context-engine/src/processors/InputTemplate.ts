import debug from 'debug';

import { BaseProcessor } from '../base/BaseProcessor';
import type { PipelineContext, ProcessorOptions } from '../types';

declare module '../types' {
  interface PipelineContextMetadataOverrides {
    inputTemplateProcessed?: number;
  }
}

const log = debug('context-engine:processor:InputTemplateProcessor');

export interface InputTemplateConfig {
  /** Input message template string */
  inputTemplate?: string;
}

/**
 * Input Template Processor
 * Responsible for applying input message templates to user messages
 */
export class InputTemplateProcessor extends BaseProcessor {
  readonly name = 'InputTemplateProcessor';

  constructor(
    private config: InputTemplateConfig,
    options: ProcessorOptions = {},
  ) {
    super(options);
  }

  protected async doProcess(context: PipelineContext): Promise<PipelineContext> {
    const clonedContext = this.cloneContext(context);

    // Skip processing if no template is configured
    if (!this.config.inputTemplate) {
      log('No input template configured, skipping processing');
      return this.markAsExecuted(clonedContext);
    }

    const template = this.config.inputTemplate;
    let processedCount = 0;

    // Only the documented text placeholder is interpreted. Preserve messages
    // using unsupported template syntax and structured multimodal content.
    if (!template.includes('<%')) {
      clonedContext.messages = clonedContext.messages.map((message) => {
        if (
          message.role !== 'user' ||
          typeof message.content !== 'string' ||
          message.metadata?.subAgentCallback
        ) {
          return message;
        }
        const text = message.content;
        const content = template.replaceAll(/\{\{\s*text\s*\}\}/g, () => text);
        if (content === text) return message;
        processedCount++;
        return { ...message, content };
      });
    }

    // Update metadata
    clonedContext.metadata.inputTemplateProcessed = processedCount;

    log(`Input template processing completed, processed ${processedCount} messages`);

    return this.markAsExecuted(clonedContext);
  }
}
