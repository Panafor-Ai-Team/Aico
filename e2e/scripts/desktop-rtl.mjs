// Run on Linux with PANACHAT_TEST_BINARY=/path/to/panachat-desktop xvfb-run -a node --test e2e/scripts/desktop-rtl.mjs
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { _electron, expect } from '@playwright/test';

const executablePath = process.env.PANACHAT_TEST_BINARY;

const expectRightWindowControls = async (page) => {
  // Use the title bar's minimize icon to distinguish the window controls from tab close buttons.
  const group = page
    .getByRole('button')
    .filter({ has: page.locator('svg.lucide-minus') })
    .locator('..');
  const minimize = group.locator('.lucide-minus');
  const maximize = group.locator('.lucide-maximize-2, .lucide-minimize-2');
  const close = group.locator('.lucide-x');
  await expect(maximize).toBeVisible();
  const [first, middle, last] = await Promise.all(
    [minimize, maximize, close].map((icon) => icon.boundingBox()),
  );
  assert.ok(first && middle && last);
  const width = await page.evaluate(() => window.innerWidth);
  const rightGap = width - last.x - last.width;
  assert.ok(rightGap >= 0 && rightGap < 32, 'Close should sit next to the right edge');
  assert.ok(first.x < middle.x && middle.x < last.x, 'Window controls should run left to right');
};

test(
  'packaged desktop layout',
  { skip: process.platform !== 'linux' || !executablePath },
  async (t) => {
    const profile = await mkdtemp(path.join(tmpdir(), 'panachat-layout-'));
    const tmp = path.join(profile, 'tmp');
    await mkdir(tmp);
    let app;
    t.after(async () => {
      try {
        await app?.close();
      } finally {
        await rm(profile, { force: true, recursive: true });
      }
    });
    app = await _electron.launch({
      args: ['--ozone-platform=x11', '--disable-gpu'],
      env: {
        ...process.env,
        TMPDIR: tmp,
        XDG_CACHE_HOME: path.join(profile, 'cache'),
        XDG_CONFIG_HOME: path.join(profile, 'config'),
        XDG_DATA_HOME: path.join(profile, 'data'),
      },
      executablePath,
    });
    const renderer = () => app.windows().find((win) => win.url().startsWith('app://renderer/'));
    await expect.poll(() => Boolean(renderer()), { timeout: 30_000 }).toBe(true);
    const page = renderer();
    // The fixtures exercise the bundled UI. Keep the test independent of any cloud
    // account or network response, including the desktop protocol's backend routes.
    await app.context().route(
      (url) =>
        ['http:', 'https:'].includes(url.protocol) ||
        /^\/(?:trpc|webapi|api\/auth|market)(?:\/|$)/.test(url.pathname),
      (route) => route.abort(),
    );

    for (const [language, direction] of [
      ['fa-IR', 'rtl'],
      ['en-US', 'ltr'],
    ]) {
      await t.test(`tab labels in ${language}`, async () => {
        await page.evaluate(() => {
          const tabs = ['/', '/tasks', '/resource'].map((url, index) => ({
            id: `example-${index}`,
            lastVisited: Date.now(),
            url,
          }));
          localStorage.setItem(
            'lobechat:desktop:tab-pages:v3:personal',
            JSON.stringify({ activeTabId: tabs[0].id, tabs }),
          );
        });
        await page.goto(`app://renderer/?lng=${language}`);
        const titles = page.locator('[data-tab-title]');
        await expect(titles).toHaveCount(3);
        await expect(page.locator('html')).toHaveAttribute('dir', direction);
        // Wait for width and offset springs to settle in the layout used by the actual window.
        await expect
          .poll(() =>
            titles.evaluateAll((elements, rtl) => {
              const tabs = elements.map((el) => el.parentElement.getBoundingClientRect());
              const strip = elements[0].parentElement.parentElement.getBoundingClientRect();
              return tabs.every((tab, index) => {
                if (tab.width < 80 || tab.left < strip.left - 1 || tab.right > strip.right + 1)
                  return false;
                if (index === 0) return true;
                const previous = tabs[index - 1];
                return rtl ? tab.right <= previous.left + 1 : tab.left >= previous.right - 1;
              });
            }, direction === 'rtl'),
          )
          .toBe(true);

        const title = titles.first();
        await expect(title).toHaveText(direction === 'rtl' ? 'خانه' : 'Home');
        const visible = await title.screenshot();
        const unmasked = await title.screenshot({
          style: '[data-tab-title] { mask-image: none !important; }',
        });
        assert.ok(visible.equals(unmasked), 'A short tab title should be fully legible');

        const [first, second, third] = await titles.allTextContents();
        const center = async (index) => {
          const rect = await titles.nth(index).locator('..').boundingBox();
          assert.ok(rect);
          return [rect.x + rect.width / 2, rect.y + rect.height / 2];
        };
        const from = await center(1);
        const to = await center(2);
        await page.mouse.move(...from);
        await page.mouse.down();
        await page.mouse.move(...to, { steps: 14 });
        await page.mouse.up();
        await expect(titles).toHaveText([first, third, second]);
      });
    }

    for (const [language, direction] of [
      ['fa-IR', 'rtl'],
      ['en-US', 'ltr'],
    ]) {
      for (const [surface, path] of [
        ['main window', '/'],
        ['onboarding', '/desktop-onboarding?screen=data-mode'],
        ['chat popup', '/popup/agent/inbox'],
      ]) {
        await t.test(`window controls in the ${surface} in ${language}`, async () => {
          const url = new URL(path, 'app://renderer');
          url.searchParams.set('lng', language);
          await page.goto(url.toString());
          await expect(page.locator('html')).toHaveAttribute('dir', direction);
          await expectRightWindowControls(page);
        });
      }
    }

    await t.test('the selected privacy mark clears the Persian title', async () => {
      await page.goto('app://renderer/desktop-onboarding?screen=data-mode&lng=fa-IR');
      const title = page.getByText('حالت حریم خصوصی', { exact: true });
      await title.click();
      const mark = await page.getByRole('checkbox').boundingBox();
      const textLeft = await title.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect().left;
      });
      assert.ok(
        mark && mark.x + mark.width <= textLeft,
        'The mark should be to the left of the RTL heading',
      );
    });
  },
);
