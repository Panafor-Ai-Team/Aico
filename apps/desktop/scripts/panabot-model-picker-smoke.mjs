import { expect } from '@playwright/test';

export const featuredName = 'Anthropic · Claude Extended Context Preview 2026-12-01';
export const additionalName = 'GPTFixtureExtendedContextPreview20261201';

export const modelPickerSurface = (guest, page = 'main') =>
  guest.locator(`[data-panabot-model-menu="${page}"]`);

export async function expectReadableModel(control, name) {
  const label = control.locator('bdi:visible').filter({ hasText: name });
  await expect(label).toHaveText(name);
  await label.scrollIntoViewIfNeeded();
  await expect(label).toBeInViewport({ ratio: 0.98 });
  await label.hover();
  await expect(label.locator('xpath=ancestor::*[@title][1]')).toHaveAttribute('title', name);
  await expect(label).toHaveCSS('white-space', 'nowrap');
}

export async function verifyAgentModelMenu(guest, form) {
  const model = form.getByRole('button', { name: /^Model, GLM Flash, Default$/i });
  await expect(model).toBeVisible();
  await expect(form).toHaveCSS('width', '600px');
  await expect(model).toHaveCSS('height', '40px');
  await model.click();
  const menu = modelPickerSurface(guest);
  const additional = modelPickerSurface(guest, 'more');
  await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate((el) => el.offsetWidth)).toBeGreaterThanOrEqual(530);
  await expect(menu.getByRole('menuitemradio', { name: /^GLM Flash/i })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(
    menu.getByRole('menuitemradio', { name: /Legacy router|Private Model/ }),
  ).toHaveCount(0);
  await menu.getByRole('menuitem', { name: /Reasoning effort/ }).click();
  await modelPickerSurface(guest, 'effort')
    .getByRole('menuitemradio', { name: /^Medium/ })
    .click();
  const selectedModel = form.locator('.panabot-model-trigger');
  await expect(selectedModel).toHaveAccessibleName(/^Model, GLM Flash, Medium$/i);
  const review = form.getByRole('region', { name: 'Selected model', exact: true });
  await expect(review.getByText('Effort set to Medium', { exact: true })).toBeVisible();

  await selectedModel.click();
  await menu.getByRole('menuitem', { name: 'More models' }).press('ArrowRight');
  const additionalModel = additional.getByRole('menuitemradio', { name: 'Gemini Fixture' });
  await expect(additionalModel).toBeVisible();
  await expectReadableModel(additional, additionalName);
  await additionalModel.press('ArrowLeft');
  await expect(additional).toBeHidden();
  await expectReadableModel(menu, featuredName);
  return { menu, review, selectedModel };
}
