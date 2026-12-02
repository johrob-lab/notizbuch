import { expect, test as base, type Page } from '@playwright/test';
import { openSeeded, sendToBackground } from './helpers/app';

// Die Handy-Ansicht (Gerät „iPhone“): Briefing, Termine und Suche in einer schmalen Spalte mit Reitern unten. GitHub antwortet aus
// dem erfundenen Mini-Vault (tests/fixtures/vault/) und den Dateien hier. Heute ist in allen Tests der 29.10.2026, 12:00 Uhr (Wiener
// Zeit). Alle Namen und Texte sind erfunden.

const test = base.extend<{ browserErrors: void; fixedToday: void }>({
  browserErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await use();
      expect(errors, 'unbehandelte Fehler im Browser').toEqual([]);
    },
    { auto: true },
  ],
  fixedToday: [
    async ({ page }, use) => {
      await page.clock.setFixedTime(new Date('2026-10-29T12:00:00+01:00'));
      await use();
    },
    { auto: true },
  ],
});

// Die Anfragen an GitHub laufen über page.route. Ein Service Worker würde sie am Test vorbei beantworten.
test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, hasTouch: true, contextOptions: { screen: { width: 390, height: 844 } } });

const NOTE = '05 Daily Notes/2026-10-29.md';
const TERMINE = '04 Ressourcen/Kalender/Termine.md';
const TERMINE_TEXT = ['# Termine', '- 2026-10-29 14:00 bis 15:00 | Runde Werkstatt | Raum 2 | Outlook', '- 2026-10-30 ganztägig | Schulung Beispiel |  | Outlook', ''].join('\n');
const POINT = 'Liste Planobjekte ergänzen';

const noteWith = (...lines: string[]): string =>
  ['---', 'date: 2026-10-29', '---', '# 2026-10-29', '', '## Morgenbriefing (automatisch)', '', '### Offene Punkte', ...lines, ''].join('\n');
const FILES = { [TERMINE]: TERMINE_TEXT, [NOTE]: noteWith(`- [ ] ${POINT} (fällig 30.10.) %%todo:AAMkTEST1%%`, '- [ ] Urlaube im Plan nachziehen %%todo:AAMkTEST2%%') };

const start = (page: Page, files: Record<string, string> = FILES) => openSeeded(page, '#/', { device: 'iPhone', files });
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Ansicht' }).getByRole('button', { name, exact: true });
const head = (page: Page, text: string) => expect(page.getByRole('button', { name: 'Zu heute' })).toHaveText(text);

test('startet im Briefing mit dem Kopf von heute und ohne die Leiste des iPads', async ({ page }) => {
  await start(page);
  await expect(tab(page, 'Briefing')).toHaveAttribute('aria-current', 'page');
  await head(page, 'Heute, Do 29.10.');
  await expect(page.getByRole('checkbox', { name: new RegExp(POINT) })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Briefing durchgehen' })).toHaveCount(0);
  // Das Feld zum Ergänzen hat fast die ganze Breite, damit man darin tippen kann.
  expect((await page.getByLabel('Ergänzung').boundingBox())!.width).toBeGreaterThanOrEqual(300);
  await expect(page.getByRole('button', { name: 'Monat', exact: true })).toHaveCount(0);
});

test('ein abgehakter Punkt geht als Änderung vom iPhone hinaus', async ({ page }) => {
  const repo = await start(page);
  await page.getByRole('checkbox', { name: new RegExp(POINT) }).check();
  await sendToBackground(page); // die Engine lädt dann gleich hoch, ohne die Wartezeit für Text
  await expect.poll(() => repo.puts.filter((p) => p.path === NOTE).length).toBe(1);
  const put = repo.puts.find((p) => p.path === NOTE)!;
  expect(put.message.endsWith('(iPhone)')).toBe(true);
  expect(put.text).toContain(`- [x] ${POINT}`);
});

test('Tag zurück zeigt gestern, Zu heute führt zurück', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Tag zurück' }).click();
  await head(page, 'Gestern, Mi 28.10.');
  await page.getByRole('button', { name: 'Zu heute' }).click();
  await head(page, 'Heute, Do 29.10.');
});

test('der Reiter Termine zeigt heute mit dem Termin', async ({ page }) => {
  await start(page);
  await tab(page, 'Termine').click();
  await expect(tab(page, 'Termine')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Heute', exact: true })).toBeVisible();
  await expect(page.getByText('14:00 bis 15:00')).toBeVisible();
  await expect(page.getByText('Runde Werkstatt')).toBeVisible();
});

test('die Suche findet ein Wort, öffnet die Notiz und führt zurück zur Liste', async ({ page }) => {
  await start(page);
  await tab(page, 'Suche').click();
  // Erst wenn die Kopie geladen ist, hat die Suche etwas zu durchsuchen.
  await expect(page.getByText('Stand: heute 12:00')).toBeVisible();
  await page.getByLabel('Suchen in deinen Notizen').fill('Beispielprojekt');
  await page.getByRole('button', { name: 'Suchen', exact: true }).click();
  await page.getByRole('button', { name: /Beispielprojekt A/ }).click();
  await expect(page.getByText('Erfundenes Projekt für die Tests der Notizbuch-App.')).toBeVisible();
  await page.getByRole('button', { name: '‹ Zurück zur Liste' }).click();
  await expect(page.getByRole('button', { name: /Beispielprojekt A/ })).toBeVisible();
});

test('das Zahnrad öffnet die Einstellungen des Handys, Zurück führt ins Briefing', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await expect(page.getByRole('heading', { name: 'Einstellungen' })).toHaveCount(1); // die Überschrift der Seite ist ausgeblendet
  await expect(page.getByRole('heading', { name: 'Einstellungen' })).toBeVisible();
  await expect(page.getByText('Glättung')).toHaveCount(0);
  await expect(page.getByText('Kopie der Notizen:')).toBeVisible();
  await page.getByRole('button', { name: '‹ Zurück' }).click();
  await head(page, 'Heute, Do 29.10.');
  await expect(tab(page, 'Briefing')).toHaveAttribute('aria-current', 'page');
});

test('ein langes Wort sprengt die Breite nicht', async ({ page }) => {
  await start(page, { ...FILES, [NOTE]: noteWith(`- [ ] ${'W'.repeat(120)} %%todo:AAMkTEST1%%`) });
  await expect(page.getByRole('checkbox', { name: /WWWWWWWWWW/ })).toBeVisible();
  const maße = await page.evaluate(() => {
    const inhalt = document.querySelector('.handy-inhalt')!;
    return { seite: document.documentElement.scrollWidth, sichtbar: inhalt.clientWidth, inhalt: inhalt.scrollWidth };
  });
  expect(maße.seite).toBeLessThanOrEqual(390);
  expect(maße.inhalt).toBeLessThanOrEqual(maße.sichtbar);
});

test('im Querformat bleibt die Leiste sichtbar und die Reiter lassen sich wechseln', async ({ page }) => {
  await start(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByRole('navigation', { name: 'Ansicht' })).toBeVisible();
  await tab(page, 'Termine').click();
  await expect(page.getByText('14:00 bis 15:00')).toBeVisible();
  await tab(page, 'Suche').click();
  await expect(tab(page, 'Suche')).toHaveAttribute('aria-current', 'page');
  await tab(page, 'Briefing').click();
  await expect(tab(page, 'Briefing')).toHaveAttribute('aria-current', 'page');
});
