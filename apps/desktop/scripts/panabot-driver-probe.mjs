import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { WindowsComputerSession } from './computer.mjs';
import { preparePanabotComputer } from './preparePanabotComputer.mjs';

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
$b.Add_MouseDown({[IO.File]::WriteAllText((Join-Path $env:PANABOT_CASE_DIR 'mouse-down'), [string]$_.Button)})
$b.Add_Click({[IO.File]::WriteAllText((Join-Path $env:PANABOT_CASE_DIR 'clicked'),'yes'); $f.Activate(); $e.Focus()})
$e.Add_TextChanged({[IO.File]::WriteAllText((Join-Path $env:PANABOT_CASE_DIR 'written'), $e.Text)})
$f.Add_Shown({ $f.Activate(); [IO.File]::WriteAllText((Join-Path $env:PANABOT_CASE_DIR 'hwnd'), [string]$f.Handle); [IO.File]::WriteAllText((Join-Path $env:PANABOT_CASE_DIR 'shown'), 'yes') })
[Windows.Forms.Application]::Run($f)
`;

const root = process.cwd();
await preparePanabotComputer(root);
process.resourcesPath = path.join(root, 'build');
const external = spawn(ps, [...baseArgs, '-EncodedCommand', encoded(fixture)], {
  env: { ...process.env, PANABOT_CASE_DIR: root },
  stdio: 'ignore',
  windowsHide: false,
});
const session = new WindowsComputerSession({ ownerKey: 'test', organizationId: null }, 'test');
const read = (f) => readFile(path.join(root, f), 'utf8').catch(() => '');
const call = async (name, args) => {
  const r = await session.call(
    'desktop_' + name,
    JSON.stringify(args),
    new AbortController().signal,
  );
  const o = JSON.parse(r.text);
  console.log(
    name,
    'ok',
    o.ok,
    'imageBytes',
    r.image?.length,
    'details',
    JSON.stringify(o).slice(0, 2100),
  );
  assert(o.ok);
  return { data: o.data, image: r.image };
};
try {
  for (let i = 0; i < 100 && !(await read('shown')); i++) await delay(100);
  assert.equal(await read('shown'), 'yes');
  await session.start();
  console.log(
    'Tools',
    session.tools.map((t) => t.function.name),
  );
  console.log('Fixture', external.pid, await read('hwnd'));
  let win;
  for (let attempt = 0; attempt < 5 && !win; attempt++) {
    const wins = await call('list_windows', { pid: external.pid });
    win = wins.data.windows.find((w) => w.title === 'PanaBot QA Pad');
    if (!win) await delay(400);
  }
  if (!win) await call('list_windows', {});
  assert(win);
  const target = { pid: external.pid, window_id: win.window_id };
  const view = await call('get_window_state', {
    ...target,
    tree_format: 'elements',
    include_screenshot: true,
    max_elements: 20,
  });
  const button = view.data.elements.find((e) => e.label === 'Verify click');
  assert(button?.element_token);
  assert(view.image?.startsWith('data:image/'));
  await call('click', { element_token: button.element_token });
  assert.equal(await read('clicked'), 'yes');
  await call('type_text', { ...target, delivery_mode: 'foreground', text: 'PanaBot Windows 104' });
  for (let i = 0; i < 50 && (await read('written')) !== 'PanaBot Windows 104'; i++)
    await delay(100);
  assert.equal(await read('written'), 'PanaBot Windows 104');
  const readback = await call('get_window_state', {
    ...target,
    tree_format: 'elements',
    max_elements: 20,
    include_screenshot: true,
  });
  assert(
    readback.data.elements.some((e) => e.role === 'Edit' && e.value === 'PanaBot Windows 104'),
  );
  assert(readback.image?.startsWith('data:image/png;base64,'));
  const targetButton = readback.data.elements.find((e) => e.label === 'Verify click');
  await call('click', { element_token: targetButton.element_token, delivery_mode: 'foreground' });
  for (let i = 0; i < 40 && !(await read('mouse-down')); i++) await delay(100);
  assert.equal(await read('mouse-down'), 'Left');
  console.log('Independent window received a physical left mouse button event');
  session.stop();
  await assert.rejects(call('list_windows', target));
  console.log('Verified native window, image, mouse, typing and revocation');
} finally {
  external.kill();
  session.stop();
}
