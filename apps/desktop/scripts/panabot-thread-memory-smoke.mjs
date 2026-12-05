import assert from 'node:assert/strict';

import { expect } from '@playwright/test';

const decision = 'The monthly report belongs in the Atlas archive.';
const details = Array.from({ length: 6 }, (_, index) => 'Monthly detail ' + (index + 1));
const recall = 'Which archive did we choose?';
const recallAfterRestart = 'Where does the monthly report go after restart?';
const answer = 'The monthly report belongs in Atlas.';
const answerAfterRestart = 'After restart, the monthly report still belongs in Atlas.';

export function threadMemoryReply(request, send, model) {
  assert.equal(request.model, model);
  const last = request.messages.at(-1)?.content;
  let text;
  if (request.messages[0]?.content.startsWith('Summarize earlier messages')) {
    assert.equal(request.tools, undefined);
    assert(
      last.includes(decision),
      'The model did not receive the original decision to summarize.',
    );
    text = decision;
  } else if (last === recall || last === recallAfterRestart) {
    assert(
      request.messages.some(
        ({ content }) =>
          content.startsWith('Summary of earlier messages') && content.includes(decision),
      ),
      'The reply did not receive the decision in its saved conversation summary.',
    );
    assert(
      !request.messages.some(({ content }) => content === decision),
      'The first turn should be represented by the summary.',
    );
    text = last === recall ? answer : answerAfterRestart;
  } else if (last === decision || details.includes(last)) {
    text = 'Recorded.';
  } else {
    throw new Error('Unexpected prompt during the installed conversation memory check.');
  }
  send('text', text);
  send('usage', { totalInputTokens: 55, totalOutputTokens: 12, totalTokens: 67 });
  send('stop', 'stop');
}

export async function verifyThreadMemory({
  calls,
  close,
  guest,
  messages,
  openPanaBot,
  page,
  saveScreenshot,
  scope,
  start,
  submitPrompt,
  terminalRun,
}) {
  const before = calls.length;
  for (const prompt of [decision, ...details]) {
    await submitPrompt(guest, prompt);
    await terminalRun(page, scope, prompt);
  }
  assert.equal(calls.length, before + 7);

  await submitPrompt(guest, recall);
  const remembered = await terminalRun(page, scope, recall);
  assert.equal(remembered.result, answer);
  assert.equal(remembered.requests.length, 2, 'Expected a summary request and a reply request.');
  await expect(messages(guest).getByText(answer, { exact: true })).toBeVisible();
  await saveScreenshot(page, 'thread-memory.png');

  await close();
  const reopenedPage = await start();
  const reopenedGuest = await openPanaBot(reopenedPage);
  await submitPrompt(reopenedGuest, recallAfterRestart);
  const restored = await terminalRun(reopenedPage, scope, recallAfterRestart);
  assert.equal(restored.result, answerAfterRestart);
  assert.equal(restored.requests.length, 1, 'The saved summary should be reused.');
  assert.equal(calls.length, before + 10);
  await expect(
    messages(reopenedGuest).getByText(answerAfterRestart, { exact: true }),
  ).toBeVisible();
  await saveScreenshot(reopenedPage, 'thread-memory-after-restart.png');
}
