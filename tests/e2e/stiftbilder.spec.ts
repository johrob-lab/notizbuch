import { expect, test as base, type Page } from '@playwright/test';
import { openSeeded } from './helpers/app';
import { touch } from './helpers/pointer';

// Die Stiftbilder der Leiste, des Rads, der Lasche und des Schnellwechsels, und die Maße der sechs Werkzeugknöpfe.

/** Jeder Test achtet auf Fehler, die im Browser unbehandelt bleiben. */
const test = base.extend<{ browserErrors: void }>({
  browserErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await use();
      expect(errors, 'unbehandelte Fehler im Browser').toEqual([]);
    },
    { auto: true },
  ],
});

test.use({ serviceWorkers: 'block' });

const DAY = '#/tag/2026-10-29';
const KI_KEY = 'sk-ant-test-0000';

const tool = (page: Page, label: string) => page.locator(`.werkzeuge button[aria-label="${label}"]`);

test('the tool buttons are 38 wide and 52 tall and reach the bottom of the bar', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const bar = (await page.locator('.leiste').boundingBox())!;
  const boxes = await page.locator('.werkzeuge [role="group"][aria-label="Werkzeug"] button').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { y: r.y, width: r.width, height: r.height };
    }),
  );
  expect(boxes).toHaveLength(6);
  for (const b of boxes) {
    expect(b.width).toBe(38);
    expect(b.height).toBe(52);
    expect(Math.abs(b.y + b.height - (bar.y + bar.height - 1))).toBeLessThanOrEqual(0.5);
  }
});

test('the chosen tool stands higher and has no green box', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const transform = (label: string) => tool(page, label).locator('svg.stiftbild > g').getAttribute('transform');
  expect(await transform('Kugelschreiber')).toBeNull();
  expect(await transform('Fineliner')).toBe('translate(0 10)');
  expect(await tool(page, 'Kugelschreiber').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  // Das Bild hat keine Umrisse aus `currentColor`, nur seine eigenen Farben.
  expect(await tool(page, 'Kugelschreiber').locator('svg.stiftbild').evaluate((el) => getComputedStyle(el).stroke)).toBe('none');
  await tool(page, 'Fineliner').click();
  expect(await transform('Fineliner')).toBeNull();
  expect(await transform('Kugelschreiber')).toBe('translate(0 10)');
});

test.describe('on the iPad 11 inch in portrait', () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test('the bar stays on one line at 820 points, with Frag Claude and Prüfen', async ({ page }) => {
    await openSeeded(page, DAY, { offline: true, settings: { kiKey: KI_KEY, pruefen: true } });
    await expect(page.locator('.frag-claude')).toBeVisible();
    await expect(page.locator('.pruefen')).toBeVisible();
    const height = () => page.locator('.leiste').evaluate((el) => el.getBoundingClientRect().height);
    for (const label of ['Kugelschreiber', 'Füllfeder', 'Textmarker', 'Radierer', 'Lasso']) {
      await tool(page, label).click();
      expect(await height(), label).toBe(61);
    }
  });
});

test('ring, tab and quick switch show the same pictures, small', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true, settings: { vollbild: { an: true, werkzeuge: 'kreis' } } });
  await touch(page).tapOn('[data-testid="quick-switch"]');
  await expect(page.locator('.ring-knopf[aria-label="Füllfeder"] svg.stiftbild.klein[data-stift="fueller"]')).toHaveCount(1);
  for (const [label, art] of [['Kugelschreiber', 'kugel'], ['Fineliner', 'fineliner'], ['Radierer', 'radierer'], ['Lasso', 'lasso']]) {
    await expect(page.locator(`.ring-knopf[aria-label="${label}"] svg.stiftbild.klein[data-stift="${art}"]`)).toHaveCount(1);
  }
  const svg = page.locator('.ring-knopf[aria-label="Füllfeder"] svg.stiftbild');
  expect(await svg.evaluate((el) => [getComputedStyle(el).stroke, el.getBoundingClientRect().width, el.getBoundingClientRect().height])).toEqual(['none', 17, 32]);
  await touch(page).tapOn('.ring-knopf[aria-label="Füllfeder"]');

  const quick = page.locator('[data-testid="quick-switch"] svg.stiftbild.klein.mit-rand');
  await expect(quick).toHaveAttribute('data-stift', 'fueller');
  expect(await quick.evaluate((el) => getComputedStyle(el).filter)).toContain('drop-shadow');
});

test('the tab shows the same small pictures', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true, settings: { vollbild: { an: true, werkzeuge: 'tab' } } });
  await touch(page).tapOn('button.lasche');
  await expect(page.locator('.lasche-knopf[aria-label="Füllfeder"] svg.stiftbild.klein[data-stift="fueller"]')).toHaveCount(1);
  await expect(page.locator('.lasche-knopf[aria-label="Lasso"] svg.stiftbild.klein[data-stift="lasso"]')).toHaveCount(1);
});
