import { expect, test as base, type Page } from '@playwright/test';
import { serializePage } from '../../src/ink/svg';
import type { Bestaetigung, Stroke } from '../../src/ink/types';
import { openSeeded } from './helpers/app';
import { pen, type PathPoint } from './helpers/pointer';

/** Jeder Test achtet auf Fehler, die im Browser unbehandelt bleiben (zum Beispiel eine Ausnahme beim Zeichnen). */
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

// Die Anfragen an GitHub laufen über page.route. Ein Service Worker würde sie am Test vorbei beantworten.
// Die Seite ist hoch genug, dass die ganze Papierseite auf den Bildschirm passt.
test.use({ serviceWorkers: 'block', viewport: { width: 1200, height: 1700 } });

// Die gemeinsamen Helfer für die Tests des Lassos (Auswahl, Rahmen, Menü, Einfügen).
const DAY = '#/tag/2026-10-29';
const TAG = '07 Anhänge/Notizbuch/2026/2026-10-29 Tag.svg';
const NEXT_DAY = '#/tag/2026-10-30';
const NEXT_TAG = '07 Anhänge/Notizbuch/2026/2026-10-30 Tag.svg';
const SCHLINGE: PathPoint[] = [[80, 705], [190, 705], [190, 805], [80, 805], [80, 705]]; // um a und b, nicht um c

/** Ein Kugelschreiberstrich, schwarz, 0,2 mm, von (x, y) nach (x + 60, y + 20). */
function strich(id: string, x: number, y: number, o: Partial<Stroke> = {}): Stroke {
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
    ...o,
  };
}
const A = strich('a', 100, 720), B = strich('b', 100, 770), C = strich('c', 400, 720); // alle im Feld Notizen

function seite(strokes: Stroke[], bestaetigt?: Bestaetigung[]): string {
  return serializePage({ kind: 'tag', key: '2026-10-29', meta: {}, strokes, bestaetigt }, [], '');
}
const currentStrokes = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes);
const strokeIds = async (page: Page) => (await currentStrokes(page)).map((s) => s.id);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const lasso = (page: Page) => button(page, 'Lasso').click();

// Noch ohne Verwendung: Aufgabe 4 bis 7 bauen darauf auf.
void [TAG, NEXT_DAY, NEXT_TAG, SCHLINGE, A, B, C, seite, strokeIds];

test('the lasso sits right of the eraser, shows no colours or widths and writes nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  const tools = page.getByRole('group', { name: 'Werkzeug' }).getByRole('button');
  expect(await tools.evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')))).toEqual(['Kugelschreiber', 'Fineliner', 'Füllfeder', 'Radierer', 'Lasso']);
  await lasso(page);
  await expect(button(page, 'Lasso')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Farbe' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Breite' })).toHaveCount(0);
  await pen(page).stroke([[100, 900], [200, 950]]);
  await page.waitForTimeout(200);
  expect(await currentStrokes(page)).toEqual([]);
});

test('the toolbar stays on one line with every tool, also without Frag Claude', async ({ page }) => {
  await openSeeded(page, DAY);
  for (const width of [744, 768, 799, 800, 810, 820, 834, 899, 900, 1023, 1024, 1180]) {
    await page.setViewportSize({ width, height: 1133 });
    for (const tool of ['Radierer', 'Kugelschreiber', 'Lasso']) {
      await page.locator('.werkzeuge').getByRole('button', { name: tool, exact: true }).click();
      expect((await page.locator('.leiste').boundingBox())!.height, `${width} Punkte, ${tool}`).toBe(61);
    }
  }
  await page.setViewportSize({ width: 744, height: 1133 });
  await page.locator('.werkzeuge').getByRole('button', { name: 'Radierer', exact: true }).click();
  await expect(button(page, 'Ganzer Strich')).toHaveText('Strich', { useInnerText: true });
  await expect(button(page, 'Nur Stück')).toHaveText('Stück', { useInnerText: true });
  await page.setViewportSize({ width: 834, height: 1133 });
  await expect(button(page, 'Ganzer Strich')).toHaveText('Ganzer Strich', { useInnerText: true });
});

test('with the lasso the quick switch shows it and a pen tap goes back to the last pen', async ({ page }) => {
  await openSeeded(page, DAY);
  await button(page, 'Füllfeder').click();
  await lasso(page);
  await pen(page).tapOn('[data-testid="quick-switch"]');
  await expect(button(page, 'Füllfeder')).toHaveAttribute('aria-pressed', 'true');
});
