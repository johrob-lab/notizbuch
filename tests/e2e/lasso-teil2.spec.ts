import { expect, test as base, type Page } from '@playwright/test';
import { serializePage } from '../../src/ink/svg';
import type { Stroke } from '../../src/ink/types';
import { ablageEinrichten, ablageGelesen } from './helpers/ablage';
import { openSeeded } from './helpers/app';
import { pen, type PathPoint } from './helpers/pointer';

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

test.use({ serviceWorkers: 'block', viewport: { width: 1200, height: 1700 } });

// Lasso Teil 2: zweite Reihe im Menü der Auswahl, Als Bild kopieren.
const DAY = '#/tag/2026-10-29';
const TAG = '07 Anhänge/Notizbuch/2026/2026-10-29 Tag.svg';
const SCHLINGE: PathPoint[] = [[80, 705], [190, 705], [190, 805], [80, 805], [80, 705]]; // um a und b, nicht um c
const SCHLINGE_RAND: PathPoint[] = [[640, 705], [738, 705], [738, 805], [640, 805], [640, 705]]; // um d am rechten Rand

function strich(id: string, x: number, y: number): Stroke {
  return {
    id,
    tool: 'kugel',
    color: 'schwarz',
    widthMm: 0.2,
    t: 1000,
    w: 1.2,
    pts: [
      { x, y, w: 1.2 },
      { x: x + 60, y: y + 20, w: 1.2 },
    ],
  };
}
const A = strich('a', 100, 720), B = strich('b', 100, 770), C = strich('c', 400, 720), D = strich('d', 660, 720);
const seite = (strokes: Stroke[]) => serializePage({ kind: 'tag', key: '2026-10-29', meta: {}, strokes }, [], '');

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const menue = (page: Page) => page.getByRole('toolbar', { name: 'Auswahl' });
const strokes = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes);
const auswahl = (page: Page) => page.evaluate(() => window.__notizbuch.auswahl());
/** Tippt mit dem Stift auf einen Knopf des Menüs der Auswahl, wie am iPad. */
const stiftAuf = async (page: Page, name: string) => {
  await expect(menue(page)).toBeVisible();
  await pen(page).tapOn(`[role="toolbar"][aria-label="Auswahl"] [aria-label="${name}"]`);
};

test('copy as image puts a png of the selection on the clipboard', async ({ page }) => {
  await ablageEinrichten(page);
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await button(page, 'Lasso').click();
  await pen(page).stroke(SCHLINGE);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a', 'b']);
  const vorher = await strokes(page);
  await stiftAuf(page, 'Als Bild kopieren');
  await expect(page.getByRole('status').filter({ hasText: 'Bild kopiert' })).toBeVisible();
  const eintraege = await ablageGelesen(page);
  expect(eintraege).toHaveLength(1);
  const e = eintraege[0];
  expect(e.art).toBe('bild');
  if (e.art === 'bild') {
    expect(e.typen).toEqual(['image/png']);
    expect(e.pngBytes).toBeGreaterThan(0);
  }
  expect((await auswahl(page))?.ids).toEqual(['a', 'b']);
  expect(await strokes(page)).toEqual(vorher);
});

test('the menu fits on an iPad mini', async ({ page }) => {
  await page.setViewportSize({ width: 744, height: 1133 });
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C, D]) } });
  await button(page, 'Lasso').click();
  for (const schlinge of [SCHLINGE, SCHLINGE_RAND]) {
    await pen(page).stroke(schlinge);
    await expect(menue(page)).toBeVisible();
    const knoepfe = await menue(page).getByRole('button').all();
    expect(knoepfe.length).toBe(8);
    for (const k of knoepfe) {
      const b = (await k.boundingBox())!;
      expect(b.width, (await k.getAttribute('aria-label')) ?? '').toBeGreaterThanOrEqual(44);
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(744);
      expect(b.y + b.height).toBeLessThanOrEqual(1133);
    }
  }
});
