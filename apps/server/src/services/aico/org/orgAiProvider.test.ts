// @vitest-environment node
import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { managerNarrative } from './managerQuestions';
import { deploymentPin } from './orgAiDeployment';
import { configuredClassifier, configuredManager } from './orgAiProvider';
import { calibrationPin, classifierInstruction } from './usageClassifierService';

const settings = vi.hoisted(() => ({}) as Record<string, string | number | boolean | undefined>);
vi.mock('@/envs/aico', () => ({ aicoEnv: settings }));
const classifierKey = randomUUID();
const managerKey = randomUUID();
const common = {
  version: 1,
  provider: 'fixture',
  model: 'm-1',
  region: 'regional',
  origin: 'https://eu.example.test',
  funding: 'platform',
  training: false,
  retention: false,
  maxMicroUsd: 15,
};
const classification = {
  ...common,
  approvalId: 'approval-C',
  credentialRef: 'ref-C',
  attemptLimit: 2,
  threshold: 0.8,
  calibrationId: 'c'.repeat(64),
};
const manager = { ...common, maxTokens: 512, approvalId: 'approval-M', credentialRef: 'ref-M' };
const predicted = {
  category: 'sales_support',
  confidence: 0.91,
  complexity: 'low',
  workRelevance: 'work',
};
const response = (result: unknown, extra: Record<string, unknown> = {}) =>
  Response.json({
    model: 'm-1',
    usage: { total_tokens: 70 },
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }],
    ...extra,
  });
const request = vi.fn(async (_url: string, _params: RequestInit) => response(predicted));
const classify = () =>
  configuredClassifier()!.predict({
    text: 'synthetic text',
    instruction: classifierInstruction,
    signal: AbortSignal.timeout(5000),
  });
const citation = 'a'.repeat(64);
const answer = () => {
  const adapter = configuredManager();
  return managerNarrative(adapter, adapter.ceiling, 'trend', citation);
};
beforeEach(() => {
  Object.assign(settings, {
    AICO_ORG_WORKSPACE: true,
    AICO_ORG_USAGE_ATTRIBUTION: true,
    AICO_ORG_REPORTS_ENABLED: true,
    AICO_ORG_CLASSIFIER_ENABLED: true,
    AICO_ORG_CLASSIFIER_MODEL_ENABLED: true,
    AICO_ORG_CLASSIFIER_API_KEY: classifierKey,
    AICO_ORG_CLASSIFIER_DEPLOYMENT_PIN: deploymentPin('classifier', classification),
    AICO_ORG_AI_MANAGER_DEPLOYMENT_PIN: deploymentPin('manager', manager),
    AICO_ORG_CLASSIFIER_CALIBRATION_PIN: calibrationPin(classification),
    AICO_ORG_CLASSIFIER_DAILY_MICRO_USD: 100,
    AICO_ORG_CLASSIFIER_PROVIDER_POLICY: JSON.stringify(classification),
    AICO_ORG_CLASSIFIER_APPROVAL_ID: classification.approvalId,
    AICO_ORG_CLASSIFIER_CREDENTIAL_REF: classification.credentialRef,
    AICO_ORG_AI_MANAGER_ENABLED: true,
    AICO_ORG_AI_MANAGER_MODEL_ENABLED: true,
    AICO_ORG_AI_MANAGER_API_KEY: managerKey,
    AICO_ORG_AI_MANAGER_MAX_TOKENS: 512,
    AICO_ORG_AI_MANAGER_DAILY_MICRO_USD: 80,
    AICO_ORG_AI_MANAGER_DAILY_TOKENS: 1000,
    AICO_ORG_AI_MANAGER_PROVIDER_POLICY: JSON.stringify(manager),
    AICO_ORG_AI_MANAGER_APPROVAL_ID: manager.approvalId,
    AICO_ORG_AI_MANAGER_CREDENTIAL_REF: manager.credentialRef,
  });
  vi.stubGlobal('fetch', request);
});
afterEach(() => {
  for (const key of Object.keys(settings)) delete settings[key];
  vi.unstubAllGlobals();
  request.mockReset();
});

it('binds each call to its own platform credential and sends no report values or citation', async () => {
  await expect(classify()).resolves.toEqual(predicted);
  request.mockResolvedValueOnce(response({ narrative: 'period' }));
  await expect(answer()).resolves.toBe('period');
  expect(request).toHaveBeenCalledTimes(2);
  for (const [i, [url, params]] of request.mock.calls.entries()) {
    expect(url).toBe('https://eu.example.test/v1/chat/completions');
    expect(params).toMatchObject({
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      headers: { Authorization: 'Bearer ' + (i ? managerKey : classifierKey) },
      signal: expect.any(AbortSignal),
    });
    const body = JSON.parse(String(params.body));
    expect(body).toMatchObject({ model: 'm-1', stream: false, store: false, max_tokens: 128 });
    expect(body.messages).toEqual([
      { role: 'system', content: expect.any(String) },
      { role: 'user', content: i ? 'trend' : 'synthetic text' },
    ]);
    expect(String(params.body)).not.toContain(citation);
    expect(String(params.body)).not.toContain('ref-');
  }
});

it.each([
  { approvalId: 'wrong' },
  { credentialRef: 'wrong' },
  { maxMicroUsd: 101 },
  { version: 2 },
  { retention: true },
  { training: true },
  { funding: 'organization' },
  { model: '' },
  { origin: 'http://eu.example.test' },
  { origin: 'https://127.0.0.1' },
  { origin: 'https://example.test?custom=1' },
  { origin: 'https://caller@example.test' },
  { origin: 'https://example.test:8080' },
  { origin: 'https://example.test/path' },
  { origin: 'https://localhost' },
  { region: '' },
  { extra: 'invalid' },
])('rejects unsafe or unapproved deployment settings for both clients %o', (patch) => {
  settings.AICO_ORG_CLASSIFIER_PROVIDER_POLICY = JSON.stringify({ ...classification, ...patch });
  settings.AICO_ORG_AI_MANAGER_PROVIDER_POLICY = JSON.stringify({ ...manager, ...patch });
  expect(configuredClassifier()).toBeUndefined();
  expect(configuredManager().approved).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it('rejects credential reuse across features and customer billing', () => {
  settings.AICO_SHARED_INFERENCE_API_KEY = classifierKey;
  settings.AICO_EMBEDDING_OPENROUTER_API_KEY = managerKey;
  expect(configuredClassifier()).toBeUndefined();
  expect(configuredManager().approved).toBe(false);
  delete settings.AICO_SHARED_INFERENCE_API_KEY;
  delete settings.AICO_EMBEDDING_OPENROUTER_API_KEY;
  settings.AICO_ORG_CLASSIFIER_API_KEY = managerKey;
  expect(configuredClassifier()).toBeUndefined();
  expect(configuredManager().approved).toBe(false);
});

it('requires each switch, separate credentials, budgets, and classifier calibration', () => {
  for (const prefix of ['CLASSIFIER', 'AI_MANAGER']) {
    for (const field of [
      'ENABLED',
      'MODEL_ENABLED',
      'API_KEY',
      'DAILY_MICRO_USD',
      'PROVIDER_POLICY',
      'DEPLOYMENT_PIN',
      'APPROVAL_ID',
      'CREDENTIAL_REF',
    ]) {
      const key = 'AICO_ORG_' + prefix + '_' + field;
      const original = settings[key];
      delete settings[key];
      expect(!!configuredClassifier()).toBe(prefix !== 'CLASSIFIER');
      expect(configuredManager().approved).toBe(prefix !== 'AI_MANAGER');
      settings[key] = original;
    }
  }
  settings.AICO_ORG_AI_MANAGER_DAILY_TOKENS = 0;
  expect(configuredManager().approved).toBe(false);
  for (const change of [{ calibrationId: undefined }, { threshold: 0 }, { attemptLimit: 5 }]) {
    settings.AICO_ORG_CLASSIFIER_PROVIDER_POLICY = JSON.stringify({ ...classification, ...change });
    expect(configuredClassifier()).toBeUndefined();
  }
  expect(request).not.toHaveBeenCalled();
});

it('keeps malformed replies and errors private, without posting a second time', async () => {
  for (const bad of [
    new Response('sensitive', { status: 500 }),
    new Response('sensitive'),
    response(predicted, { model: 'wrong' }),
    response(predicted, { usage: { total_tokens: 10500 } }),
    response(predicted, { choices: [] }),
    response(predicted, { extra: 'x'.repeat(20000) }),
  ]) {
    request.mockResolvedValueOnce(bad);
    await expect(classify()).rejects.toThrow(/^ORG_PLATFORM_UNAVAILABLE$/);
  }
  request.mockRejectedValueOnce(new Error('unexpected provider echo'));
  await expect(classify()).rejects.toThrow(/^ORG_PLATFORM_UNAVAILABLE$/);
  expect(request).toHaveBeenCalledTimes(7);
});

it('rejects forged manager claims and returns deterministic tools on failures', async () => {
  for (const result of [
    { narrative: 'period', citation },
    { narrative: 'numbers' },
    { narrative: 'period', tokens: 1 },
  ]) {
    request.mockResolvedValueOnce(response(result));
    expect(await answer()).toBeNull();
  }
  request.mockResolvedValueOnce(
    response({ narrative: 'review' }, { usage: { total_tokens: 513 } }),
  );
  expect(await answer()).toBeNull();
});

it('rejects stale held-out approval after a model, origin, region, threshold or report change', () => {
  for (const change of [
    { model: 'm-2' },
    { origin: 'https://other.example.test' },
    { region: 'different' },
    { threshold: 0.81 },
    { calibrationId: 'b'.repeat(64) },
  ]) {
    settings.AICO_ORG_CLASSIFIER_PROVIDER_POLICY = JSON.stringify({ ...classification, ...change });
    settings.AICO_ORG_CLASSIFIER_DEPLOYMENT_PIN = deploymentPin('classifier', {
      ...classification,
      ...change,
    });
    expect(configuredClassifier()).toBeUndefined();
  }
  settings.AICO_ORG_CLASSIFIER_DEPLOYMENT_PIN = deploymentPin('classifier', classification);
  settings.AICO_ORG_CLASSIFIER_PROVIDER_POLICY = JSON.stringify(classification);
  delete settings.AICO_ORG_CLASSIFIER_CALIBRATION_PIN;
  expect(configuredClassifier()).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

it.each([
  { origin: 'https://alternative.example.test' },
  { maxMicroUsd: 14 },
  { provider: 'second' },
  { model: 'm-2' },
  { region: 'alternate' },
])('rejects a valid but changed manager deployment %o with the same approval', async (patch) => {
  settings.AICO_ORG_AI_MANAGER_PROVIDER_POLICY = JSON.stringify({ ...manager, ...patch });
  expect(configuredManager().approved).toBe(false);
  await expect(answer()).resolves.toBeNull();
  expect(configuredClassifier()).toBeDefined();
  expect(request).not.toHaveBeenCalled();
});

it.each([{ maxMicroUsd: 14 }, { attemptLimit: 1 }, { attemptLimit: 3 }])(
  'rejects classifier spending and retry drift %o despite current calibration',
  (patch) => {
    const changed = { ...classification, ...patch };
    expect(calibrationPin(changed)).toBe(settings.AICO_ORG_CLASSIFIER_CALIBRATION_PIN);
    settings.AICO_ORG_CLASSIFIER_PROVIDER_POLICY = JSON.stringify(changed);
    expect(configuredClassifier()).toBeUndefined();
    expect(configuredManager().approved).toBe(true);
    expect(request).not.toHaveBeenCalled();
  },
);

it('pins credential references and manager token bounds even if mirrored settings change', () => {
  const changed = { ...manager, maxTokens: 900 };
  settings.AICO_ORG_AI_MANAGER_MAX_TOKENS = changed.maxTokens;
  settings.AICO_ORG_AI_MANAGER_PROVIDER_POLICY = JSON.stringify(changed);
  expect(configuredManager().approved).toBe(false);
  settings.AICO_ORG_AI_MANAGER_MAX_TOKENS = manager.maxTokens;
  settings.AICO_ORG_AI_MANAGER_CREDENTIAL_REF = 'replacement';
  settings.AICO_ORG_AI_MANAGER_PROVIDER_POLICY = JSON.stringify({
    ...manager,
    credentialRef: 'replacement',
  });
  settings.AICO_ORG_CLASSIFIER_CREDENTIAL_REF = 'another';
  settings.AICO_ORG_CLASSIFIER_PROVIDER_POLICY = JSON.stringify({
    ...classification,
    credentialRef: 'another',
  });
  expect(configuredManager().approved).toBe(false);
  expect(configuredClassifier()).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

it('accepts a reordered manifest while rejecting swapped deployment approvals', () => {
  settings.AICO_ORG_AI_MANAGER_PROVIDER_POLICY = JSON.stringify(
    Object.fromEntries(Object.entries(manager).reverse()),
  );
  expect(configuredManager().approved).toBe(true);
  settings.AICO_ORG_AI_MANAGER_DEPLOYMENT_PIN = deploymentPin('classifier', classification);
  settings.AICO_ORG_CLASSIFIER_DEPLOYMENT_PIN = deploymentPin('manager', manager);
  expect(configuredManager().approved).toBe(false);
  expect(configuredClassifier()).toBeUndefined();
});

it('requires measured DeepSeek gateway cost within the pinned ceiling for member funding', async () => {
  const manifest = { ...classification, model: 'deepseek-chat', funding: 'member' };
  Object.assign(settings, {
    AICO_ORG_CLASSIFIER_DEPLOYMENT_PIN: deploymentPin('classifier', manifest),
    AICO_ORG_CLASSIFIER_CALIBRATION_PIN: calibrationPin(manifest),
    AICO_ORG_CLASSIFIER_PROVIDER_POLICY: JSON.stringify(manifest),
  });
  const reply = (cost?: number) =>
    response(predicted, {
      model: manifest.model,
      usage: { total_tokens: 70, cost_micro_usd: cost },
    });
  request
    .mockResolvedValueOnce(reply(7))
    .mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(reply(16));
  await expect(classify()).resolves.toEqual({ result: predicted, micro: 7 });
  await expect(classify()).rejects.toThrow();
  await expect(classify()).rejects.toThrow();
});
