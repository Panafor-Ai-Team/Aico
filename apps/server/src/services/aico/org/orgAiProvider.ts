import { z } from 'zod';

import { aicoEnv } from '@/envs/aico';

import { disabledManagerAdapter, type ManagerPlatformAdapter } from './managerQuestions';
import {
  classifier,
  classifierTokenLimit,
  type Deployment,
  deploymentPin,
  guidance,
  manager,
  maxOutput,
  readManifest,
} from './orgAiDeployment';
import { classificationVersion, reportingEnabled } from './orgReportingService';
import { calibrationPin, classifierInstruction } from './usageClassifierService';
import type { ApprovedClassifier } from './usageClassifierWorker';

function dedicated(key: string | undefined, other: string | undefined): key is string {
  return (
    !!key &&
    /^[\x21-\x7E]{1,1024}$/.test(key) &&
    ![
      other,
      aicoEnv.AICO_SHARED_INFERENCE_API_KEY,
      aicoEnv.AICO_CONTROL_PLANE_SERVICE_TOKEN,
      aicoEnv.CHEAPVIBECODE_MANAGEMENT_API_KEY,
      aicoEnv.OPENROUTER_MANAGEMENT_API_KEY,
      aicoEnv.AICO_EMBEDDING_OPENROUTER_API_KEY,
    ].some((value) => value?.trim() === key)
  );
}

const envelope = z.object({
  model: z.string(),
  choices: z.tuple([
    z.object({
      finish_reason: z.literal('stop'),
      message: z.object({ content: z.string().min(1).max(2048) }),
    }),
  ]),
  usage: z.object({
    cost_micro_usd: z.number().int().nonnegative().safe().optional(),
    total_tokens: z.number().int().safe().positive(),
  }),
});

const unavailable = () => new Error('ORG_PLATFORM_UNAVAILABLE');

// Limit the decompressed reply as well as the requested number of tokens.
async function readReply(response: Response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw unavailable();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let value = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 16384) throw unavailable();
      value += decoder.decode(chunk.value, { stream: true });
    }
    return envelope.parse(JSON.parse(value + decoder.decode()));
  } finally {
    await reader.cancel();
  }
}

async function complete(
  config: Omit<Deployment, 'funding'> & { funding: 'platform' | 'member' },
  key: string,
  system: string,
  input: string,
  maxTokens: number,
  signal: AbortSignal,
) {
  // Reserve the approved worst case before dispatch. Reject inputs too large
  // for the configured token envelope even at one token per UTF-8 byte.
  if (
    signal.aborted ||
    Buffer.byteLength(system) + Buffer.byteLength(input) + maxOutput + 128 > maxTokens
  )
    throw unavailable();
  try {
    const response = await fetch(config.origin + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      signal,
      body: JSON.stringify({
        model: config.model,
        store: false,
        stream: false,
        max_tokens: maxOutput,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: input },
        ],
      }),
    });
    const reply = await readReply(response);
    if (reply.model !== config.model || reply.usage.total_tokens > maxTokens) throw unavailable();
    const result: unknown = JSON.parse(reply.choices[0].message.content);
    return { result, micro: reply.usage.cost_micro_usd, tokens: reply.usage.total_tokens };
  } catch {
    // Provider errors, invalid JSON and validation diagnostics can echo input.
    throw unavailable();
  }
}

export function configuredClassifier(): ApprovedClassifier | undefined {
  if (
    !reportingEnabled() ||
    !aicoEnv.AICO_ORG_CLASSIFIER_ENABLED ||
    !aicoEnv.AICO_ORG_CLASSIFIER_MODEL_ENABLED
  )
    return;
  const config = classifier.safeParse(readManifest(aicoEnv.AICO_ORG_CLASSIFIER_PROVIDER_POLICY));
  const key = aicoEnv.AICO_ORG_CLASSIFIER_API_KEY;
  if (
    !config.success ||
    config.data.version !== classificationVersion ||
    (config.data.funding === 'member' &&
      !/^(?:deepseek\/)?deepseek-[a-z0-9.-]+$/i.test(config.data.model)) ||
    deploymentPin('classifier', config.data) !== aicoEnv.AICO_ORG_CLASSIFIER_DEPLOYMENT_PIN ||
    config.data.approvalId !== aicoEnv.AICO_ORG_CLASSIFIER_APPROVAL_ID ||
    calibrationPin(config.data) !== aicoEnv.AICO_ORG_CLASSIFIER_CALIBRATION_PIN ||
    config.data.credentialRef !== aicoEnv.AICO_ORG_CLASSIFIER_CREDENTIAL_REF ||
    config.data.credentialRef === aicoEnv.AICO_ORG_AI_MANAGER_CREDENTIAL_REF ||
    !(aicoEnv.AICO_ORG_CLASSIFIER_DAILY_MICRO_USD >= config.data.maxMicroUsd) ||
    !dedicated(key, aicoEnv.AICO_ORG_AI_MANAGER_API_KEY)
  )
    return;
  const { origin, calibrationId: _calibrationId, ...policy } = config.data;
  return {
    policy,
    async predict({ instruction, text, signal }) {
      if (instruction !== classifierInstruction || !text.trim() || Buffer.byteLength(text) > 8192)
        throw unavailable();
      const { result, micro } = await complete(
        { ...policy, origin },
        key,
        instruction,
        text,
        classifierTokenLimit,
        signal,
      );
      if (policy.funding === 'member') {
        if (micro === undefined || micro > policy.maxMicroUsd) throw unavailable();
        return { result, micro };
      }
      return result;
    },
  };
}

const advisory = z.object({ narrative: z.enum(['period', 'review', 'coverage']) }).strict();
export function configuredManager(): ManagerPlatformAdapter {
  if (
    !reportingEnabled() ||
    !aicoEnv.AICO_ORG_AI_MANAGER_ENABLED ||
    !aicoEnv.AICO_ORG_AI_MANAGER_MODEL_ENABLED
  )
    return disabledManagerAdapter;
  const config = manager.safeParse(readManifest(aicoEnv.AICO_ORG_AI_MANAGER_PROVIDER_POLICY));
  const key = aicoEnv.AICO_ORG_AI_MANAGER_API_KEY;
  const max = aicoEnv.AICO_ORG_AI_MANAGER_MAX_TOKENS;
  if (
    !config.success ||
    config.data.maxTokens !== max ||
    deploymentPin('manager', config.data) !== aicoEnv.AICO_ORG_AI_MANAGER_DEPLOYMENT_PIN ||
    config.data.approvalId !== aicoEnv.AICO_ORG_AI_MANAGER_APPROVAL_ID ||
    config.data.credentialRef !== aicoEnv.AICO_ORG_AI_MANAGER_CREDENTIAL_REF ||
    config.data.credentialRef === aicoEnv.AICO_ORG_CLASSIFIER_CREDENTIAL_REF ||
    !(aicoEnv.AICO_ORG_AI_MANAGER_DAILY_MICRO_USD >= config.data.maxMicroUsd) ||
    !(max >= 512 && aicoEnv.AICO_ORG_AI_MANAGER_DAILY_TOKENS >= max) ||
    !dedicated(key, aicoEnv.AICO_ORG_CLASSIFIER_API_KEY)
  )
    return disabledManagerAdapter;
  const microUsd = config.data.maxMicroUsd;
  return {
    approved: true,
    billing: 'platform',
    ceiling: { tokens: max, microUsd },
    async generate({ tool, citation, signal }) {
      // Never transmit a citation, organization, report, prior answer or question.
      const { result, tokens } = await complete(config.data, key, guidance, tool, max, signal);
      const parsed = advisory.safeParse(result);
      return parsed.success ? { ...parsed.data, tool, citation, tokens, microUsd } : null;
    },
  };
}
