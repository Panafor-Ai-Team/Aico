import assert from 'node:assert/strict';

import { expect } from '@playwright/test';

const frameSelector = 'iframe[title="PanaBot"]';
const drawerButton = '[aria-controls="panabot-navigation"]:visible';
const sidebar = '#agent-sidebar';

const labels = {
  'en-US': {
    agents: 'Agents',
    contacts: 'Contacts',
    files: 'Files',
    schedule: 'Schedule',
    tasks: 'Tasks',
    workflows: 'Workflows',
  },
  'fa-IR': {
    agents: 'ایجنت‌ها',
    contacts: 'مخاطبان',
    files: 'فایل‌ها',
    schedule: 'تقویم',
    tasks: 'کارها',
    workflows: 'گردش‌کارها',
  },
  'fr-FR': {
    agents: 'Agents',
    contacts: 'Contacts',
    files: 'Fichiers',
    schedule: 'Calendrier',
    tasks: 'Tâches',
    workflows: 'Flux de travail',
  },
};

// Use hit testing as well as ARIA. Off-canvas and inert shell navigation must not capture a click.
function isReachable(nodes) {
  return nodes.some((node) => {
    if (node.closest('[inert], [aria-hidden="true"]')) return false;
    const { x, y, width, height } = node.getBoundingClientRect();
    if (!width || !height) return false;
    return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });
}

export async function checkShellNavigation(page, open, href = '/me/panabot') {
  const links = page.locator(`a[href="${href}"]`);
  await expect
    .poll(() => links.evaluateAll(isReachable), {
      message: 'PanaChat navigation availability for the active tab',
    })
    .toBe(open);
}

export async function checkFocus(page, focused) {
  await expect(page.getByTestId('panabot-focus-toggle')).toHaveAttribute(
    'aria-pressed',
    String(focused),
  );
  await checkShellNavigation(page, false);
  await expect(page.locator('[data-active="true"] > [data-tab-title]:visible')).toBeVisible();
}

export async function setFocus(page, focused) {
  const toggle = page.getByTestId('panabot-focus-toggle');
  if ((await toggle.getAttribute('aria-pressed')) !== String(focused)) await toggle.click();
  await checkFocus(page, focused);
}

export async function withAgentList(guest, inspect) {
  const open = guest.locator(drawerButton);
  if (!(await open.isVisible())) {
    await expect(guest.locator(sidebar)).toBeVisible();
    await inspect(guest.locator(sidebar));
    return;
  }
  await open.click();
  const drawer = guest.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await expect(drawer.locator(sidebar)).toBeVisible();
  await inspect(drawer.locator(sidebar));
  await drawer
    .getByRole('button', { name: /^(Close navigation|Fermer la navigation|بستن فهرست)$/ })
    .click();
  await expect(drawer).toBeHidden();
  await expect(open).toBeFocused();
}

export async function checkFocusLayout(page, guest) {
  await checkFocus(page, false);
  const content = guest.locator('main.panabot-workspace-content');
  const standardWidth = (await content.boundingBox()).width;
  const document = await guest.locator('html').elementHandle();
  await setFocus(page, true);
  await expect
    .poll(async () => (await content.boundingBox()).width)
    .toBeGreaterThan(standardWidth + 100);
  const expandedWidth = (await content.boundingBox()).width;
  const disclosure = guest.locator(drawerButton);
  await expect(disclosure).toBeVisible();
  await expect(guest.locator(sidebar)).toBeHidden();
  await expect(guest.locator('nav.window-rail')).toBeInViewport();
  await withAgentList(guest, async (list) => expect(list).toBeInViewport());
  await setFocus(page, false);
  await expect
    .poll(async () => (await content.boundingBox()).width)
    .toBeLessThan(expandedWidth - 100);
  await expect(guest.locator(sidebar)).toBeInViewport();
  await setFocus(page, true);
  await expect
    .poll(async () => (await content.boundingBox()).width)
    .toBeGreaterThan(expandedWidth - 4);
  assert(
    await document.evaluate((node) => node.isConnected),
    'focus recreated the embedded document',
  );
  await document.dispose();
}

export async function navigateSection(guest, section, locale = 'en-US') {
  const name = labels[locale][section];
  const rail = guest.locator('nav.window-rail');
  const direct = rail.getByRole('button', { name, exact: true });
  if (await direct.isVisible()) {
    await direct.click();
  } else {
    const more = { 'en-US': 'More', 'fa-IR': 'بیشتر', 'fr-FR': 'Plus' }[locale];
    await rail.getByRole('button', { name: more, exact: true }).click();
    await guest.getByRole('menuitem', { name, exact: true }).click();
  }
  if (section === 'agents') {
    await expect(guest.locator('header.conversation-header')).toBeVisible();
    return;
  }
  await expect(guest.locator('[data-panabot-section="' + section + '"]')).toBeVisible();
}

export async function visitAuxiliarySections(page, guest, botName) {
  const skillText = 'List each decision, owner and next meeting date.';
  await guest
    .locator('nav.window-rail')
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  const settings = guest.getByRole('dialog');
  for (const name of [
    'Browser',
    'Computer tools',
    'Groups',
    'Skills',
    'Schedules',
    'Workspace tools',
    'Integrations',
  ]) {
    console.info('PanaBot packaged smoke: opening local panel', name);
    await expect(
      settings,
      'The Settings rail button must open the workspace shortcuts for ' + name,
    ).toBeVisible();
    await settings.getByRole('button', { name, exact: true }).click();
    const back = page.getByRole('button', { name: 'Close panel', exact: true });
    await expect(back).toBeVisible();
    await expect(page.locator(frameSelector)).toBeHidden();
    await checkFocus(page, true);
    if (name === 'Groups' || name === 'Skills') {
      const group = name === 'Groups';
      const recordName = group ? 'Meeting team' : 'Meeting minutes';
      await page
        .getByRole('button', { name: group ? 'Create group' : 'Create skill', exact: true })
        .click();
      await page.getByLabel('Name', { exact: true }).fill(recordName);
      if (!group) await page.getByLabel('Skill instructions', { exact: true }).fill(skillText);
      await page.getByRole('checkbox', { name: botName, exact: true }).check();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      const item = page
        .locator('article')
        .filter({ has: page.getByText(recordName, { exact: true }) });
      await expect(item).toBeVisible();
      await item
        .locator('summary')
        .filter({ hasText: /^1 agent$/ })
        .click();
      await expect(item.getByText(botName, { exact: true })).toBeVisible();
      if (!group) {
        await item.locator('summary').filter({ hasText: skillText }).click();
        await expect(item.locator('p').filter({ hasText: skillText })).toBeVisible();
      }
    }
    if (name === 'Integrations') {
      const accounts = page
        .locator('label')
        .filter({ hasText: 'Application' })
        .getByRole('combobox');
      await expect(accounts).toBeVisible();
      await accounts.click();
      await expect(page.getByRole('option').first()).toBeVisible();
      await accounts.press('Escape');
      const vault = page
        .locator('details')
        .filter({ has: page.locator('summary', { hasText: 'Credential vault' }) });
      await vault.locator('summary').click();
      await expect(vault.getByRole('textbox')).toBeVisible();
      await vault.locator('summary').click();
    }
    await back.click();
    await expect(settings).toBeVisible();
    await expect(settings.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await settings.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(settings).toBeHidden();
}

export async function verifyReadingPosition(page, guest, draft) {
  const scroll = guest.locator('.agent-thread-scroll');
  const checkpoint = scroll.getByText('Local checkpoint 18.', { exact: true });
  const editor = guest.locator('.composer-editor-surface[contenteditable="true"]:visible');
  await editor.fill(draft);
  await expect
    .poll(() => scroll.evaluate((node) => node.scrollHeight - node.clientHeight))
    .toBeGreaterThan(250);
  await checkpoint.evaluate((node) =>
    node.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  const offset = () =>
    checkpoint.evaluate((node) => {
      const viewport = node.closest('.agent-thread-scroll').getBoundingClientRect();
      return node.getBoundingClientRect().top - viewport.top;
    });
  const initialOffset = await offset();
  assert(initialOffset > 30, 'the reader did not reach an interior message');
  const initialTop = await scroll.evaluate((node) => node.scrollTop);
  assert(initialTop > 40, 'the fixture did not scroll');
  for (const focused of [false, true]) {
    await setFocus(page, focused);
    await expect(editor).toHaveText(draft);
    await expect(checkpoint).toBeInViewport();
    await expect
      .poll(async () => Math.abs((await offset()) - initialOffset), {
        message: 'changing focus mode lost the reader’s current paragraph',
      })
      .toBeLessThan(90);
  }
}

export async function checkEmptyComposer(guest, heading, instructions) {
  const stage = guest.locator('[data-empty-chat]');
  const title = stage.getByRole('heading', { name: heading, exact: true });
  const composer = stage.locator('form.agent-thread-composer');
  await expect(title).toBeInViewport();
  await expect(composer).toBeInViewport();
  await expect(stage.getByText(instructions, { exact: true })).toHaveCount(0);
  const titleBox = await title.boundingBox();
  const composerBox = await composer.boundingBox();
  const stageBox = await stage.boundingBox();
  const gap = composerBox.y - titleBox.y - titleBox.height;
  assert(gap >= -2 && gap < 110, 'the empty-state title and composer should appear together');
  const groupMiddle = (titleBox.y + composerBox.y + composerBox.height) / 2;
  assert(
    Math.abs(groupMiddle - stageBox.y - stageBox.height / 2) < stageBox.height * 0.28,
    'the empty state and composer are not centered in the working area',
  );
}

export async function changeLocale(page, guest, locale) {
  await page.evaluate((locale) => window.electronAPI.invoke('system.updateLocale', locale), locale);
  await expect(guest.locator('html')).toHaveAttribute('lang', locale);
  await expect(guest.locator('html')).toHaveAttribute('dir', locale === 'fa-IR' ? 'rtl' : 'ltr');
}

export async function setWindowSize(desktop, next) {
  return desktop.evaluate(({ BrowserWindow }, next) => {
    const win = BrowserWindow.getAllWindows().find((win) =>
      win.webContents.getURL().startsWith('app://renderer/'),
    );
    const [width, height] = win.getContentSize();
    const original = { width, height, zoom: win.webContents.getZoomFactor() };
    win.setContentSize(next.width, next.height);
    win.webContents.setZoomFactor(next.zoom);
    return original;
  }, next);
}

async function verifyDetail(section, row, detail, backLabel, keyboard) {
  await row.click();
  await expect(section).toHaveAttribute('data-detail', /.*/);
  const back = section.locator('[data-panabot-back]');
  await expect(back).toHaveAccessibleName(backLabel);
  await expect(back).toBeInViewport();
  await expect(detail).toBeVisible();
  await expect.poll(() => back.evaluateAll(isReachable)).toBe(true);
  if (keyboard) {
    await back.focus();
    await back.press('Escape');
  } else {
    await back.click();
  }
  await expect(back).toBeHidden();
  await expect(row).toBeInViewport();
  await expect
    .poll(
      () =>
        row.evaluate((node) => {
          const active = document.activeElement;
          return node.contains(active) || !!active?.closest('tr, .file-row')?.contains(node);
        }),
      { message: 'closing the narrow detail should restore focus to its list item' },
    )
    .toBe(true);
}

export async function verifyCompactWorkspace({
  desktop,
  guest,
  page,
  artifactName,
  botName,
  saveScreenshot,
}) {
  // Electron supports a minimum 1000 px window. Desktop zoom provides a real compact CSS viewport.
  const original = await setWindowSize(desktop, { width: 1000, height: 780, zoom: 1.5 });
  try {
    await setFocus(page, true);
    for (const locale of ['en-US', 'fa-IR']) {
      await changeLocale(page, guest, locale);
      const persian = locale === 'fa-IR';
      const back = persian
        ? ['بازگشت به کارها', 'بازگشت به فایل‌ها', 'بازگشت به مخاطبان']
        : ['Back to tasks', 'Back to files', 'Back to contacts'];
      await navigateSection(guest, 'tasks', locale);
      const tasks = guest.locator('[data-panabot-section="tasks"]');
      await expect
        .poll(() => tasks.evaluate((node) => node.getBoundingClientRect().width))
        .toBeLessThan(700);
      await verifyDetail(
        tasks,
        tasks.locator('.tasks-page-row').first(),
        tasks.locator('.tasks-panel'),
        back[0],
        false,
      );

      await navigateSection(guest, 'files', locale);
      const files = guest.locator('[data-panabot-section="files"]');
      await verifyDetail(
        files,
        files.locator('.file-row-main').filter({ hasText: artifactName }),
        files.locator('.file-preview-panel'),
        back[1],
        true,
      );
      await navigateSection(guest, 'contacts', locale);
      const contacts = guest.locator('[data-panabot-section="contacts"]');
      await verifyDetail(
        contacts,
        contacts.getByRole('button', { name: 'Example Contact', exact: true }),
        contacts.locator('.crm-side'),
        back[2],
        false,
      );

      for (const key of ['schedule', 'workflows']) {
        await navigateSection(guest, key, locale);
        await expect(guest.locator('[data-panabot-section="' + key + '"]')).toBeInViewport();
      }
      await navigateSection(guest, 'agents', locale);
      const rail = guest.locator('nav.window-rail');
      const editor = guest.locator('.composer-editor-surface[contenteditable="true"]:visible');
      await expect(rail).toBeInViewport();
      await expect(editor).toBeInViewport();
      await expect.poll(() => editor.evaluateAll(isReachable)).toBe(true);
      const railBox = await rail.boundingBox();
      const editorBox = await editor.boundingBox();
      assert(
        persian
          ? railBox.x >= editorBox.x + editorBox.width - 2
          : railBox.x + railBox.width <= editorBox.x + 2,
        'the page rail overlaps the composer or appears on the incorrect side',
      );
      const overflow = await guest
        .locator('html')
        .evaluate((root) => root.scrollWidth - root.clientWidth);
      assert(overflow <= 2, 'the compact workspace scrolls sideways');
      await withAgentList(guest, async (list) =>
        expect(list.getByText(botName, { exact: true })).toBeVisible(),
      );
      await saveScreenshot(page, persian ? 'panabot-compact-fa.png' : 'panabot-compact-en.png');
    }
  } finally {
    await setWindowSize(desktop, original);
    await changeLocale(page, guest, 'en-US');
  }
}
