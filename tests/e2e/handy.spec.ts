import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { bringToForeground, networkBack, openSeeded, queued, sendToBackground, type OpenOptions } from './helpers/app';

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
const POINTS = [`- [ ] ${POINT} (fällig 30.10.) %%todo:AAMkTEST1%%`, '- [ ] Urlaube im Plan nachziehen %%todo:AAMkTEST2%%'];
const FILES = { [TERMINE]: TERMINE_TEXT, [NOTE]: noteWith(...POINTS) };

const start = (page: Page, files: Record<string, string> = FILES, o: OpenOptions = {}) => openSeeded(page, '#/', { device: 'iPhone', files, ...o });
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
  // Die Leiste liegt unten im Fenster, über fast die ganze Breite, und der Inhalt reicht nicht darunter.
  const leiste = (await page.getByRole('navigation', { name: 'Ansicht' }).boundingBox())!;
  const inhalt = (await page.locator('.handy-inhalt').boundingBox())!;
  expect(leiste.y + leiste.height).toBeLessThanOrEqual(390);
  expect(leiste.y).toBeGreaterThanOrEqual(390 - 100);
  expect(leiste.width).toBeGreaterThanOrEqual(844 * 0.9);
  expect(inhalt.y + inhalt.height).toBeLessThanOrEqual(leiste.y + 1);
});

test('ein langes Wort im Suchtreffer und beim Lesen sprengt die Breite nicht', async ({ page }) => {
  const wort = 'L'.repeat(120);
  const pfad = '02 Projekte/Langwort Muster.md';
  await start(page, { ...FILES, [pfad]: `# Langwort Muster\n\nHier steht ${wort} mittendrin.\n` });
  await tab(page, 'Suche').click();
  await expect(page.getByText('Stand: heute 12:00')).toBeVisible();
  await page.getByLabel('Suchen in deinen Notizen').fill('LLLLLLLLLL');
  await page.getByRole('button', { name: 'Suchen', exact: true }).click();
  const treffer = page.getByRole('button', { name: /Langwort Muster/ });
  await expect(treffer).toBeVisible();
  const breite = () =>
    page.evaluate(() => {
      const inhalt = document.querySelector('.handy-inhalt')!;
      return { seite: document.documentElement.scrollWidth, sichtbar: inhalt.clientWidth, inhalt: inhalt.scrollWidth };
    });
  let maße = await breite();
  expect(maße.seite).toBeLessThanOrEqual(390);
  expect(maße.inhalt).toBeLessThanOrEqual(maße.sichtbar);
  await treffer.click();
  await expect(page.getByRole('button', { name: '‹ Zurück zur Liste' })).toBeVisible();
  maße = await breite();
  expect(maße.seite).toBeLessThanOrEqual(390);
  expect(maße.inhalt).toBeLessThanOrEqual(maße.sichtbar);
});

test('über Mitternacht zeigt das Briefing den neuen Tag, ein geblätterter Tag bleibt', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-29T23:59:00+01:00'));
  await start(page);
  await head(page, 'Heute, Do 29.10.');
  await page.clock.setFixedTime(new Date('2026-10-30T00:01:00+01:00'));
  await sendToBackground(page);
  await bringToForeground(page);
  await head(page, 'Heute, Fr 30.10.');
  await page.getByRole('button', { name: 'Tag zurück' }).click();
  await head(page, 'Gestern, Do 29.10.');
  await page.clock.setFixedTime(new Date('2026-10-31T00:01:00+01:00'));
  await sendToBackground(page);
  await bringToForeground(page);
  await expect(page.getByRole('button', { name: 'Zu heute' })).toHaveText(/Do 29\.10\./);
});

// ---------- Meldungen ----------

/** Die Meldung steht gleich unter dem Kopf und über dem Inhalt, nicht breiter als das iPhone. */
async function expectUnterDemKopf(page: Page, meldung: Locator) {
  const kopf = (await page.locator('.handy-kopf').boundingBox())!;
  const box = (await meldung.boundingBox())!;
  const inhalt = (await page.locator('.handy-inhalt').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(kopf.y + kopf.height - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(inhalt.y + 1);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
}

test('eine Konfliktkopie wird am iPhone gemeldet, und die Meldung lässt sich schließen', async ({ page }) => {
  const repo = await start(page);
  await expect(page.getByRole('checkbox', { name: new RegExp(POINT) })).toBeVisible(); // die Notiz ist gelesen
  // Kein Netz: Die Ergänzung bleibt in der Warteschlange.
  repo.offline = true;
  await page.getByLabel('Ergänzung').fill('Probe vom Handy');
  await page.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(page.getByLabel('Ergänzung')).toHaveValue('');
  await sendToBackground(page);
  await expect(page.getByTestId('status')).toHaveText('Wartet auf Netz · 1 Änderung');
  // Ein anderes Gerät ergänzt in der Zwischenzeit an derselben Stelle: Das lässt sich nicht zusammenführen.
  repo.commit(NOTE, noteWith(...POINTS, '', '## Ergänzungen', '', '- [ ] Probe vom iPad'));
  repo.offline = false;
  await networkBack(page);

  const copy = '05 Daily Notes/2026-10-29 (Konflikt).md';
  const notice = page.getByRole('alert').filter({ hasText: 'Konfliktkopie angelegt: 2026-10-29 (Konflikt).md' });
  await expect(notice).toBeVisible();
  await expectUnterDemKopf(page, notice);
  await expect.poll(() => repo.puts.map((p) => p.path)).toEqual([copy]);
  expect(repo.read(copy)).toContain('- [ ] Probe vom Handy');
  await page.getByRole('button', { name: 'Hinweis schließen' }).click();
  await expect(notice).toHaveCount(0);
});

test('ein Fehler beim Hochladen wird am iPhone gemeldet, die Änderung bleibt', async ({ page }) => {
  const repo = await start(page, FILES, { failWrites: true });
  await page.getByRole('checkbox', { name: new RegExp(POINT) }).check();
  await sendToBackground(page);
  const notice = page.getByRole('alert').filter({ hasText: 'Abgleich hat nicht geklappt: 2026-10-29.md' });
  await expect(notice).toBeVisible();
  await expectUnterDemKopf(page, notice);
  await page.getByRole('button', { name: 'Hinweis schließen' }).click();
  await expect(notice).toHaveCount(0);

  // Die Änderung ist nicht weg: Sie geht hoch, sobald GitHub wieder schreiben lässt.
  repo.failWrites = false;
  await sendToBackground(page);
  await expect.poll(() => repo.puts.filter((p) => p.path === NOTE).length).toBe(1);
});

test('der Hinweis zum Start steht unter dem Kopf, auch in den Einstellungen, und kommt nach dem Schließen nicht wieder', async ({ page }) => {
  await start(page, FILES, { settings: { tokenExpiry: '2026-11-05' } });
  const notice = page.getByRole('status').filter({ hasText: 'Dein Zugang läuft am 05.11.2026 ab. Bitte rechtzeitig erneuern.' });
  await expect(notice).toBeVisible();
  await expectUnterDemKopf(page, notice);
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await expect(notice).toBeVisible();
  await expectUnterDemKopf(page, notice);
  await page.getByRole('button', { name: 'Hinweis schließen' }).click();
  await expect(notice).toHaveCount(0);
  await page.getByRole('button', { name: '‹ Zurück' }).click();
  await head(page, 'Heute, Do 29.10.');
  await expect(notice).toHaveCount(0);
});

// ---------- Reiter und Einstellungen behalten den Stand ----------

const inhalt = (page: Page) => page.locator('.handy-inhalt');
const scrollTop = (page: Page) => inhalt(page).evaluate((el) => el.scrollTop);
const scrollTo = (page: Page, top: number) => inhalt(page).evaluate((el, y) => void (el.scrollTop = y), top);

test('Getipptes bleibt stehen, wenn man die Reiter wechselt oder in die Einstellungen schaut', async ({ page }) => {
  await start(page);
  await page.getByLabel('Ergänzung').fill('Halb getippt');
  await page.getByRole('button', { name: /^Antworten: Urlaube/ }).click();
  await page.getByLabel('Antwort', { exact: true }).fill('Halbe Antwort');
  await tab(page, 'Termine').click();
  await expect(page.getByText('14:00 bis 15:00')).toBeVisible();
  await tab(page, 'Briefing').click();
  await expect(page.getByLabel('Ergänzung')).toHaveValue('Halb getippt');
  await expect(page.getByLabel('Antwort', { exact: true })).toHaveValue('Halbe Antwort');
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await expect(page.getByText('Kopie der Notizen:')).toBeVisible();
  await page.getByRole('button', { name: '‹ Zurück' }).click();
  await expect(page.getByLabel('Ergänzung')).toHaveValue('Halb getippt');
  await expect(page.getByLabel('Antwort', { exact: true })).toHaveValue('Halbe Antwort');
});

test('Suchwort und Treffer bleiben stehen, wenn man die Reiter wechselt oder in die Einstellungen schaut', async ({ page }) => {
  await start(page);
  await tab(page, 'Suche').click();
  await expect(page.getByText('Stand: heute 12:00')).toBeVisible();
  await page.getByLabel('Suchen in deinen Notizen').fill('Beispielprojekt');
  await page.getByRole('button', { name: 'Suchen', exact: true }).click();
  await expect(page.getByRole('button', { name: /Beispielprojekt A/ })).toBeVisible();
  await tab(page, 'Briefing').click();
  await expect(page.getByRole('button', { name: /Beispielprojekt A/ })).toBeHidden();
  await tab(page, 'Suche').click();
  await expect(page.getByLabel('Suchen in deinen Notizen')).toHaveValue('Beispielprojekt');
  await expect(page.getByRole('button', { name: /Beispielprojekt A/ })).toBeVisible();
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: '‹ Zurück' }).click();
  await expect(tab(page, 'Suche')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByLabel('Suchen in deinen Notizen')).toHaveValue('Beispielprojekt');
  await expect(page.getByRole('button', { name: /Beispielprojekt A/ })).toBeVisible();
});

test('Reiter und Tag überstehen den Blick in die Einstellungen', async ({ page }) => {
  await start(page);
  await tab(page, 'Termine').click();
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: '‹ Zurück' }).click();
  await expect(tab(page, 'Termine')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('14:00 bis 15:00')).toBeVisible();
  await tab(page, 'Briefing').click();
  await page.getByRole('button', { name: 'Tag zurück' }).click();
  await head(page, 'Gestern, Mi 28.10.');
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: '‹ Zurück' }).click();
  await head(page, 'Gestern, Mi 28.10.');
});

test('jede Ansicht behält ihre Stelle beim Scrollen', async ({ page }) => {
  const punkte = Array.from({ length: 30 }, (_, i) => `- [ ] Musterpunkt ${i + 1} %%todo:AAMkLANG${i + 1}%%`);
  await start(page, { ...FILES, [NOTE]: noteWith(...punkte) });
  await expect(page.getByRole('checkbox', { name: /Musterpunkt 30/ })).toBeAttached();
  await scrollTo(page, 600);
  const stelle = await scrollTop(page);
  expect(stelle).toBeGreaterThan(300);
  await tab(page, 'Termine').click();
  await expect(page.getByText('14:00 bis 15:00')).toBeVisible();
  expect(await scrollTop(page)).toBe(0);
  await tab(page, 'Briefing').click();
  await expect.poll(() => scrollTop(page)).toBe(stelle);
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await expect(page.getByText('Kopie der Notizen:')).toBeVisible();
  await page.getByRole('button', { name: '‹ Zurück' }).click();
  await expect.poll(() => scrollTop(page)).toBe(stelle);
});

// ---------- Suche: Lesen, Zurück und frische Kopie ----------

test('eine Notiz ohne passende Überschrift öffnet oben, Zurück zur Liste bleibt sichtbar und die Liste steht wieder an ihrer Stelle', async ({ page }) => {
  const notizen = Object.fromEntries(
    Array.from({ length: 11 }, (_, i) => [
      `02 Projekte/Kurznotiz ${i + 1}.md`,
      `Hier steht das Stichwortmuster in Notiz ${i + 1}.\n\nNoch einmal das Stichwortmuster.\n\nUnd ein drittes Stichwortmuster.\n`,
    ]),
  );
  const lang = ['Das Stichwortmuster steht ganz oben, eine Überschrift gibt es nicht.', ...Array.from({ length: 80 }, (_, i) => `Fülltext Zeile ${i + 1}`)];
  await start(page, { ...FILES, ...notizen, '02 Projekte/Lange Notiz Muster.md': `${lang.join('\n\n')}\n` });
  await tab(page, 'Suche').click();
  await expect(page.getByText('Stand: heute 12:00')).toBeVisible();
  await page.getByLabel('Suchen in deinen Notizen').fill('Stichwortmuster');
  await page.getByRole('button', { name: 'Suchen', exact: true }).click();
  await expect(page.getByRole('button', { name: /Lange Notiz Muster/ })).toBeAttached();
  await scrollTo(page, 200);
  const liste = await scrollTop(page);
  expect(liste).toBeGreaterThan(100);
  // Ohne Scrollen antippen: Die Liste bleibt, wo sie ist.
  await page.getByRole('button', { name: /Lange Notiz Muster/ }).dispatchEvent('click');
  const zurueck = page.getByRole('button', { name: '‹ Zurück zur Liste' });
  await expect(zurueck).toBeInViewport();
  expect(await scrollTop(page)).toBe(0);
  await expect(page.getByText('Fülltext Zeile 1', { exact: true })).toBeInViewport();
  // Weiter unten in der Notiz bleibt der Knopf oben stehen.
  await scrollTo(page, 900);
  await expect(page.getByText('Fülltext Zeile 1', { exact: true })).not.toBeInViewport();
  await expect(zurueck).toBeInViewport();
  await zurueck.click();
  await expect(page.getByRole('button', { name: /Lange Notiz Muster/ })).toBeAttached();
  await expect.poll(() => scrollTop(page)).toBe(liste);
});

test('kommt die App wieder in den Vordergrund, frischt sie die Kopie der Notizen auf', async ({ page }) => {
  const repo = await start(page);
  await tab(page, 'Suche').click();
  await expect(page.getByText('Stand: heute 12:00')).toBeVisible();
  // Während die App im Hintergrund liegt, kommt im Vault eine Notiz dazu.
  await sendToBackground(page);
  repo.commit('02 Projekte/Neue Notiz Muster.md', '# Neue Notiz Muster\n\nDas Wort Zwischenstandmuster steht nur hier.\n');
  await bringToForeground(page);
  await page.getByLabel('Suchen in deinen Notizen').fill('Zwischenstandmuster');
  await expect(async () => {
    await page.getByRole('button', { name: 'Suchen', exact: true }).click();
    await expect(page.getByRole('button', { name: /Neue Notiz Muster/ })).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 8000 });
});

// ---------- Tastatur ----------

/**
 * Spielt die Tastatur des iPhones: Sie verkleinert nur den sichtbaren Teil (`visualViewport`) um `hoehe`, das Fenster bleibt so hoch,
 * wie es ist. 0 nimmt sie wieder weg.
 */
const tastatur = (page: Page, hoehe: number) =>
  page.evaluate((h) => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, 'height', { configurable: true, get: () => window.innerHeight - h });
    Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 0 });
    vv.dispatchEvent(new Event('resize'));
  }, hoehe);
const untenFrei = (page: Page) => inhalt(page).evaluate((el) => getComputedStyle(el).paddingBottom);
const unterkante = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return box.y + box.height;
};

test('die Tastatur schiebt Ergänzen samt Hinzufügen über ihren Rand, auch ganz unten in einem kurzen Briefing', async ({ page }) => {
  const punkte = Array.from({ length: 6 }, (_, i) => `- [ ] Musterpunkt ${i + 1} %%todo:AAMkKURZ${i + 1}%%`);
  await start(page, { ...FILES, [NOTE]: noteWith(...punkte) });
  await expect(page.getByRole('checkbox', { name: /Musterpunkt 6/ })).toBeVisible();
  // So, wie es am iPhone vorkam: Das Briefing füllt den Inhalt nicht ganz, es gibt nichts zu scrollen, und Hinzufügen liegt dort,
  // wo gleich die Tastatur kommt.
  expect(await inhalt(page).evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  expect(await unterkante(page.getByRole('button', { name: 'Hinzufügen' }))).toBeGreaterThan(844 - 336);
  expect(await untenFrei(page)).toBe('8px');
  await page.getByLabel('Ergänzung').focus();
  await tastatur(page, 336);
  // Unten bekommt der Inhalt so viel Platz, wie die Tastatur verdeckt (zu den 8px, die er immer hat).
  await expect.poll(() => untenFrei(page)).toBe('344px');
  await expect.poll(() => unterkante(page.getByRole('button', { name: 'Hinzufügen' }))).toBeLessThanOrEqual(844 - 336);
  expect(await unterkante(page.getByLabel('Ergänzung'))).toBeLessThanOrEqual(844 - 336);
  // Die Tastatur geht zu: Der Platz fällt wieder weg.
  await tastatur(page, 0);
  await expect.poll(() => untenFrei(page)).toBe('8px');
});

test('in den Einstellungen schiebt die Tastatur das Formular des Zugangs samt Knöpfen über ihren Rand', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Zugang ändern' }).click();
  await page.getByLabel('Token', { exact: true }).focus();
  await tastatur(page, 336);
  await expect.poll(() => untenFrei(page)).toBe('344px');
  await expect.poll(() => unterkante(page.getByRole('button', { name: 'Prüfen und speichern' }))).toBeLessThanOrEqual(844 - 336);
  expect(await unterkante(page.getByRole('button', { name: 'Abbrechen' }))).toBeLessThanOrEqual(844 - 336);
  await tastatur(page, 0);
  await expect.poll(() => untenFrei(page)).toBe('8px');
});

test('springt der Fokus bei offener Tastatur in ein anderes Formular, rutscht es samt Knöpfen über die Tastatur', async ({ page }) => {
  const punkte = Array.from({ length: 6 }, (_, i) => `- [ ] Musterpunkt ${i + 1} %%todo:AAMkKURZ${i + 1}%%`);
  await start(page, { ...FILES, [NOTE]: noteWith(...punkte) });
  await page.getByRole('button', { name: 'Antworten: Musterpunkt 1', exact: true }).click();
  await expect(page.getByLabel('Antwort', { exact: true })).toBeFocused();
  await tastatur(page, 336);
  await expect.poll(() => untenFrei(page)).toBe('344px');
  // Das Antwortfeld steht oben, Ergänzen liegt noch unter dem Rand der Tastatur.
  expect(await unterkante(page.getByRole('button', { name: 'Hinzufügen' }))).toBeGreaterThan(844 - 336);
  // Wie ein Tipp ins nächste Feld: iOS meldet dabei keine neue Größe.
  await page.getByLabel('Ergänzung').focus();
  await expect.poll(() => unterkante(page.getByRole('button', { name: 'Hinzufügen' }))).toBeLessThanOrEqual(844 - 336);
  expect(await unterkante(page.getByLabel('Ergänzung'))).toBeLessThanOrEqual(844 - 336);
  // Aus den Formularen heraus (ein Kästchen): Der Platz unten fällt weg.
  await page.getByRole('checkbox', { name: /Musterpunkt 2/ }).focus();
  await expect.poll(() => untenFrei(page)).toBe('8px');
});

test('wechselt der Fokus bei offener Tastatur innerhalb des Zugangs das Feld, verschiebt sich nichts', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Zugang ändern' }).click();
  await page.getByLabel('Token', { exact: true }).focus();
  await tastatur(page, 336);
  await expect.poll(() => unterkante(page.getByRole('button', { name: 'Prüfen und speichern' }))).toBeLessThanOrEqual(844 - 336);
  const vorher = await inhalt(page).evaluate((el) => el.scrollTop);
  await page.getByLabel('Gültig bis').focus();
  await page.evaluate(() => new Promise((fertig) => requestAnimationFrame(() => requestAnimationFrame(fertig))));
  expect(await inhalt(page).evaluate((el) => el.scrollTop)).toBe(vorher);
  expect(await untenFrei(page)).toBe('344px');
  expect(await unterkante(page.getByRole('button', { name: 'Prüfen und speichern' }))).toBeLessThanOrEqual(844 - 336);
});

// ---------- Vollbild ----------

test('am iPhone gilt das Vollbild nie, zurück am iPad ist es wie vorher', async ({ page }) => {
  await start(page, FILES, { settings: { vollbild: { an: true, werkzeuge: 'kreis' } } });
  await head(page, 'Heute, Do 29.10.');
  await expect(page.locator('#app')).not.toHaveClass(/vollbild/);
  // Der Merker bleibt gespeichert: Wird wieder auf iPad umgestellt, gilt das Vollbild auf der Tagesseite.
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('radio', { name: 'iPad', exact: true }).check();
  await page.evaluate(() => (window.location.hash = '#/tag/2026-10-29'));
  await expect(page.locator('#app')).toHaveClass(/vollbild/);
});

// ---------- Eine Antwort löschen ----------

test('an answer can be deleted on the iPhone', async ({ page }) => {
  const answer = '  - Antwort (29.10.): Muster folgt %%antwort%%';
  const [first, ...others] = POINTS;
  await start(page, { [TERMINE]: TERMINE_TEXT, [NOTE]: noteWith(first, answer, ...others) });
  await page.getByRole('button', { name: 'Bearbeiten: Antwort (29.10.): Muster folgt', exact: true }).click();
  await page.getByLabel('Text bearbeiten', { exact: true }).fill('');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Antwort löschen?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Löschen', exact: true }).click();
  await expect(page.getByText('Antwort (29.10.): Muster folgt')).toHaveCount(0);
  await expect.poll(async () => (await queued(page))[NOTE]).toBe(FILES[NOTE]);
});
