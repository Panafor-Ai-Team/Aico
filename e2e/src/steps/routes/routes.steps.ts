import { Given, Then } from '@cucumber/cucumber';
import { expect } from '@playwright/test';

import type { CustomWorld } from '../../support/world';

// ============================================
// Given Steps (Preconditions)
// ============================================

Given('the application is running', async function (this: CustomWorld) {
  // This is a placeholder step to indicate that the app should be running
  // The actual server startup is handled outside the test (in CI or locally)
  // We just verify we can reach the base URL
  const response = await this.page.goto('/');
  expect(response).toBeTruthy();
  // Store the response for later assertions
  this.testContext.lastResponse = response;
});

// ============================================
// Then Steps (Assertions)
// ============================================

Then(
  'the response status should be less than {int}',
  async function (this: CustomWorld, maxStatus: number) {
    const status = this.testContext.lastResponse?.status() ?? 0;
    expect(status, `Expected status < ${maxStatus}, but got ${status}`).toBeLessThan(maxStatus);
  },
);

Then(
  'the page title should not contain {string} or {string}',
  async function (this: CustomWorld, text1: string, text2: string) {
    const title = await this.page.title();
    const regex = new RegExp(`${text1}|${text2}`, 'i');
    expect(title, `Page title "${title}" should not contain "${text1}" or "${text2}"`).not.toMatch(
      regex,
    );
  },
);

Then(
  'the Mermaid theme preview should fit inside its settings panel',
  async function (this: CustomWorld) {
    const preview = this.page.locator('[data-code-type="mermaid"]');
    const panel = this.page.locator('.ant-collapse-panel').filter({ has: preview });

    await expect(preview.locator('svg').filter({ hasText: 'Alice' })).toBeVisible();
    const [previewBounds, panelBounds] = await Promise.all([
      preview.boundingBox(),
      panel.boundingBox(),
    ]);

    if (!previewBounds || !panelBounds) throw new Error('The Mermaid preview panel is not visible');

    expect(previewBounds.x).toBeGreaterThanOrEqual(panelBounds.x);
    expect(previewBounds.y).toBeGreaterThanOrEqual(panelBounds.y);
    expect(previewBounds.x + previewBounds.width).toBeLessThanOrEqual(
      panelBounds.x + panelBounds.width,
    );
    expect(previewBounds.y + previewBounds.height).toBeLessThanOrEqual(
      panelBounds.y + panelBounds.height,
    );
  },
);
