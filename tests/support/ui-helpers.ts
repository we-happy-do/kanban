import type { Locator, Page } from '@playwright/test';

export async function pickOption(
  scope: Locator | Page,
  label: string | RegExp,
  optionText: string | RegExp,
  exact?: boolean,
): Promise<void> {
  const page = 'page' in scope ? scope.page() : scope;
  const trigger = scope.getByRole('combobox', {
    name: label,
    ...(typeof label === 'string' ? { exact: true } : {}),
  });
  await trigger.click();
  await page
    .getByRole('option', {
      name: optionText,
      ...(exact !== undefined ? { exact } : {}),
    })
    .click();
}
