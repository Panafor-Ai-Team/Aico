import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { expect } from '@playwright/test';

import {
  prepareDesktopFilesFixture,
  verifyDocumentCreation,
  verifyDownloadsListing,
} from './panabot-desktop-files-smoke.mjs';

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
Add-Type @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class NativeConsent {
 public delegate bool EnumProc(IntPtr h, IntPtr d);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr d);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, EnumProc f, IntPtr d);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s,int len);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int len);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
 static string Name(IntPtr h){var s=new StringBuilder(512);GetWindowText(h,s,s.Capacity);return s.ToString();}
 static string Class(IntPtr h){var s=new StringBuilder(128);GetClassName(h,s,s.Capacity);return s.ToString();}
 public static string[] Inspect(int pid, string answer, out bool clicked) {
  var labels=new List<string>(); IntPtr control=IntPtr.Zero,dialog=IntPtr.Zero;
  EnumWindows(delegate(IntPtr w, IntPtr ignored){
    uint owner;GetWindowThreadProcessId(w,out owner);
    if(owner!=pid || !IsWindowVisible(w))return true;
    var title=Name(w); var cls=Class(w); labels.Add(cls+" ["+title+"]");
    if(title!="Allow full desktop control?" || cls!="#32770")return true;
    EnumChildWindows(w,delegate(IntPtr b,IntPtr unused){
      var label=Name(b);var role=Class(b); labels.Add(role+" ["+label+"]");
      if(label.Replace("&","")==answer && role=="Button" && IsWindowEnabled(b) && IsWindowVisible(b)){control=b;dialog=w;}
      return true;
    },IntPtr.Zero);
    return true;
  },IntPtr.Zero);
  clicked=control!=IntPtr.Zero && dialog!=IntPtr.Zero;
  if(clicked){
    SetForegroundWindow(dialog);
    clicked=PostMessage(control,0x00F5,IntPtr.Zero,IntPtr.Zero);
  }
  return labels.ToArray();
 }
}
'@
$end=(Get-Date).AddSeconds(18)
do {
 $clicked=$false
 $names=[NativeConsent]::Inspect([int]$env:PANABOT_DESKTOP_PID,$env:PANABOT_CONFIRM_BUTTON,[ref]$clicked)
 if ($clicked) {Write-Output ('Activated native button ' + $env:PANABOT_CONFIRM_BUTTON);exit 0}
 Start-Sleep -Milliseconds 150
} while ((Get-Date) -lt $end)
Write-Output ('Visible windows and controls for installed app: ' + ($names -join ', '))
exit 2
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
  await prepareDesktopFilesFixture(desktop, dir);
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
    await expect
      .poll(() => desktop.evaluate(() => globalThis.panabotTestConsent.at(-1)?.response), {
        timeout: 10000,
      })
      .toBe(answer === 'Cancel' ? 0 : 1);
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
    await guest.getByRole('button', { name: 'Desktop control', exact: true }).click();
    await expect(stop).toHaveCount(0);
    await allow('Cancel');
    await expect(enable).toBeEnabled();
    await expect(stop).toHaveCount(0);
    await allow('Allow this session');
    await expect(stop).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Close panel', exact: true }).click();
    await submitPrompt(guest, exercise);
    await terminalRun(page, scope, exercise);
    await expect.poll(() => textAt('clicked')).toBe('yes');
    await expect.poll(() => textAt('written')).toBe(sample);
    console.info(
      'WINDOWS CONTROL: model discovered a real external HWND, read its UI, clicked its native button and typed into its text box',
    );
    await verifyDownloadsListing({ guest, page, scope, submitPrompt, terminalRun });
    await verifyDocumentCreation({ dir, guest, page, scope, submitPrompt, terminalRun });
    const hotkey = `
Add-Type @'
using System.Runtime.InteropServices;
public static class StopKeys {
 [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, int flags, int extra);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr hwnd);
 [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
}
'@
$target = [IntPtr]([Int64]$env:PANABOT_PAD_HWND)
$deadline = (Get-Date).AddSeconds(4)
do {
  if ([StopKeys]::GetForegroundWindow() -eq $target) { break }
  $shell = New-Object -ComObject WScript.Shell
  [void]$shell.AppActivate('PanaBot QA Pad')
  [void][StopKeys]::SetForegroundWindow($target)
  Start-Sleep -Milliseconds 150
} while ((Get-Date) -lt $deadline)
if ([StopKeys]::GetForegroundWindow() -ne $target) {throw 'The external test window must have focus before global Stop'}
foreach ($k in @(16,27)) { [StopKeys]::keybd_event($k,0,0,0) }
foreach ($k in @(27,16)) { [StopKeys]::keybd_event($k,0,2,0) }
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
      'WINDOWS CONTROL: native decline, global shortcut from confirmed external foreground window, absent tools on next request, regrant and visible Stop button verified',
    );
    await allow('Allow this session');
    await expect(stop).toBeVisible();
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
