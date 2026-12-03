import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { expect } from '@playwright/test';

const exercise = 'Use the Windows test pad to click the check button and type the sample.';
const sample = 'PanaBot Windows 104';
const checkStop = 'Check whether desktop controls are available now.';
let target;
function call(sending, name, args, id) {
  sending('tool_calls', [
    {
      function: { name: 'desktop_' + name, arguments: JSON.stringify(args) },
      id,
      index: 0,
      type: 'function',
    },
  ]);
  sending('stop', 'tool_calls');
}
export function computerReply(request, sending) {
  const finalMessage = request.messages.at(-1);
  const observation = Array.isArray(finalMessage.content)
    ? finalMessage.content.find((part) => part.type === 'image_url')
    : undefined;
  const last = observation ? request.messages.at(-2) : finalMessage;
  if (last.content === checkStop) {
    assert(!request.tools.some((tool) => tool.function.name.startsWith('desktop_')));
    sending('text', 'Desktop control is off.');
    sending('stop', 'stop');
  } else if (last.content === exercise) {
    assert(request.tools.some((tool) => tool.function.name === 'desktop_click'));
    call(sending, 'list_windows', { pid: target.pid }, 'native-list');
  } else if (last.tool_call_id === 'native-list') {
    const result = JSON.parse(last.content);
    assert(result.ok, last.content);
    const windows = result.data.windows;
    const win = windows.find((entry) => entry.title === 'PanaBot QA Pad');
    assert(win && win.pid === target.pid, 'driver must discover the actual external window');
    target.window_id = win.window_id;
    call(
      sending,
      'get_window_state',
      { ...target, include_screenshot: false, tree_format: 'elements' },
      'native-tree',
    );
  } else if (last.tool_call_id === 'native-tree') {
    const data = JSON.parse(last.content).data;
    const button = data.elements.find((entry) => entry.label === 'Verify click');
    assert(
      button?.element_token,
      'expected the external Windows Forms button in the observed UIA tree: ' +
        JSON.stringify(data).slice(0, 1500),
    );
    call(sending, 'click', { element_token: button.element_token }, 'native-click');
  } else if (last.tool_call_id === 'native-click') {
    assert(JSON.parse(last.content).ok, last.content);
    call(
      sending,
      'type_text',
      { ...target, text: sample, delivery_mode: 'foreground' },
      'native-typing',
    );
  } else if (last.tool_call_id === 'native-typing') {
    assert(JSON.parse(last.content).ok, last.content);
    call(
      sending,
      'get_window_state',
      { ...target, include_screenshot: true, tree_format: 'elements', max_elements: 20 },
      'native-readback',
    );
  } else if (last.tool_call_id === 'native-readback') {
    const data = JSON.parse(last.content);
    assert(data.ok, last.content);
    assert(
      data.data.elements.some((element) => element.role === 'Edit' && element.value === sample),
      'read back text through the external accessibility tree',
    );
    assert(
      observation?.image_url.url.startsWith('data:image/png;base64,'),
      'Windows window screenshot must reach the model',
    );
    const png = Buffer.from(observation.image_url.url.split(',')[1], 'base64');
    assert.equal(png.readUInt32BE(0), 0x89504e47);
    if (process.env.PANABOT_EVIDENCE_DIR)
      writeFileSync(
        path.join(process.env.PANABOT_EVIDENCE_DIR, 'desktop-control-readback.png'),
        png,
      );
    sending('text', 'Finished the Windows pad.');
    sending('stop', 'stop');
  } else return false;
  return true;
}

const ps = 'powershell.exe';
const baseArgs = ['-NoProfile', '-NonInteractive', '-STA'];
const encoded = (code) => Buffer.from(code, 'utf16le').toString('base64');
const fixture = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$f = New-Object Windows.Forms.Form
$f.Text = 'PanaBot QA Pad'
$f.StartPosition = 'Manual'
$f.Location = [Drawing.Point]::new(40,100)
$f.Size = [Drawing.Size]::new(380,240)
$b = New-Object Windows.Forms.Button
$b.Text = 'Verify click'
$b.Location = [Drawing.Point]::new(20,20)
$b.Size = [Drawing.Size]::new(180,40)
$e = New-Object Windows.Forms.TextBox
$e.Name = 'Sample'
$e.AccessibleName = 'Sample'
$e.Location = [Drawing.Point]::new(20,90)
$e.Width = 270
$f.Controls.AddRange(@($b,$e))
$b.Add_Click({[IO.File]::WriteAllText((Join-Path $env:PANABOT_CASE_DIR 'clicked'),'yes'); $f.Activate(); $e.Focus()})
$e.Add_TextChanged({[IO.File]::WriteAllText((Join-Path $env:PANABOT_CASE_DIR 'written'), $e.Text)})
$f.Add_Shown({ $f.Activate(); [IO.File]::WriteAllText((Join-Path $env:PANABOT_CASE_DIR 'shown'), 'yes') })
[Windows.Forms.Application]::Run($f)
`;
const confirm = async (procId, answer) => {
  const script = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ConsentInput {
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
}
'@
$r = [Windows.Automation.AutomationElement]::RootElement
$pc = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$env:PANABOT_DESKTOP_PID)
$nc = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::NameProperty, $env:PANABOT_CONFIRM_BUTTON)
$ac = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::NameProperty, 'Allow this session')
$end = (Get-Date).AddSeconds(20)
do {
  foreach ($w in $r.FindAll([Windows.Automation.TreeScope]::Children,$pc)) {
    if (!$w.FindFirst([Windows.Automation.TreeScope]::Descendants,$ac)) {continue}
    $b = $w.FindFirst([Windows.Automation.TreeScope]::Descendants,$nc)
    if ($b -and $w.Current.ClassName -eq '#32770') {
      $rect=$b.Current.BoundingRectangle
      if ($rect.IsEmpty) { continue }
      [void][ConsentInput]::SetForegroundWindow([IntPtr]$w.Current.NativeWindowHandle)
      [void][ConsentInput]::SetCursorPos([int]($rect.Left+$rect.Width/2),[int]($rect.Top+$rect.Height/2))
      [ConsentInput]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
      Start-Sleep -Milliseconds 80
      [ConsentInput]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
      Write-Output ('Clicked ' + $b.Current.Name + ' in ' + $w.Current.Name)
      exit 0
    }
  }
  Start-Sleep -Milliseconds 100
} while ((Get-Date) -lt $end)
$names = foreach ($w in $r.FindAll([Windows.Automation.TreeScope]::Children,$pc)) { ($w.Current.ClassName + ' ' + $w.Current.Name) }
throw ('Native consent button missing. Windows for installed application: ' + ($names -join ', '))
`;
  await promisify(execFile)(ps, [...baseArgs, '-EncodedCommand', encoded(script)], {
    timeout: 30000,
    env: { ...process.env, PANABOT_DESKTOP_PID: String(procId), PANABOT_CONFIRM_BUTTON: answer },
  });
};

export async function verifyComputer({
  desktop,
  page,
  guest,
  dir,
  submitPrompt,
  terminalRun,
  scope,
}) {
  const external = spawn(ps, [...baseArgs, '-EncodedCommand', encoded(fixture)], {
    env: { ...process.env, PANABOT_CASE_DIR: dir },
    stdio: 'ignore',
    windowsHide: false,
  });
  target = { pid: external.pid };
  const menu = guest.getByRole('dialog');
  const stop = page.getByRole('button', { name: 'Stop desktop control', exact: true });
  const enable = page.getByRole('button', { name: 'Allow desktop control', exact: true });
  const textAt = (file) => readFile(path.join(dir, file), 'utf8').catch(() => '');
  const open = async () => {
    await guest
      .locator('nav.window-rail')
      .getByRole('button', { name: 'Settings', exact: true })
      .click();
    await menu.getByRole('button', { name: 'Computer tools', exact: true }).click();
  };
  const allow = async (answer) => {
    await expect(enable).toBeVisible();
    const pid = await desktop.evaluate(() => process.pid);
    console.info('Choosing native consent action', answer, 'in main PID', pid);
    await Promise.all([confirm(pid, answer), enable.click()]);
    console.info('Native consent action returned', answer);
  };
  try {
    await expect.poll(() => textAt('shown'), { timeout: 15000 }).toBe('yes');
    await desktop.evaluate(({ dialog }) => {
      const show = dialog.showMessageBox.bind(dialog);
      globalThis.panabotTestConsent = [];
      dialog.showMessageBox = async (...args) => {
        const entry = { title: args.at(-1).title, buttons: args.at(-1).buttons };
        globalThis.panabotTestConsent.push(entry);
        const answer = await show(...args);
        entry.response = answer.response;
        return answer;
      };
    });
    await open();
    await allow('Cancel');
    await expect(enable).toBeEnabled();
    await expect(stop).toHaveCount(0);
    await allow('Allow this session');
    await expect(stop).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Close panel', exact: true }).click();
    await menu.getByRole('button', { name: 'Close', exact: true }).click();
    await submitPrompt(guest, exercise);
    await terminalRun(page, scope, exercise);
    await expect.poll(() => textAt('clicked')).toBe('yes');
    await expect.poll(() => textAt('written')).toBe(sample);
    console.info(
      'WINDOWS CONTROL: model discovered a real external HWND, read its UI, clicked its native button and typed into its text box',
    );
    const hotkey = `
Add-Type @'
using System.Runtime.InteropServices;
public static class StopKeys {
 [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, int flags, int extra);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr hwnd);
}
'@
[void][StopKeys]::SetForegroundWindow([IntPtr]([Int64]$env:PANABOT_PAD_HWND))
foreach ($k in @(17,18,16,123)) { [StopKeys]::keybd_event($k,0,0,0) }
foreach ($k in @(123,16,18,17)) { [StopKeys]::keybd_event($k,0,2,0) }
`;
    await promisify(execFile)(ps, [...baseArgs, '-EncodedCommand', encoded(hotkey)], {
      env: { ...process.env, PANABOT_PAD_HWND: String(target.window_id) },
    });
    await expect(stop).toBeHidden();
    await submitPrompt(guest, checkStop);
    await terminalRun(page, scope, checkStop);
    assert.equal(await textAt('written'), sample);
    await open();
    await allow('Allow this session');
    await expect(stop).toBeVisible();
    await stop.click();
    await expect(stop).toBeHidden();
    console.info(
      'WINDOWS CONTROL: native decline, global shortcut from external window, absent tools on next request, regrant and visible Stop button verified',
    );
  } catch (error) {
    console.info(
      'Native dialogs during test',
      await desktop.evaluate(() => globalThis.panabotTestConsent),
    );
    console.info(
      'Host workspace on control failure',
      await page
        .locator('body')
        .ariaSnapshot({ timeout: 2500 })
        .catch(() => ''),
    );
    throw error;
  } finally {
    external.kill();
    target = undefined;
  }
}
