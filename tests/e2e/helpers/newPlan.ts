import { expect, type Page } from '@playwright/test';

/**
 * Klickar "Ny plan" och fyller i kommundialogen. Ingen kommun är förvald, så testerna
 * väljer uttryckligen kommun och koordinatsystem.
 */
export async function createNewPlan(
  page: Page,
  opts: { kommunkod?: string; crs?: string; goToRita?: boolean } = {},
): Promise<void> {
  const startNewBtn = page.locator('[data-testid="start-new-plan-btn"]');
  if (await startNewBtn.isVisible().catch(() => false)) {
    await startNewBtn.click();
  } else {
    await page.locator('[data-testid="new-plan-btn"]').first().click();
  }
  const dialog = page.locator('[data-testid="kommun-dialog"]');
  await expect(dialog).toBeVisible();
  await expect(page.locator('[data-testid="kommun-confirm-btn"]')).toBeDisabled();
  await page.locator('[data-testid="kommun-select"]').selectOption(opts.kommunkod ?? '0180');
  await page.locator('[data-testid="new-plan-crs-select"]').selectOption(opts.crs ?? 'EPSG:3011');
  await page.locator('[data-testid="kommun-confirm-btn"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-testid="map-canvas"]')).toBeVisible();
  await expect(page.locator('[data-testid="open-grundkarta-btn"]')).toBeVisible();
  await page.locator('nav[aria-label="Arbetssteg"] button[data-step="2"]').click();
  await expect(page.locator('[data-testid="legend-catalog-browser"]')).toBeVisible();
  if (opts.goToRita !== false) {
    await page.locator('[data-testid="legend-go-to-draw-btn"]').click();
  }
}
