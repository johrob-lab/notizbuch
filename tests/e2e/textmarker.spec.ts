import { expect, test as base, type Page } from '@playwright/test';
import { openSeeded, queued, savedSettings } from './helpers/app';
import { pen } from './helpers/pointer';

// Den Textmarker wählen: seine vier Farben und drei Breiten, und dass jeder Stift seine eigene Wahl behält. Gezeichnet wird er
// bis Aufgabe 6 noch deckend, darum prüft dieser Test die Wahl und die gespeicherten Attribute, nicht die Pixel.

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

const DAY = '#/tag/2026-10-29';
const TAG = '07 Anhänge/Notizbuch/2026/2026-10-29 Tag.svg';

const tool = (page: Page, label: string) => page.locator(`.werkzeuge button[aria-label="${label}"]`);
const group = (page: Page, label: string) => page.locator(`.werkzeuge [role="group"][aria-label="${label}"] button`);
const labels = (page: Page, name: string) => group(page, name).evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
const pressed = (page: Page, name: string) => group(page, name).evaluateAll((els) => els.filter((el) => el.getAttribute('aria-pressed') === 'true').map((el) => el.getAttribute('aria-label')));
const strokePaths = (svg: string): string[] => svg.match(/<path data-id=[^>]*>/g) ?? [];
const attr = (path: string, name: string): string | undefined => new RegExp(` ${name}="([^"]*)"`).exec(path)?.[1];
const savedStrokes = async (page: Page) => strokePaths((await queued(page))[TAG] ?? '');
const stroke = (page: Page, y: number) =>
  pen(page).stroke(Array.from({ length: 12 }, (_, i): [number, number] => [200 + i * 20, y + i]));

test('choosing the highlighter shows its colours and widths, and each pen keeps its own', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  await tool(page, 'Blau').click();
  await tool(page, 'Textmarker').click();
  expect(await labels(page, 'Farbe')).toEqual(['Gelb', 'Grün', 'Rosa', 'Orange']);
  expect(await pressed(page, 'Farbe')).toEqual(['Gelb']);
  expect(await labels(page, 'Breite')).toEqual(['Schmal (3 mm)', 'Mittel (4,5 mm)', 'Breit (6 mm)']);
  expect(await pressed(page, 'Breite')).toEqual(['Mittel (4,5 mm)']);

  await tool(page, 'Rosa').click();
  await tool(page, 'Breit (6 mm)').click();
  await stroke(page, 800);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(1);
  let last = (await savedStrokes(page))[0];
  expect([attr(last, 'data-werkzeug'), attr(last, 'data-farbe'), attr(last, 'data-breite')]).toEqual(['textmarker', 'rosa', '6']);

  await tool(page, 'Kugelschreiber').click();
  expect(await pressed(page, 'Farbe')).toEqual(['Blau']);
  await stroke(page, 1000);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);
  last = (await savedStrokes(page))[1];
  expect(attr(last, 'data-werkzeug')).toBe('kugel');
  expect(attr(last, 'data-farbe')).toBe('blau');

  await expect.poll(async () => ((await savedSettings(page))?.ink as { markerColor?: string } | undefined)?.markerColor).toBe('rosa');
  await page.reload();
  await page.waitForFunction(() => 'currentPage' in (window.__notizbuch ?? {}));
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
  expect(await pressed(page, 'Farbe')).toEqual(['Blau']);
  await tool(page, 'Textmarker').click();
  expect(await pressed(page, 'Farbe')).toEqual(['Rosa']);
  expect(await pressed(page, 'Breite')).toEqual(['Breit (6 mm)']);

  // Der Ring am Bild des Textmarkers hat seine Farbe, der am Kugelschreiber die der Tinte.
  await expect(tool(page, 'Textmarker').locator('svg rect[fill="#ff8fc4"]')).not.toHaveCount(0);
  await expect(tool(page, 'Kugelschreiber').locator('svg rect[fill="#1f4fa3"]')).not.toHaveCount(0);
});

test('choosing a marker colour while the eraser is on makes the highlighter the pen', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  await tool(page, 'Textmarker').click();
  await tool(page, 'Radierer').click();
  await tool(page, 'Textmarker').click();
  await tool(page, 'Orange').click();
  await expect(tool(page, 'Textmarker')).toHaveAttribute('aria-pressed', 'true');
  await stroke(page, 900);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(1);
  expect(attr((await savedStrokes(page))[0], 'data-farbe')).toBe('orange');
});
