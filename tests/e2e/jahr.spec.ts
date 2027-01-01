import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { EXCEL_KOPF } from '../../src/lib/sperrenExcel';
import { networkBack, openSeeded, queued, sendToBackground, type RepoMock } from './helpers/app';
import { mockClaude } from './helpers/claude';
import { pen, viewOf, wheel } from './helpers/pointer';
import { touchscreen, type Pt } from './helpers/touch';

/**
 * Die Jahresseiten: Jahresplaner (`#/jahr/2027`) und Jahresübersicht je Halbjahr (`#/halbjahr/2027-1`), nur zum Ansehen. Jeder Test
 * achtet auf Fehler, die im Browser unbehandelt bleiben, und darauf, dass die App nie einen Dialog des Browsers öffnet. Heute ist in
 * allen Tests der 30.12.2026 (Wiener Zeit). Alle Daten sind erfunden.
 */
const test = base.extend<{ browserErrors: void; noBrowserDialogs: void; fixedToday: void }>({
  browserErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      const watch = (page: Page) => page.on('pageerror', (error) => errors.push(error.message));
      for (const page of context.pages()) watch(page);
      context.on('page', watch);
      await use();
      expect(errors, 'unbehandelte Fehler im Browser').toEqual([]);
    },
    { auto: true },
  ],
  noBrowserDialogs: [
    async ({ context }, use) => {
      const dialogs: string[] = [];
      const watch = (page: Page) =>
        page.on('dialog', (dialog) => {
          dialogs.push(`${dialog.type()}: ${dialog.message()}`);
          void dialog.dismiss();
        });
      for (const page of context.pages()) watch(page);
      context.on('page', watch);
      await use();
      expect(dialogs, 'Dialoge des Browsers').toEqual([]);
    },
    { auto: true },
  ],
  fixedToday: [
    async ({ context }, use) => {
      await context.clock.setFixedTime(new Date('2026-12-30T12:00:00+01:00'));
      await use();
    },
    { auto: true },
  ],
});

// Die Anfragen an GitHub laufen über page.route. Ein Service Worker würde sie am Test vorbei beantworten. Die Ansicht ist ein iPad hochkant.
test.use({ serviceWorkers: 'block', viewport: { width: 820, height: 1180 } });

const PLANER = '#/jahr/2027';
const HALBJAHR = '#/halbjahr/2027-1';
const TAG = '#/tag/2027-01-12';
const STAND = '2026-11-26 09:40';

/** Ein Excel-Stand wie vom Makro: BOM, Kopf, je Zeile 36 Werte, CRLF. Die Werte stehen unter der Überschrift ihrer Spalte. */
function excelCsv(zeilen: Record<string, string>[]): string {
  const zeile = (werte: Record<string, string>) =>
    EXCEL_KOPF.split(';')
      .map((kopf) => werte[kopf] ?? '')
      .join(';');
  return '\uFEFF' + [EXCEL_KOPF, ...zeilen.map(zeile)].join('\r\n') + '\r\n';
}

const FILES = {
  '04 Ressourcen/Kalender/Termine.md': '# Termine\n- 2027-01-12 09:00 bis 10:00 | Abstimmung Beispiel | Musterort | Outlook\n- 2027-03-01 ganztägig | Homeoffice |  | Outlook\n',
  '04 Ressourcen/Kalender/Geburtstage.md': '# Geburtstage\n- 2027-03-06 | Max Beispiel | Geburtstag | Google\n',
  '07 Anhänge/Notizbuch/2027/Sperren IB 2027 Excel.csv': excelCsv([
    { Fachlinie: 'IB', Datum: '2027-03-01', Abschnitt: 'Muster Abschnitt 1', von: '08:00', bis: '14:00', Stand: STAND },
  ]),
  '07 Anhänge/Notizbuch/2027/Sperren Lehne 2027 Excel.csv': excelCsv([{ Fachlinie: 'Lehne', Datum: '2027-03-02', Abschnitt: 'Beispielstrecke Nord', Stand: STAND }]),
};

const KI_KEY = 'sk-ant-test-0000';

const hash = (page: Page) => page.evaluate(() => window.location.hash);
const go = (page: Page, next: string) => page.evaluate((h) => void (window.location.hash = h), next);
/** Die Links der Seite. Die Monatsreiter heißen zum Teil gleich (`März 2027`), darum immer in dieser Navigation. */
const ziele = (page: Page) => page.getByRole('navigation', { name: 'Ziele dieser Seite', exact: true });
const ziel = (page: Page, name: string) => ziele(page).getByRole('link', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const background = (page: Page) => page.evaluate(() => window.__notizbuch.screenBackground());
const strokeCount = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes.length);
/** Die Dateien der Sperren, nach denen die App GitHub gefragt hat, jede einmal und sortiert. */
function sperrenDateien(repo: RepoMock): string[] {
  const namen = repo.requests.map((request) => decodeURIComponent(request.slice(request.lastIndexOf('/') + 1)));
  return [...new Set(namen.filter((name) => name.startsWith('Sperren ')))].sort();
}

/** Die Mitte eines Links in Bildschirmpunkten, sobald seine Ebene auf der Seite liegt (vorher ist sie unsichtbar). */
async function mitte(link: Locator): Promise<Pt> {
  await expect(link).toBeVisible();
  const box = (await link.boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/** Ein echter Stifttipp über das DevTools-Protokoll: Wie am iPad entstehen daraus Zeigerereignisse des Stifts und ein Klick. */
async function stiftTipp(page: Page, [x, y]: Pt): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  for (const type of ['mousePressed', 'mouseReleased'] as const) {
    await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, pointerType: 'pen' });
  }
  await cdp.detach();
}

test('the year planner opens a day, a week and a month', async ({ page }) => {
  await openSeeded(page, PLANER, { files: FILES });
  await expect(ziel(page, 'Fr 01.01.2027, Neujahr')).toBeVisible();
  await expect(ziel(page, 'KW 53, Mo 28.12.2026 bis So 03.01.2027')).toBeVisible();
  await expect(ziel(page, 'März 2027')).toBeVisible();

  await ziel(page, 'Di 12.01.2027, 1 Termin').click();
  await expect.poll(() => hash(page)).toBe(TAG);
  await page.goBack();
  await ziel(page, 'KW 53, Mo 28.12.2026 bis So 03.01.2027').click();
  await expect.poll(() => hash(page)).toBe('#/woche/2026-W53');
  await page.goBack();
  await ziel(page, 'März 2027').click();
  await expect.poll(() => hash(page)).toBe('#/monat/2027-03');
});

test('the switches open the half years and the planner', async ({ page }) => {
  const repo = await openSeeded(page, PLANER);
  await expect(ziel(page, '12 Monate')).toHaveAttribute('aria-current', 'page');
  await expect(ziel(page, 'Jänner bis Juni')).not.toHaveAttribute('aria-current', 'page');
  // Die vier Dateien der Sperren liest nur die Übersicht. Damit die leere Liste etwas sagt, hat der Planer seine Dateien schon gelesen:
  // Die Zeile zum Stand nennt das Ende der Termine.
  await expect.poll(() => background(page)).toContain('Termine bis');
  expect(sperrenDateien(repo)).toEqual([]);
  await ziel(page, 'Jänner bis Juni').click();
  await expect.poll(() => hash(page)).toBe(HALBJAHR);
  await expect(ziel(page, 'Jänner bis Juni')).toHaveAttribute('aria-current', 'page');
  await expect
    .poll(() => sperrenDateien(repo))
    .toEqual(['Sperren IB 2027 Excel.csv', 'Sperren IB 2027.csv', 'Sperren Lehne 2027 Excel.csv', 'Sperren Lehne 2027.csv']);
  await ziel(page, 'Juli bis Dezember').click();
  await expect.poll(() => hash(page)).toBe('#/halbjahr/2027-2');
  await expect(ziel(page, 'Juli bis Dezember')).toHaveAttribute('aria-current', 'page');
  await ziel(page, '12 Monate').click();
  await expect.poll(() => hash(page)).toBe(PLANER);
});

test('the half year shows Sperren of both lines, birthdays and appointments', async ({ page }) => {
  await openSeeded(page, HALBJAHR, { files: FILES });
  await expect(ziel(page, 'Mo 01.03.2027, Sperre IB: Muster Abschnitt 1 08:00-14:00, 1 Termin')).toBeVisible();
  await expect(ziel(page, 'Sa 06.03.2027, 1 Geburtstag')).toBeVisible();
  await expect.poll(() => background(page)).toContain('Sperren IB: Excel-Stand vom 26.11.2026, 09:40 · Sperren Lehne: Excel-Stand vom');
  // In der Zeile des Tages steht der Termin unter der Sperre. Gekürzt ist der Abschnitt der Sperre, ihre Zeit steht ganz da. Den
  // Hintergrund bekommt die Fläche erst kurz nach den Links: Jeder Text wird abgewartet.
  for (const text of ['Muster Ab… 08:00-14:00', 'Beispielstrecke Nord', '🎂 Max Beispiel']) await expect.poll(() => background(page)).toContain(text);
});

test.describe('with a touch screen', () => {
  test.use({ hasTouch: true });

  test('a finger tap, a pen tap and a mouse click open the day', async ({ page }) => {
    await openSeeded(page, PLANER, { files: FILES });
    const tag = ziel(page, 'Di 12.01.2027, 1 Termin');
    const [x, y] = await mitte(tag);
    await page.touchscreen.tap(x, y);
    await expect.poll(() => hash(page)).toBe(TAG);

    await page.goBack();
    await expect.poll(() => hash(page)).toBe(PLANER);
    await stiftTipp(page, await mitte(tag));
    await expect.poll(() => hash(page)).toBe(TAG);

    await page.setViewportSize({ width: 1400, height: 1000 });
    await openSeeded(page, PLANER, { files: FILES, device: 'Firmen-PC' });
    const [mx, my] = await mitte(tag);
    await page.mouse.click(mx, my);
    await expect.poll(() => hash(page)).toBe(TAG);
  });

  test('a finger drag on a day moves the page and opens nothing, a palm opens nothing', async ({ page }) => {
    await openSeeded(page, PLANER, { files: FILES });
    const screen = await touchscreen(page);
    const tag = ziel(page, 'Di 12.01.2027, 1 Termin');

    // Ein Finger setzt auf dem Tag auf und zieht nach oben: Die Seite geht mit, offen bleibt sie.
    const vorher = await viewOf(page);
    const [x, y] = await mitte(tag);
    await screen.swipe([x, y], [x, y - 200]);
    await expect.poll(async () => (await viewOf(page)).y).toBeLessThan(vorher.y - 150);
    expect(await hash(page)).toBe(PLANER);

    // Zwei Finger, der eine beginnt auf dem Tag: Sie zoomen die Seite.
    const breit = await viewOf(page);
    const [a, b] = await mitte(tag);
    await screen.pinch(
      [
        [a, b],
        [a + 100, b],
      ],
      [
        [a - 50, b],
        [a + 150, b],
      ],
    );
    await expect.poll(async () => (await viewOf(page)).scale).toBeGreaterThan(breit.scale * 1.5);
    expect(await hash(page)).toBe(PLANER);

    // Ein Handballen auf dem Tag öffnet nichts.
    await screen.tap(await mitte(tag), { radius: 80 });
    await page.waitForTimeout(300);
    expect(await hash(page)).toBe(PLANER);
  });
});

test('nothing is ever written', async ({ page }) => {
  await mockClaude(page);
  const repo = await openSeeded(page, '#/tag/2026-12-30', { files: FILES, settings: { kiKey: KI_KEY, pruefen: false } });
  // Auf einer Seite zum Schreiben gibt es mit diesem Schlüssel „Frag Claude“ und „Vollbild“. Das Fenster bleibt beim Blättern offen.
  await expect(button(page, 'Vollbild')).toBeVisible();
  await button(page, 'Frag Claude').click();
  await expect(page.locator('.frag-fenster')).toBeVisible();

  for (const [adresse, schalter] of [
    [PLANER, '12 Monate'],
    [HALBJAHR, 'Jänner bis Juni'],
  ]) {
    await go(page, adresse);
    await expect(ziel(page, schalter)).toHaveAttribute('aria-current', 'page');
    await expect(ziel(page, schalter)).toBeVisible();
    await pen(page).stroke([
      [100, 300],
      [560, 820],
      [1040, 1400],
    ]);
    expect(await strokeCount(page)).toBe(0);
    await expect(page.getByRole('toolbar')).toHaveCount(0);
    await expect(page.locator('.leiste')).toHaveCount(0);
    await expect(button(page, 'Vollbild')).toHaveCount(0);
    await expect(button(page, 'Frag Claude')).toHaveCount(0);
    await expect(page.locator('.frag-fenster')).toBeHidden();
  }
  // Im Hintergrund lädt die Engine sofort hoch, was wartet: Es wartet nichts.
  await sendToBackground(page);
  await page.waitForTimeout(500);
  expect(await queued(page)).toEqual({});
  expect(repo.requests.filter((request) => /^(PUT|DELETE) /.test(request))).toEqual([]);
});

test('offline the stand line says what is missing, with the network the Sperren come', async ({ page }) => {
  const repo = await openSeeded(page, HALBJAHR, { files: FILES, offline: true });
  await expect.poll(() => background(page)).toContain('Sperren IB: Excel-Stand ohne Netz nicht geladen');
  // Auch Termine und Geburtstage liegen nicht auf dem Gerät: Die Zeile sagt es, gezeichnet wird keiner.
  await expect.poll(() => background(page)).toContain('Termine ohne Netz nicht geladen');
  await expect.poll(() => background(page)).toContain('Geburtstage ohne Netz nicht geladen');
  const ohneNetz = await background(page);
  expect(ohneNetz).toContain('Neujahr');
  for (const text of ['Muster Ab… 08:00-14:00', 'Homeoffice', 'Termine bis', '🎂 Max Beispiel']) expect(ohneNetz).not.toContain(text);

  // Die Seite ist vergrößert: Kommen die Daten, bleiben Zoom und Ort.
  const anfang = await viewOf(page);
  await wheel(page, [600, 800], { dy: -280, ctrl: true });
  await expect.poll(async () => (await viewOf(page)).scale).toBeGreaterThan(anfang.scale * 1.5);
  const gezoomt = await viewOf(page);

  // Ohne Neuladen: Die Marke am Fenster bleibt.
  await page.evaluate(() => void ((window as unknown as { ohneNeuladen?: boolean }).ohneNeuladen = true));
  repo.offline = false;
  await networkBack(page);
  await expect.poll(() => background(page)).toContain('Muster Ab… 08:00-14:00');
  await expect.poll(() => background(page)).toContain('Termine bis 01.03.2027');
  await expect.poll(() => background(page)).toContain('🎂 Max Beispiel');
  await expect.poll(() => background(page)).not.toContain('Geburtstage ohne Netz nicht geladen');
  const mitNetz = await background(page);
  expect(mitNetz).toContain('Homeoffice');
  expect(mitNetz).not.toContain('Termine ohne Netz nicht geladen');
  await expect(ziel(page, 'Mo 01.03.2027, Sperre IB: Muster Abschnitt 1 08:00-14:00, 1 Termin')).toBeVisible();
  await expect(ziel(page, 'Sa 06.03.2027, 1 Geburtstag')).toBeVisible();
  expect(await viewOf(page)).toEqual(gezoomt);
  expect(await page.evaluate(() => (window as unknown as { ohneNeuladen?: boolean }).ohneNeuladen)).toBe(true);
});

test('offline the planner says the appointments and birthdays are missing, with the network they come', async ({ page }) => {
  const repo = await openSeeded(page, PLANER, { files: FILES, offline: true });
  await expect.poll(() => background(page)).toContain('Termine ohne Netz nicht geladen · Geburtstage ohne Netz nicht geladen');
  await expect(ziel(page, 'Di 12.01.2027')).toBeVisible();
  await expect(ziel(page, 'Sa 06.03.2027')).toBeVisible();
  await page.evaluate(() => void ((window as unknown as { ohneNeuladen?: boolean }).ohneNeuladen = true));
  repo.offline = false;
  await networkBack(page);
  // Die Links stehen schon mit dem neuen Stand da, wenn die Fläche den neuen Hintergrund noch nicht hat: Er kommt einen Augenblick danach.
  await expect.poll(() => background(page)).toContain('Termine bis 01.03.2027');
  await expect.poll(() => background(page)).not.toContain('Geburtstage ohne Netz nicht geladen');
  expect(await background(page)).not.toContain('Termine ohne Netz nicht geladen');
  await expect(ziel(page, 'Di 12.01.2027, 1 Termin')).toBeVisible();
  await expect(ziel(page, 'Sa 06.03.2027, 1 Geburtstag')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { ohneNeuladen?: boolean }).ohneNeuladen)).toBe(true);
});

test('ganze Seite fits the page again', async ({ page }) => {
  await openSeeded(page, PLANER, { device: 'Firmen-PC' });
  const anfang = await viewOf(page);
  await wheel(page, [600, 800], { dy: -280, ctrl: true });
  await expect.poll(async () => (await viewOf(page)).scale).toBeGreaterThan(anfang.scale * 1.5);
  await button(page, 'Ganze Seite').click();
  await expect.poll(async () => (await viewOf(page)).scale).toBeCloseTo(anfang.scale, 9);
  // Mit der Tastatur kommt „Ganze Seite“ vor den Links der Seite: Ein Tab weiter steht der erste Link im Fokus.
  await button(page, 'Ganze Seite').focus();
  await page.keyboard.press('Tab');
  await expect(ziele(page).getByRole('link').first()).toBeFocused();
});

test('the year pages never go full screen', async ({ page }) => {
  await openSeeded(page, PLANER, { settings: { vollbild: { an: true, werkzeuge: 'kreis' } } });
  await expect(ziel(page, '12 Monate')).toBeVisible();
  // Die Leiste oben steht ganz da, mit „Heute“, und die Monatsreiter auch: Das Vollbild gilt auf dieser Seite nicht.
  await expect(page.locator('#app')).not.toHaveClass(/vollbild/);
  await expect(page.locator('header.topbar').getByRole('link', { name: 'Heute', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Monate', exact: true })).toBeVisible();
  await expect(page.getByTestId('quick-switch')).toHaveCount(0);
});

// ---------- Wege zu den Jahresseiten: Reiter JAHR und „Jahr“ in der Leiste ----------

const reiter = (page: Page) => page.getByRole('navigation', { name: 'Monate', exact: true });
const tab = (page: Page, name: string) => reiter(page).getByRole('link', { name, exact: true });
const leiste = (page: Page) => page.locator('header.topbar');
const leistenLink = (page: Page, name: string) => leiste(page).getByRole('link', { name, exact: true });

test('the JAHR tab opens the year of the tabs', async ({ page }) => {
  await openSeeded(page, '#/tag/2026-12-30');
  const jahr = tab(page, 'Jahr 2026');
  await expect(jahr).toHaveText('JAHR');
  const dezember = (await tab(page, 'Dezember 2026').boundingBox())!;
  expect((await jahr.boundingBox())!.y, 'unter DEZ').toBeGreaterThanOrEqual(dezember.y + dezember.height);
  await expect(jahr).not.toHaveAttribute('aria-current', 'true');

  await jahr.click();
  await expect.poll(() => hash(page)).toBe('#/jahr/2026');
  await expect(jahr).toHaveAttribute('aria-current', 'true');
  // Kein Monat ist hervorgehoben, und die Reiter gehören zum Jahr der Seite.
  await expect(reiter(page).locator('[aria-current]')).toHaveCount(1);
  await expect(tab(page, 'Jänner 2026')).toBeVisible();

  await go(page, '#/halbjahr/2027-2');
  await expect(tab(page, 'Jahr 2027')).toHaveAttribute('aria-current', 'true');
  await expect(reiter(page).locator('[aria-current]')).toHaveCount(1);
  await tab(page, 'Jahr 2027').click();
  await expect.poll(() => hash(page)).toBe(PLANER);
});

test('Jahr in the bar only where it fits', async ({ page }) => {
  await openSeeded(page, '#/monat/2027-03');
  for (const name of ['Monat', 'To-Dos']) await expect(leistenLink(page, name)).toBeVisible();
  await expect(leistenLink(page, 'Jahr')).toBeHidden();

  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(leiste(page).getByRole('button', { name: 'Index', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await expect(leistenLink(page, 'Jahr')).not.toHaveAttribute('aria-current', 'page');
  await leistenLink(page, 'Jahr').click();
  await expect.poll(() => hash(page)).toBe(PLANER);
  await expect(leistenLink(page, 'Jahr')).toHaveAttribute('aria-current', 'page');
  await go(page, HALBJAHR);
  await expect(leistenLink(page, 'Jahr')).toHaveAttribute('aria-current', 'page');
});

test('the arrows step a year or a half year', async ({ page }) => {
  await openSeeded(page, PLANER);
  await leistenLink(page, 'Voriges Jahr').click();
  await expect.poll(() => hash(page)).toBe('#/jahr/2026');
  await go(page, '#/halbjahr/2027-2');
  await leistenLink(page, 'Nächstes Halbjahr').click();
  await expect.poll(() => hash(page)).toBe('#/halbjahr/2028-1');
  await go(page, PLANER);
  await leistenLink(page, 'Monat').click();
  await expect.poll(() => hash(page)).toBe('#/monat/2027-01');
});

test('at 820 points the bar stays one line and the thirteen tabs fit', async ({ page }) => {
  await openSeeded(page, PLANER);
  for (const size of [
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
  ]) {
    await page.setViewportSize(size);
    for (const adresse of [PLANER, HALBJAHR]) {
      await go(page, adresse);
      await expect(ziel(page, '12 Monate')).toBeVisible();
      const wo = `${adresse} bei ${size.width} x ${size.height}`;
      expect((await leiste(page).boundingBox())!.height, `eine Zeile, ${wo}`).toBeLessThan(70);
      const inhalt = (await page.locator('.inhalt').boundingBox())!;
      const tabs = reiter(page).getByRole('link');
      await expect(tabs).toHaveCount(13);
      for (const box of await Promise.all((await tabs.all()).map(async (t) => (await t.boundingBox())!))) {
        expect(box.y, `oben in .inhalt, ${wo}`).toBeGreaterThanOrEqual(inhalt.y);
        expect(box.y + box.height, `unten in .inhalt, ${wo}`).toBeLessThanOrEqual(inhalt.y + inhalt.height);
        expect(box.x + box.width, `rechts in .inhalt, ${wo}`).toBeLessThanOrEqual(inhalt.x + inhalt.width);
        // Am iPad ist Platz: Die Reiter bleiben 44 Punkte hoch.
        expect(box.height, `44 hoch, ${wo}`).toBeGreaterThanOrEqual(44);
      }
    }
  }
});

test('in a low window the thirteen tabs shrink evenly and stay inside', async ({ page }) => {
  // Ein Laptop mit 1366 × 768 Pixeln: Im Browser bleiben für die App etwa 640 Punkte Höhe, weniger als die 620 der Reiter samt Leiste.
  await page.setViewportSize({ width: 1366, height: 640 });
  await openSeeded(page, PLANER, { device: 'Firmen-PC' });
  await expect(ziel(page, '12 Monate')).toBeVisible();
  const inhalt = (await page.locator('.inhalt').boundingBox())!;
  const tabs = reiter(page).getByRole('link');
  await expect(tabs).toHaveCount(13);
  await expect(tabs.first()).toHaveText('JÄN');
  await expect(tabs.last()).toHaveText('JAHR');
  const hoehen: number[] = [];
  for (const t of await tabs.all()) {
    await expect(t).toBeVisible();
    const box = (await t.boundingBox())!;
    const name = await t.textContent();
    expect(box.y, `${name} oben in .inhalt`).toBeGreaterThanOrEqual(inhalt.y);
    expect(box.y + box.height, `${name} unten in .inhalt`).toBeLessThanOrEqual(inhalt.y + inhalt.height);
    hoehen.push(box.height);
  }
  expect(Math.max(...hoehen) - Math.min(...hoehen), 'gleich hoch').toBeLessThan(1);
});
