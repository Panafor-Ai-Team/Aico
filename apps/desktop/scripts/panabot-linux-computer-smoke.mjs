import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

import { expect } from '@playwright/test';

import {
  prepareDesktopFilesFixture,
  verifyDocumentCreation,
  verifyDownloadsListing,
} from './panabot-desktop-files-smoke.mjs';
import { navigateSection } from './panabot-workspace-smoke.mjs';

const exercise = 'Open the Linux test pad and enter the sample.';
const sample = 'PanaBot Linux control';
const checkStop = 'Check that the Linux desktop tools are off.';
const malformedToolPrompt = 'Check for an open window again.';
let target;
let submitPoint;

function call(send, name, args) {
  send('tool_calls', [
    {
      function: { arguments: JSON.stringify(args), name },
      id: 'linux-' + name,
      index: 0,
      type: 'function',
    },
  ]);
  send('stop', 'tool_calls');
}

export function linuxComputerReply(request, send) {
  const last = request.messages.at(-1);
  const image =
    Array.isArray(last.content) && last.content.find((part) => part.type === 'image_url');
  const message = image ? request.messages.at(-2) : last;
  if (message.content === checkStop) {
    assert(!(request.tools ?? []).some(({ function: tool }) => tool.name.startsWith('desktop_')));
    send('text', 'Desktop control is off.');
    send('stop', 'stop');
  } else if (message.content === malformedToolPrompt) {
    assert(request.tools.some(({ function: tool }) => tool.name === 'desktop_list_windows'));
    send('text', 'Checking again. <too');
    send('text', 'l_call><function=desktop_list_windows></function></tool_call>');
    send('stop', 'stop');
  } else if (message.content === exercise) {
    assert(request.tools.some(({ function: tool }) => tool.name === 'request_desktop_access'));
    assert(!request.tools.some(({ function: tool }) => tool.name.startsWith('desktop_')));
    call(send, 'request_desktop_access', {});
  } else if (message.tool_call_id === 'linux-request_desktop_access') {
    assert.equal(JSON.parse(message.content).status, 'granted');
    assert(request.tools.some(({ function: tool }) => tool.name === 'desktop_list_windows'));
    call(send, 'desktop_list_windows', {});
  } else if (message.tool_call_id === 'linux-desktop_list_windows') {
    const result = JSON.parse(message.content);
    assert(result.ok, message.content);
    const window = result.data.windows.find((item) => item.title === 'PanaBot QA Pad');
    assert(window && window.pid === target.pid, 'the driver must see the external Linux window');
    target.window_id = window.window_id;
    call(send, 'desktop_get_window_state', {
      ...target,
      include_accessibility_tree: false,
      include_screenshot: true,
    });
  } else if (message.tool_call_id === 'linux-desktop_get_window_state') {
    assert(JSON.parse(message.content).ok, message.content);
    assert(image?.image_url.url.startsWith('data:image/png;base64,'));
    const png = Buffer.from(image.image_url.url.split(',')[1], 'base64');
    submitPoint = {
      x: Math.round(png.readUInt32BE(16) * 0.72),
      y: Math.round(png.readUInt32BE(20) * 0.83),
    };
    call(send, 'desktop_type_text', { ...target, text: sample });
  } else if (message.tool_call_id === 'linux-desktop_type_text') {
    assert(JSON.parse(message.content).ok, message.content);
    call(send, 'desktop_click', { ...target, ...submitPoint });
  } else if (message.tool_call_id === 'linux-desktop_click') {
    assert(JSON.parse(message.content).ok, message.content);
    send('text', 'Finished the Linux pad.');
    send('stop', 'stop');
  } else return false;
  return true;
}

export async function verifyLinuxComputer({
  botName,
  desktop,
  dir,
  page,
  guest,
  submitPrompt,
  terminalRun,
  scope,
}) {
  await prepareDesktopFilesFixture(desktop, dir);
  await desktop.evaluate(({ dialog }) => {
    const show = dialog.showMessageBox.bind(dialog);
    let asked = false;
    dialog.showMessageBox = async (...args) => {
      if (args.at(-1).title === 'Allow desktop control for this schedule?')
        return { checkboxChecked: false, response: 1 };
      if (args.at(-1).title !== 'Allow full desktop control?') return show(...args);
      const response = asked ? 1 : 0;
      asked = true;
      return { checkboxChecked: false, response };
    };
  });
  const dialog = guest.getByRole('dialog');
  const stop = page.getByRole('button', { exact: true, name: 'Stop desktop control' });
  const allow = page.getByRole('button', { exact: true, name: 'Allow desktop control' });
  await guest
    .locator('nav.window-rail')
    .getByRole('button', { exact: true, name: 'Settings' })
    .click();
  await dialog.getByRole('button', { exact: true, name: 'Computer tools' }).click();
  await allow.click();
  await expect(allow).toBeEnabled();
  await expect(stop).toHaveCount(0);
  await page.getByRole('button', { exact: true, name: 'Close panel' }).click();
  await dialog.getByRole('button', { exact: true, name: 'Close' }).click();

  const pad = spawn('zenity', ['--entry', '--title=PanaBot QA Pad', '--text=Desktop input test'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let entered = '';
  pad.stdout.on('data', (bytes) => {
    entered += bytes;
  });
  const ready = new Promise((resolve, reject) => {
    pad.once('spawn', resolve);
    pad.once('error', reject);
  });
  try {
    await ready;
    target = { pid: pad.pid };
    await delay(1_000);
    await submitPrompt(guest, exercise);
    await terminalRun(page, scope, exercise);
    await expect(stop).toBeVisible();
    await expect.poll(() => entered.trim()).toBe(sample);
    await verifyDownloadsListing({ guest, page, scope, submitPrompt, terminalRun });
    await verifyDocumentCreation({ dir, guest, page, scope, submitPrompt, terminalRun });
    await submitPrompt(guest, malformedToolPrompt);
    const malformed = await terminalRun(page, scope, malformedToolPrompt, 'needs_review');
    assert.equal(malformed.reason, 'PANABOT_TOOL_INPUT');
    await expect(guest.getByText(/<tool_call>|<function=/u)).toHaveCount(0);
    await stop.click();
    await expect(stop).toBeHidden();
    await submitPrompt(guest, checkStop);
    await terminalRun(page, scope, checkStop);
    console.info(
      'LINUX CONTROL: requested permission in chat, captured and operated a real external window, then stopped.',
    );
  } finally {
    pad.kill();
    target = undefined;
    submitPoint = undefined;
  }
  await navigateSection(guest, 'schedule');
  await guest.getByRole('button', { exact: true, name: 'Add daily schedule' }).click();
  const schedule = guest.getByRole('dialog');
  const name = 'Native desktop check';
  await schedule.getByRole('textbox', { name: 'Schedule name' }).fill(name);
  await schedule.locator('select[name="agent"]').selectOption({ label: botName });
  await schedule
    .getByRole('textbox', { name: 'What should this agent do?' })
    .fill('Check the sample window.');
  await schedule.locator('input[name="time"]').fill('16:15');
  await schedule.getByRole('checkbox', { name: 'Enabled' }).check();
  await schedule.getByRole('button', { exact: true, name: 'Save' }).click();
  await expect(schedule).toBeHidden();
  await guest.locator('.panabot-routine-list').getByRole('button', { name }).click();
  const allowSchedule = schedule.getByRole('button', {
    name: 'Allow desktop control for this schedule',
  });
  const revokeSchedule = schedule.getByRole('button', {
    name: 'Revoke desktop control for this schedule',
  });
  await allowSchedule.click();
  await expect(revokeSchedule).toBeVisible();
  await expect(stop).toHaveCount(0);
  await revokeSchedule.click();
  await expect(allowSchedule).toBeVisible();
  console.info(
    'LINUX CONTROL: a schedule can independently receive and revoke desktop permission.',
  );
}
