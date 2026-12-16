import { expect, test as base, type Page } from '@playwright/test';
import { serializePage } from '../../src/ink/svg';
import type { Bestaetigung, Stroke } from '../../src/ink/types';
import { bringToForeground, lastHead, openSeeded, queued } from './helpers/app';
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
const menue = (page: Page) => page.getByRole('toolbar', { name: 'Auswahl' });
const auswahl = (page: Page) => page.evaluate(() => window.__notizbuch.auswahl());
const waitForDay = (page: Page, key: string) => page.waitForFunction((k) => window.__notizbuch?.currentPage?.().key === k, key);

// Noch ohne Verwendung: Aufgabe 6 baut darauf auf.
void NEXT_TAG;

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

test('a loop selects what lies mostly inside and shows the frame and the menu above it', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a', 'b']);
  for (const name of ['Schwarz', 'Blau', 'Rot', 'Grün']) {
    const b = (await menue(page).getByRole('button', { name, exact: true }).boundingBox())!;
    expect([b.width, b.height]).toEqual([44, 44]);
  }
  const loeschen = (await menue(page).getByRole('button', { name: 'Löschen', exact: true }).boundingBox())!;
  expect(loeschen.height).toBe(44);
  expect(loeschen.width).toBeGreaterThanOrEqual(44);
  const box = (await auswahl(page))!.box;
  const oben = await page.evaluate(([x, y]) => window.__notizbuch.toClient(x, y), [box[0], box[1]]);
  const m = (await menue(page).boundingBox())!;
  expect(m.y + m.height).toBeLessThanOrEqual(oben.y - 8 - 8 + 0.5); // Rahmen 8 über der Auswahl, Menü 8 darüber
});

test('Löschen removes the selection in one step and undo brings back the same ids', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await menue(page).getByRole('button', { name: 'Löschen', exact: true }).click();
  expect(await strokeIds(page)).toEqual(['c']);
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);
  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual(['a', 'b', 'c']);
  await expect(button(page, 'Rückgängig')).toBeDisabled();
});

test('a colour gives the selection new ids with the same time, the pencil stays grey, undo and redo swap back and forth', async ({ page }) => {
  const P = strich('p', 100, 780, { tool: 'bleistift', color: 'grau' });
  const bestaetigt = [{ wort: 'Probe', zeile: 'Probe', striche: ['a'] }];
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, P, C], bestaetigt) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await menue(page).getByRole('button', { name: 'Blau', exact: true }).click();
  const [a, p] = await currentStrokes(page);
  expect([a.id === 'a', a.color, a.t, p.id, p.color]).toEqual([false, 'blau', 1000, 'p', 'grau']);
  expect((await auswahl(page))!.ids).toEqual([a.id, 'p']);
  await expect.poll(async () => (await queued(page))[TAG]).toContain(`"striche":["${a.id}"]`);
  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual(['a', 'p', 'c']);
  await expect.poll(async () => (await queued(page))[TAG]).toContain('"striche":["a"]');
  await button(page, 'Wiederholen').click();
  expect((await strokeIds(page))[0]).toBe(a.id);
});

test('a pen tap outside ends the selection, a new loop replaces it, a loop around nothing selects nothing', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a', 'b']);
  await pen(page).tap(600, 1400);
  expect(await auswahl(page)).toBeNull();
  await pen(page).stroke(SCHLINGE);
  expect((await auswahl(page))?.ids).toEqual(['a', 'b']);
  await expect(menue(page)).toBeVisible(); // damit „Menü weg“ unten etwas prüft
  await pen(page).stroke([[500, 1300], [560, 1300], [560, 1360], [500, 1360], [500, 1300]]);
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);
});

test('another tool, undo, redo and the next page end the selection', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  const auswaehlen = async () => {
    await pen(page).stroke(SCHLINGE);
    await expect(menue(page)).toBeVisible();
  };
  const beendet = async () => {
    expect(await auswahl(page)).toBeNull();
    await expect(menue(page)).toHaveCount(0);
  };
  await lasso(page);
  await auswaehlen();
  await button(page, 'Kugelschreiber').click();
  await beendet();

  await lasso(page);
  await auswaehlen();
  await menue(page).getByRole('button', { name: 'Blau', exact: true }).click();
  expect(await auswahl(page)).not.toBeNull(); // die Farbe lässt sie stehen
  await button(page, 'Rückgängig').click();
  await beendet();

  await auswaehlen();
  await button(page, 'Wiederholen').click();
  await beendet();

  await auswaehlen();
  await page.evaluate((h) => {
    window.location.hash = h;
  }, NEXT_DAY);
  await waitForDay(page, '2026-10-30');
  await beendet();
});

test('a change from another device ends the selection, and nothing stale moves afterwards', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await expect.poll(() => lastHead(page)).not.toBeNull();
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  repo.commit(TAG, seite([A, B, C, strich('d', 400, 900)]));
  await bringToForeground(page);
  await expect.poll(() => strokeIds(page)).toContain('d');
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);
  await pen(page).stroke([[130, 750], [130, 950]]); // dort war der Rahmen: jetzt nur eine Schlinge ohne Fläche
  expect(await strokeIds(page)).toEqual(['a', 'b', 'c', 'd']);
});

test('leaving a page with the lasso chosen releases all four canvases', async ({ page }) => {
  await openSeeded(page, DAY);
  await lasso(page);
  type Held = { __held: HTMLCanvasElement[] };
  await page.evaluate(() => {
    (window as unknown as Held).__held = [...document.querySelectorAll('canvas')];
  });
  const state = () =>
    page.evaluate(() => (window as unknown as Held).__held.map((c) => ({ attached: c.isConnected, empty: c.width === 0 && c.height === 0 })));
  expect(await state()).toEqual(Array.from({ length: 4 }, () => ({ attached: true, empty: false })));

  await page.evaluate((h) => {
    window.location.hash = h;
  }, NEXT_DAY);
  await waitForDay(page, '2026-10-30');
  // Safari hält den Speicher einer Zeichenfläche, bis sie auf Größe 0 gesetzt wird: Die Ebene des Lassos geht wie die anderen.
  expect(await state()).toEqual(Array.from({ length: 4 }, () => ({ attached: false, empty: true })));
});
