import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { bringToForeground, networkBack, openSeeded, queueChange, queued, sendToBackground, type OpenOptions } from './helpers/app';
import { doppeltipp, nachDemWechsel, touchscreen } from './helpers/touch';

// Die Handy-Ansicht (Gerät „iPhone“): Briefing, To-Dos, Termine und Suche in einer schmalen Spalte mit Reitern unten. GitHub antwortet
// aus dem erfundenen Mini-Vault (tests/fixtures/vault/) und den Dateien hier. Heute ist in allen Tests der 29.10.2026, 12:00 Uhr
// (Wiener Zeit). Alle Namen und Texte sind erfunden.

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

// ---------- To-Dos ----------

const LISTE = '07 Anhänge/Notizbuch/_Offene Punkte.md';
const GESTERN = '05 Daily Notes/2026-10-28.md';
const VORGESTERN = '05 Daily Notes/2026-10-27.md';
const PLANUNG = 'Musterplanung 2027';
/** Ein Thema mit allem, was in einer Adresse kodiert sein muss: Leerzeichen, Schrägstrich, `&` und Umlaut. */
const GARTEN = 'Beispielhaus / Hof & Gärten';

/** So viele Punkte eines Themas, dass die Liste nicht auf den Bildschirm passt: `Muster 1`, `Muster 2` … */
const viele = (name: string, kennung: string): string[] =>
  Array.from({ length: 30 }, (_, i) => `- [ ] ${name} ${i + 1} (28.10.) %%punkt:${kennung}${String(i + 1).padStart(6, '0')} quelle:[[2026-10-28]] seit:2026-10-28%%`);

const LISTE_TEXT = [
  '# Offene Punkte',
  '',
  'Stand 29.10.2026, 07:15. Diese Liste schreibt die Routine morgens und abends neu. %%stand:2026-10-29T07:15 briefing:2026-10-29%%',
  '',
  '## Vermutlich erledigt',
  '- [ ] Muster am Mo 12.10. zusagen (28.09., Mails) %%punkt:1a2b3c4d quelle:[[2026-09-28]] seit:2026-09-28 frist:2026-10-12%%',
  '  - Grund: Der Termin am 12.10. ist vorbei.',
  '',
  `## ${PLANUNG}`,
  '- [ ] Liste A einspielen (22.10.) %%punkt:5e6f7a8b quelle:[[2026-10-22]] seit:2026-10-22 frist:2026-11-06%%',
  ...viele('Muster', 'aa'),
  '',
  `## ${GARTEN}`,
  '- [ ] Dach messen (28.10.) %%punkt:3c4d5e6f quelle:[[2026-10-28]] seit:2026-10-28%%',
  ...viele('Beet', 'bb'),
  '',
  '## Zuletzt abgehakt',
  `- [x] Ofen bestellen (22.10., ${GARTEN}) %%punkt:9c0d1e2f quelle:[[2026-10-22]] am:2026-10-28%%`,
  '',
].join('\n');

const IM_BRIEFING = { liste: `Liste A einspielen (22.10., ${PLANUNG}, fällig 06.11.)`, dach: `Dach messen (28.10., ${GARTEN})` };
const BRIEFING_TEXT = noteWith(
  '',
  '**Fällig**',
  `- [ ] ${IM_BRIEFING.liste} %%quelle:[[2026-10-22]] punkt:5e6f7a8b%%`,
  '',
  '**Neu seit dem letzten Briefing**',
  `- [ ] ${IM_BRIEFING.dach} %%quelle:[[2026-10-28]] punkt:3c4d5e6f%%`,
  '',
  '**Alle Punkte nach Thema**',
  `[[_Offene Punkte#Vermutlich erledigt|Vermutlich erledigt 1]] · [[_Offene Punkte#${PLANUNG}|${PLANUNG} 31]] · [[_Offene Punkte#${GARTEN}|${GARTEN} 31]]`,
  '',
  '[[2026-10-27|Vorgestern]] war mehr los.',
  '',
  '### Mails',
  ...Array.from({ length: 20 }, (_, i) => `- Max Beispiel, Mustermail ${i + 1}, bittet um Rückmeldung`),
  '- Mehr dazu in [[2026-10-28|der Notiz von gestern]], [**fett verlinkt**](#/tag/2026-10-28) und [[2026-10-29|ganz oben]]',
);
const MIT_LISTE = {
  [TERMINE]: TERMINE_TEXT,
  [NOTE]: BRIEFING_TEXT,
  [LISTE]: LISTE_TEXT,
  [GESTERN]: ['# 2026-10-28', '', '## Morgenbriefing (automatisch)', ...Array.from({ length: 40 }, (_, i) => `- Zeile ${i + 1} von gestern`), ''].join('\n'),
  [VORGESTERN]: ['# 2026-10-27', '', '## Morgenbriefing (automatisch)', ...Array.from({ length: 30 }, (_, i) => `- [ ] Altmuster ${i + 1} %%todo:AAMkALT${i + 1}%%`), ''].join('\n'),
};

const liste = (page: Page) => page.getByRole('region', { name: 'Offene Punkte', exact: true });
/** Der Knopf in der Überschrift eines Themas der Liste. */
const thema = (page: Page, name: string) => liste(page).getByRole('heading', { level: 2 }).filter({ hasText: name }).getByRole('button');
const punkt = (page: Page, text: string) => page.getByRole('checkbox', { name: text, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
/** Der Tag rechts neben einem Punkt der Liste. */
const tagVon = (page: Page, text: string) => liste(page).getByRole('listitem').filter({ has: punkt(page, text) }).getByRole('link');
/** Adresse und Länge des Verlaufs: Am iPhone ändert sie kein Tipp im Inhalt. */
const adresse = (page: Page) => page.evaluate(() => `${window.location.hash} ${window.history.length}`);

/** Öffnet die App und wartet, bis Briefing und Liste gelesen sind. Die Liste ist dabei noch nie zu sehen gewesen. */
async function startMitListe(page: Page, files: Record<string, string> = MIT_LISTE) {
  const repo = await start(page, files);
  await expect(page.getByRole('region', { name: 'Morgenbriefing' })).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.punkte-liste')).toHaveAttribute('aria-busy', 'false');
  return repo;
}

/** Öffnet den Reiter, klappt das Thema auf und scrollt diesen Punkt in die Mitte. Gibt die Stelle zurück, wenn die Ansicht sie sich gemerkt hat. */
async function zumPunkt(page: Page, name: string, text: string): Promise<number> {
  await tab(page, 'To-Dos').click();
  await thema(page, name).click();
  await punkt(page, text).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.evaluate(() => new Promise((fertig) => requestAnimationFrame(() => requestAnimationFrame(fertig))));
  return scrollTop(page);
}

type Bild = { offen: boolean; abstand: number };
/**
 * Sieht Bild für Bild zu, was der Browser zeichnet, und gibt die ersten fünf Bilder zurück, in denen die Liste zu sehen ist: ob das
 * Thema offen ist und wie weit seine Überschrift vom oberen Rand des Inhalts steht. Vor dem Tipp rufen, danach abwarten.
 */
const ersteBilder = (page: Page, name: string): Promise<Bild[]> =>
  page.evaluate(
    (gesucht) =>
      new Promise<Bild[]>((fertig) => {
        const bilder: Bild[] = [];
        let gesehen = 0;
        const bild = () => {
          const inhalt = document.querySelector('.handy-inhalt')!;
          const kopf = [...inhalt.querySelectorAll('.punkte-liste h2 button')].find((knopf) => knopf.textContent!.includes(gesucht));
          if (kopf && kopf.getClientRects().length > 0) {
            const abstand = Math.round(kopf.getBoundingClientRect().top - inhalt.getBoundingClientRect().top);
            bilder.push({ offen: kopf.getAttribute('aria-expanded') === 'true', abstand });
          }
          if (bilder.length === 5 || ++gesehen > 300) fertig(bilder);
          else requestAnimationFrame(bild);
        };
        requestAnimationFrame(bild);
      }),
    name,
  );
const OBEN: Bild[] = Array.from({ length: 5 }, () => ({ offen: true, abstand: 0 }));

test('vier Reiter stehen bei 320, 375 und 390 Punkten Breite nebeneinander, jeder mindestens 44 hoch', async ({ page }) => {
  await startMitListe(page);
  // Safari am iPhone gibt jedem Knopf von sich aus links und rechts 1em Rand. Diese Regel gilt wie dort nur, wo die App nichts sagt.
  await page.addStyleTag({ content: 'button { padding: 0 1em; }' });
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 700 });
    const reiter = await page
      .getByRole('navigation', { name: 'Ansicht' })
      .getByRole('button')
      .evaluateAll((knoepfe) =>
        knoepfe.map((knopf) => {
          const text = document.createRange();
          text.selectNodeContents(knopf);
          const { left, right, top, height } = knopf.getBoundingClientRect();
          return { name: knopf.textContent, left, right, top, height, text: text.getBoundingClientRect(), zeilen: text.getClientRects().length };
        }),
      );
    expect(reiter.map((r) => r.name)).toEqual(['Briefing', 'To-Dos', 'Termine', 'Suche']);
    reiter.forEach((r, i) => {
      const wo = `${r.name} bei ${width} Punkten`;
      expect(r.top, wo).toBe(reiter[0].top);
      expect(r.height, wo).toBeGreaterThanOrEqual(44);
      expect(r.right - r.left, wo).toBeGreaterThanOrEqual(44);
      expect(r.left, wo).toBeGreaterThanOrEqual(i === 0 ? 0 : reiter[i - 1].right - 0.5);
      expect(r.right, wo).toBeLessThanOrEqual(width + 0.5);
      expect([r.zeilen, r.text.left >= r.left, r.text.right <= r.right], `der Name passt: ${wo}`).toEqual([1, true, true]);
    });
  }
});

test('der Reiter To-Dos zeigt die Liste, sein Name steht im Kopf und die Überschrift der Liste nur für die Sprachausgabe da', async ({ page }) => {
  await startMitListe(page);
  await tab(page, 'To-Dos').click();
  await expect(tab(page, 'To-Dos')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.handy-kopf').getByRole('heading', { name: 'To-Dos', exact: true })).toBeVisible();
  await expect(punkt(page, 'Muster am Mo 12.10. zusagen')).toBeVisible();
  await expect(thema(page, GARTEN)).toHaveAttribute('aria-expanded', 'false');

  const ueberschrift = (await liste(page).getByRole('heading', { level: 1, name: 'Offene Punkte' }).boundingBox())!;
  expect(Math.max(ueberschrift.width, ueberschrift.height)).toBeLessThanOrEqual(1);
  // Zuoberst steht gleich der Stand.
  const stand = (await liste(page).getByText('Stand 29.10., 07:15 · 63 offen', { exact: true }).boundingBox())!;
  expect(stand.y - (await inhalt(page).boundingBox())!.y).toBeLessThanOrEqual(16);
});

test('auch bei 320 Punkten bleibt der Kopf von To-Dos mit einem langen Stand so hoch wie ohne, und alles ist im Fenster', async ({ page }) => {
  const repo = await startMitListe(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await tab(page, 'To-Dos').click();
  const kopf = page.locator('.handy-kopf');
  const hoehe = (await kopf.boundingBox())!.height;
  repo.offline = true;
  for (let i = 1; i <= 12; i++) await queueChange(page, `07 Anhänge/Notizbuch/2026/Probe ${i}.md`, 'Probe');
  await sendToBackground(page);
  await expect(page.getByTestId('status')).toHaveText('Wartet auf Netz · 12 Änderungen');
  expect((await kopf.boundingBox())!.height).toBe(hoehe);
  const zahnrad = (await kopf.getByRole('button', { name: 'Einstellungen' }).boundingBox())!;
  expect(zahnrad.x + zahnrad.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('ein Haken in der Liste steht auch im Briefing und umgekehrt, und er geht als je eine Änderung hinaus', async ({ page }) => {
  const repo = await startMitListe(page);
  await tab(page, 'To-Dos').click();
  await thema(page, PLANUNG).click();
  await punkt(page, 'Liste A einspielen').check();
  await tab(page, 'Briefing').click();
  await expect(punkt(page, IM_BRIEFING.liste)).toBeChecked();
  await expect(punkt(page, IM_BRIEFING.dach)).not.toBeChecked();
  await sendToBackground(page);
  await expect.poll(() => repo.puts.length).toBe(2);
  // Je Datei ist genau ein Kästchen anders, alles andere bleibt Byte für Byte.
  const nachher = { [LISTE]: LISTE_TEXT.replace('- [ ] Liste A', '- [x] Liste A'), [NOTE]: BRIEFING_TEXT.replace('- [ ] Liste A', '- [x] Liste A') };
  expect(Object.fromEntries(repo.puts.map((put) => [put.path, put.text]))).toEqual(nachher);

  // Die Liste bleibt eingehängt: Auch ein Haken im Briefing zeigt sich in ihr.
  await bringToForeground(page);
  await punkt(page, IM_BRIEFING.dach).check();
  await tab(page, 'To-Dos').click();
  await thema(page, GARTEN).click();
  await expect(punkt(page, 'Dach messen')).toBeChecked();
  await sendToBackground(page);
  await expect.poll(() => repo.puts.length).toBe(4);
  expect(repo.read(LISTE)).toBe(nachher[LISTE].replace('- [ ] Dach', '- [x] Dach'));
  expect(repo.read(NOTE)).toBe(nachher[NOTE].replace('- [ ] Dach', '- [x] Dach'));
  expect(repo.puts.map((put) => put.message.endsWith('(iPhone)'))).toEqual([true, true, true, true]);
});

test('ein Tipp auf ein Thema im Briefing öffnet es in der Liste, ein zweiter auf dasselbe Thema auch', async ({ page }) => {
  await startMitListe(page);
  const vorher = await adresse(page);
  const knopf = link(page, `${GARTEN} 31`);
  expect((await knopf.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Der allererste Tipp: Die Liste war noch nie zu sehen. Schon im ersten Bild steht das Thema offen da und seine Überschrift oben.
  let bilder = ersteBilder(page, GARTEN);
  await knopf.tap();
  expect(await bilder).toEqual(OBEN);
  await expect(tab(page, 'To-Dos')).toHaveAttribute('aria-current', 'page');
  await expect(punkt(page, 'Dach messen')).toBeInViewport();

  // Inzwischen ist das Thema zu und die Liste woanders. Dazwischen war auch ein anderes Thema dran.
  await nachDemWechsel(page);
  await thema(page, GARTEN).click();
  await scrollTo(page, 0);
  for (const name of [PLANUNG, GARTEN]) {
    await tab(page, 'Briefing').click();
    await nachDemWechsel(page);
    bilder = ersteBilder(page, name);
    await link(page, `${name} 31`).tap();
    expect(await bilder).toEqual(OBEN);
  }
  expect(await adresse(page)).toBe(vorher);
});

test('am Morgen führt der erste Tipp zu einem Thema, das erst die neue Liste hat', async ({ page }) => {
  const ohneGarten = LISTE_TEXT.replace(/## Beispielhaus.+\n(.+\n)+\n/, '');
  const repo = await startMitListe(page, { ...MIT_LISTE, [LISTE]: ohneGarten });
  const vorher = await zumPunkt(page, PLANUNG, 'Muster 25');
  expect(vorher).toBeGreaterThan(500);
  await tab(page, 'Briefing').click();

  // Die App bleibt über Nacht offen. Die Routine schreibt Liste und Briefing neu, und der Tag im Kopf geht mit.
  await sendToBackground(page);
  const morgen = '05 Daily Notes/2026-10-30.md';
  repo.commit(LISTE, LISTE_TEXT.replace('2026-10-29T07:15 briefing:2026-10-29', '2026-10-30T07:15 briefing:2026-10-30'));
  repo.commit(morgen, BRIEFING_TEXT.replaceAll('2026-10-29', '2026-10-30').replace('Mustermail 1,', 'Neue Mustermail,'));
  await page.clock.setFixedTime(new Date('2026-10-30T07:30:00+01:00'));
  await bringToForeground(page);
  await expect(page.getByText('Neue Mustermail')).toBeAttached();
  const bilder = ersteBilder(page, GARTEN);
  await link(page, `${GARTEN} 31`).tap();
  await expect(liste(page).getByText('Stand 30.10., 07:15 · 63 offen', { exact: true })).toBeAttached();
  expect(await bilder).toEqual(OBEN);
});

test('ein Tipp auf einen Tag in der Liste zeigt sein Briefing von oben, zurück steht die Liste an derselben Stelle', async ({ page }) => {
  await startMitListe(page);
  const vorher = await adresse(page);
  await scrollTo(page, 500);
  const stelle = await zumPunkt(page, GARTEN, 'Beet 12');
  expect(stelle).toBeGreaterThan(500);
  await tagVon(page, 'Beet 12').tap();
  await expect(tab(page, 'Briefing')).toHaveAttribute('aria-current', 'page');
  await head(page, 'Gestern, Mi 28.10.');
  await expect(page.getByText('Zeile 1 von gestern', { exact: true })).toBeInViewport();
  expect(await scrollTop(page)).toBe(0);
  expect(await adresse(page)).toBe(vorher);

  await tab(page, 'To-Dos').click();
  expect(await scrollTop(page)).toBe(stelle);
  await expect(punkt(page, 'Beet 12')).toBeInViewport();
  // Noch einmal derselbe Tag, der jetzt weiter unten steht: wieder von oben.
  await tab(page, 'Briefing').click();
  await scrollTo(page, 400);
  await tab(page, 'To-Dos').click();
  await nachDemWechsel(page);
  await tagVon(page, 'Beet 12').tap();
  await head(page, 'Gestern, Mi 28.10.');
  expect(await scrollTop(page)).toBe(0);
});

test('ein Link auf einen Tag im Briefing öffnet diesen Tag von oben', async ({ page }) => {
  await startMitListe(page);
  const vorher = await adresse(page);
  // Zuerst der Tag, der schon dasteht, dann ein anderer, auch über einen Link mit Auszeichnung darin: Getippt ist dann auf sie.
  await link(page, 'ganz oben').scrollIntoViewIfNeeded();
  expect(await scrollTop(page)).toBeGreaterThan(300);
  await link(page, 'ganz oben').tap();
  await expect.poll(() => scrollTop(page)).toBe(0);
  await head(page, 'Heute, Do 29.10.');
  await nachDemWechsel(page);
  await page.locator('strong', { hasText: 'fett verlinkt' }).tap();
  await head(page, 'Gestern, Mi 28.10.');
  expect(await adresse(page)).toBe(vorher);
  await page.getByRole('button', { name: 'Zu heute' }).click();
  await nachDemWechsel(page);
  await link(page, 'der Notiz von gestern').tap();
  await head(page, 'Gestern, Mi 28.10.');
  await expect(page.getByText('Zeile 1 von gestern', { exact: true })).toBeInViewport();
  expect(await scrollTop(page)).toBe(0);
  await expect(tab(page, 'Briefing')).toHaveAttribute('aria-current', 'page');
  expect(await adresse(page)).toBe(vorher);
});

/** Ob an dieser Stelle des Bildschirms etwas liegt, worauf der Wähler passt. */
const liegtDort = (page: Page, x: number, y: number, waehler: string) =>
  page.evaluate(({ x, y, waehler }) => document.elementFromPoint(x, y)?.closest(waehler) != null, { x, y, waehler });

test('ein Doppeltipp auf ein Thema hakt keinen Punkt ab, gleich danach zählt ein Tipp in der Liste wieder', async ({ page }) => {
  await startMitListe(page);
  const knopf = (await link(page, `${PLANUNG} 31`).boundingBox())!;
  const [x, y] = [knopf.x + 22, knopf.y + knopf.height / 2];
  await doppeltipp(page, x, y);
  await expect(tab(page, 'To-Dos')).toHaveAttribute('aria-current', 'page');
  expect(await liegtDort(page, x, y, '.haken-flaeche'), 'dort steht jetzt das Kästchen eines anderen Punkts').toBe(true);
  await nachDemWechsel(page);
  await expect(liste(page).getByRole('checkbox', { checked: true })).toHaveCount(0);
  expect(await queued(page)).toEqual({});

  await page.touchscreen.tap(x, y);
  await expect(liste(page).getByRole('checkbox', { checked: true })).toHaveCount(1);
  await expect.poll(async () => Object.keys(await queued(page))).toEqual([LISTE]);
});

test('ein Doppeltipp auf einen Tag im Briefing hakt am anderen Tag nichts ab', async ({ page }) => {
  await startMitListe(page);
  await link(page, 'Vorgestern').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const tag = (await link(page, 'Vorgestern').boundingBox())!;
  const [x, y] = [tag.x + 12, tag.y + tag.height / 2];
  await doppeltipp(page, x, y);
  await head(page, 'Di 27.10.');
  expect(await liegtDort(page, x, y, '.haken-flaeche'), 'dort steht jetzt ein Kästchen').toBe(true);
  await nachDemWechsel(page);
  expect(await queued(page)).toEqual({});
  await page.touchscreen.tap(x, y);
  await expect.poll(async () => Object.keys(await queued(page))).toEqual([VORGESTERN]);
});

test('ein Doppeltipp auf einen Tag in der Liste öffnet im Briefing kein Feld', async ({ page }) => {
  await startMitListe(page);
  await zumPunkt(page, GARTEN, 'Beet 12');
  const tag = (await tagVon(page, 'Beet 12').boundingBox())!;
  const [x, y] = [tag.x + tag.width / 2, tag.y + tag.height / 2];
  await doppeltipp(page, x, y);
  await head(page, 'Gestern, Mi 28.10.');
  expect(await liegtDort(page, x, y, '.stift'), 'dort steht jetzt ein Stift').toBe(true);
  await nachDemWechsel(page);
  await expect(page.getByLabel('Text bearbeiten')).toHaveCount(0);
  await page.touchscreen.tap(x, y);
  await expect(page.getByLabel('Text bearbeiten')).toBeVisible();
});

test('gleich nach dem Tipp auf ein Thema gehen Ziehen und die Reiter unten schon', async ({ page }) => {
  await startMitListe(page);
  const finger = await touchscreen(page);
  await link(page, `${PLANUNG} 31`).tap();
  await tab(page, 'Briefing').tap();
  await expect(tab(page, 'Briefing')).toHaveAttribute('aria-current', 'page');
  await nachDemWechsel(page);
  await link(page, `${PLANUNG} 31`).tap();
  const oben = await scrollTop(page);
  await finger.swipe([200, 600], [200, 300]);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(oben + 100);
});

test('ein Link in einer Notiz der Suche führt ebenso ins Briefing und in die Liste, die Notiz bleibt dabei offen', async ({ page }) => {
  const notiz = ['# Linkmuster', '', 'Siehe [[2026-10-28|gestern]], [[_Offene Punkte|alle Punkte]] und [Anleitung](https://beispiel.invalid/hilfe).', ''].join('\n');
  await startMitListe(page, { ...MIT_LISTE, '02 Projekte/Linkmuster.md': notiz });
  await tab(page, 'Suche').click();
  await expect(page.getByText('Stand: heute 12:00')).toBeVisible();
  await page.getByLabel('Suchen in deinen Notizen').fill('Linkmuster');
  await page.getByRole('button', { name: 'Suchen', exact: true }).click();
  await page.getByRole('button', { name: /Linkmuster/ }).click();

  await link(page, 'gestern').tap();
  await expect(tab(page, 'Briefing')).toHaveAttribute('aria-current', 'page');
  await head(page, 'Gestern, Mi 28.10.');
  // Ohne Thema steht die Liste da, wie sie ist.
  await tab(page, 'Suche').click();
  await nachDemWechsel(page);
  await link(page, 'alle Punkte').tap();
  await expect(tab(page, 'To-Dos')).toHaveAttribute('aria-current', 'page');
  await expect(thema(page, GARTEN)).toHaveAttribute('aria-expanded', 'false');
  // Ein Link ins Netz geht wie bisher in ein eigenes Fenster.
  await page.context().route('https://beispiel.invalid/**', (route) => route.fulfill({ body: 'Muster' }));
  await tab(page, 'Suche').click();
  await nachDemWechsel(page);
  const fenster = page.waitForEvent('popup');
  await link(page, 'Anleitung').tap();
  await fenster;
  await expect(tab(page, 'Suche')).toHaveAttribute('aria-current', 'page');
});

test('der Blick in die Einstellungen ändert weder den Reiter To-Dos noch seine Stelle noch den Tag im Briefing', async ({ page }) => {
  await startMitListe(page);
  await zumPunkt(page, GARTEN, 'Beet 12');
  await tagVon(page, 'Beet 12').tap();
  await head(page, 'Gestern, Mi 28.10.');
  await tab(page, 'To-Dos').click();
  const stelle = await scrollTop(page);
  expect(stelle).toBeGreaterThan(500);
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await expect(page.getByText('Kopie der Notizen:')).toBeVisible();
  await expect(liste(page)).toHaveCount(0);
  await page.getByRole('button', { name: '‹ Zurück' }).click();
  await expect(tab(page, 'To-Dos')).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => scrollTop(page)).toBe(stelle);
  await tab(page, 'Briefing').click();
  await head(page, 'Gestern, Mi 28.10.');
});

/**
 * Misst den Kopf: seine Höhe, was vom Datum zu sehen ist, und was nicht stimmt. Ein Knopf ist mindestens 44 breit und hoch, nichts
 * überdeckt sich und nichts ragt aus dem Fenster, auch kein Wort des Stands.
 */
const messeKopf = (page: Page) =>
  page.locator('.handy-kopf').evaluate((kopf) => {
    type Kasten = { links: number; rechts: number; oben: number; unten: number };
    const kasten = (r: DOMRect): Kasten => ({ links: r.left, rechts: r.right, oben: r.top, unten: r.bottom });
    const text = (el: Element): Kasten[] => {
      const bereich = document.createRange();
      bereich.selectNodeContents(el);
      return [...bereich.getClientRects()].map(kasten);
    };
    const in_ = (a: Kasten, b: Kasten) => a.links >= b.links - 0.5 && a.rechts <= b.rechts + 0.5 && a.oben >= b.oben - 0.5 && a.unten <= b.unten + 0.5;
    const beruehrt = (a: Kasten, b: Kasten) => a.links < b.rechts - 0.1 && b.links < a.rechts - 0.1 && a.oben < b.unten - 0.1 && b.oben < a.unten - 0.1;
    const knoepfe = [...kopf.querySelectorAll('button')].map((knopf) => ({ name: knopf.getAttribute('aria-label') ?? '', box: kasten(knopf.getBoundingClientRect()) }));
    const stand = kopf.querySelector('.status');
    const teile = [...knoepfe, ...(stand ? [kasten(stand.getBoundingClientRect()), ...text(stand)].map((box) => ({ name: 'Stand', box })) : [])];
    const fenster = { links: 0, rechts: window.innerWidth, oben: 0, unten: window.innerHeight };
    const maengel = [
      ...knoepfe.filter(({ box }) => box.rechts - box.links < 44 || box.unten - box.oben < 44).map(({ name }) => `${name} ist zu klein`),
      ...teile.filter(({ box }) => !in_(box, fenster)).map(({ name }) => `${name} ragt hinaus`),
      ...teile.flatMap((a, i) => teile.slice(i + 1).filter((b) => a.name !== b.name && beruehrt(a.box, b.box)).map((b) => `${a.name} und ${b.name} überdecken sich`)),
    ];
    // Zu sehen ist ein Teil des Datums, wenn er ganz in seinem Knopf liegt.
    const datum = kopf.querySelector('.handy-datum')!;
    const sichtbar = [...datum.querySelectorAll('span')].filter((teil) => text(teil).length > 0 && text(teil).every((box) => in_(box, kasten(datum.getBoundingClientRect()))));
    return { hoehe: kopf.getBoundingClientRect().height, datum: sichtbar.map((teil) => teil.textContent).join(''), maengel: [...new Set(maengel)] };
  });

test('das Datum im Kopf des Briefings ist bei jeder Breite neben jedem Stand zu lesen, und alle Knöpfe sind frei', async ({ page }) => {
  const repo = await startMitListe(page);
  const breiten = [320, 360, 375, 390];
  const messe = async (width: number) => {
    await page.setViewportSize({ width, height: 700 });
    return messeKopf(page);
  };
  // Ohne Stand ist Platz für „Heute“, nur auf 320 Punkten nicht unbedingt.
  for (const width of breiten.slice(1)) expect(await messe(width), `bei ${width} Punkten`).toEqual({ hoehe: 61, datum: 'Heute, Do 29.10.', maengel: [] });

  // Aus der Liste auf einen Tag mit besonders breitem Datum, so wie man ohne Netz dorthin kommt.
  await tab(page, 'To-Dos').click();
  await tagVon(page, 'Muster am Mo 12.10. zusagen').tap();
  await head(page, 'Mo 28.09.');
  const pruefe = async (stand: string) => {
    for (const width of breiten) expect(await messe(width), `„${stand}“ bei ${width} Punkten`).toEqual({ hoehe: 61, datum: 'Mo 28.09.', maengel: [] });
  };
  await pruefe('Gesichert');
  repo.offline = true;
  let wartend = 0;
  for (const anzahl of [1, 12, 128]) {
    while (wartend < anzahl) await queueChange(page, `07 Anhänge/Notizbuch/2026/Probe ${++wartend}.md`, 'Probe');
    await sendToBackground(page);
    const stand = `Wartet auf Netz · ${anzahl} ${anzahl === 1 ? 'Änderung' : 'Änderungen'}`;
    await expect(page.getByTestId('status')).toHaveText(stand);
    await bringToForeground(page);
    await pruefe(stand);
  }
  // Auch heute ist neben dem Stand zu lesen, das Wort davor darf fehlen.
  await page.getByRole('button', { name: 'Zu heute' }).click();
  for (const width of breiten) expect((await messe(width)).datum, `heute bei ${width} Punkten`).toMatch(/Do 29\.10\.$/);

  repo.tokens = ['ein-anderer-zugang'];
  repo.offline = false;
  await networkBack(page);
  await expect(page.getByTestId('status')).toHaveText('Zugang erneuern');
  await page.getByRole('button', { name: 'Tag zurück' }).click();
  for (const width of breiten) {
    const { hoehe, datum, maengel } = await messe(width);
    expect({ hoehe, maengel }, `„Zugang erneuern“ bei ${width} Punkten`).toEqual({ hoehe: 61, maengel: [] });
    expect(datum).toMatch(/Mi 28\.10\.$/);
  }
});

test('am nächsten Morgen zeigt das Briefing heute von oben, wenn zuletzt ein Tag aus der Liste offen war, ein geblätterter Tag bleibt', async ({ page }) => {
  await startMitListe(page, { ...MIT_LISTE, '05 Daily Notes/2026-10-30.md': BRIEFING_TEXT.replaceAll('2026-10-29', '2026-10-30') });
  const naechsterTag = async (tag: string) => {
    await sendToBackground(page);
    await page.clock.setFixedTime(new Date(`${tag}T07:30:00+01:00`));
    await bringToForeground(page);
  };
  await zumPunkt(page, GARTEN, 'Beet 12');
  await tagVon(page, 'Beet 12').tap();
  await head(page, 'Gestern, Mi 28.10.');
  await expect(page.getByText('Zeile 1 von gestern', { exact: true })).toBeVisible();
  await scrollTo(page, 400);
  await tab(page, 'To-Dos').click();
  await naechsterTag('2026-10-30');
  await expect(page.getByText('Mustermail 20')).toBeAttached(); // das neue Briefing ist gelesen und lang genug
  await tab(page, 'Briefing').click();
  await head(page, 'Heute, Fr 30.10.');
  expect(await scrollTop(page)).toBe(0);

  // Wer von dort weiterblättert, ist nicht mehr nur über den Link gekommen: Der Tag bleibt.
  await tab(page, 'To-Dos').click();
  await nachDemWechsel(page);
  await tagVon(page, 'Beet 12').tap();
  await head(page, 'Mi 28.10.');
  await page.getByRole('button', { name: 'Tag vor' }).click();
  await head(page, 'Gestern, Do 29.10.');
  await naechsterTag('2026-10-31');
  await head(page, 'Do 29.10.');
});

test('was beim Öffnen noch fehlte, kommt von selbst: Briefing und Liste', async ({ page }) => {
  // So früh am Morgen, dass die Routine noch nichts geschrieben hat.
  const repo = await start(page, { [TERMINE]: TERMINE_TEXT }, { omit: [NOTE] });
  await expect(page.getByText('Noch kein Briefing für diesen Tag')).toBeVisible();
  await tab(page, 'To-Dos').click();
  await expect(liste(page).getByText('Die Liste kommt mit dem nächsten Lauf der Routine.')).toBeVisible();
  await tab(page, 'Briefing').click();
  await page.getByLabel('Ergänzung').focus(); // nur hineingetippt, nichts geschrieben

  await sendToBackground(page);
  repo.commit(LISTE, LISTE_TEXT);
  repo.commit(NOTE, BRIEFING_TEXT);
  await bringToForeground(page);
  await expect(punkt(page, IM_BRIEFING.dach)).toBeVisible();
  expect(await scrollTop(page)).toBe(0);
  await link(page, `${GARTEN} 31`).tap();
  await expect(punkt(page, 'Dach messen')).toBeInViewport();
  await expect(liste(page).getByText('Stand 29.10., 07:15 · 63 offen', { exact: true })).toBeAttached();
});

test('kommt das Briefing, während jemand ergänzt, bleiben Text und Fokus, und das Feld bleibt im Bild', async ({ page }) => {
  const repo = await start(page, { [TERMINE]: TERMINE_TEXT }, { omit: [NOTE] });
  await expect(page.getByText('Noch kein Briefing für diesen Tag')).toBeVisible();
  const feld = page.getByLabel('Ergänzung');
  await feld.click();
  await page.keyboard.type('Halb get');
  repo.commit(NOTE, BRIEFING_TEXT);
  await networkBack(page);
  await expect(punkt(page, IM_BRIEFING.dach)).toBeAttached();
  await expect(feld).toBeInViewport();
  await page.keyboard.type('ippt');
  await expect(feld).toHaveValue('Halb getippt');
});

test('ohne Netz bleibt ein Haken in der Liste und geht später hinaus', async ({ page }) => {
  const repo = await startMitListe(page);
  await tab(page, 'To-Dos').click();
  await thema(page, PLANUNG).click();
  repo.offline = true;
  await punkt(page, 'Liste A einspielen').check();
  await expect.poll(async () => Object.keys(await queued(page)).sort()).toEqual([NOTE, LISTE].sort());
  await sendToBackground(page);
  await expect(page.getByTestId('status')).toHaveText('Wartet auf Netz · 2 Änderungen');
  await bringToForeground(page);
  await expect(punkt(page, 'Liste A einspielen')).toBeChecked();

  repo.offline = false;
  await networkBack(page);
  await expect.poll(() => repo.puts.map((put) => put.path).sort()).toEqual([NOTE, LISTE].sort());
  expect(repo.read(LISTE)).toBe(LISTE_TEXT.replace('- [ ] Liste A', '- [x] Liste A'));
  await expect(punkt(page, 'Liste A einspielen')).toBeChecked();
});

test('ein langes Wort sprengt auch in der Liste die Breite nicht', async ({ page }) => {
  const wort = 'W'.repeat(160);
  const name = `Thema ${'L'.repeat(140)}`;
  const lang = `- [ ] ${wort} (28.10., ${name}) %%punkt:cc000001 quelle:[[2026-10-28]] seit:2026-10-28 frist:2026-11-06%%\n  - Hinweis (28.10.): ${wort}`;
  await startMitListe(page, { ...MIT_LISTE, [LISTE]: LISTE_TEXT.replace('## Vermutlich erledigt\n', `## Vermutlich erledigt\n${lang}\n`).replace(`## ${GARTEN}`, `## ${name}`) });
  await tab(page, 'To-Dos').click();
  await thema(page, name).click();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await expect(punkt(page, wort)).toBeVisible();
    const quer = await inhalt(page).evaluate((el) => [el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth]);
    expect(quer, `bei ${width} Punkten`).toEqual([0, 0]);
  }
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
  await expect(page.getByText('Stand: heute 12:00')).toBeAttached();
  // Auch das Öffnen der Suche frischt sie auf. Erst wenn das durch ist (die Uhr geht inzwischen weiter), zählt das Zurückkommen.
  await page.clock.setFixedTime(new Date('2026-10-29T12:01:00+01:00'));
  await tab(page, 'Suche').click();
  await expect(page.getByText('Stand: heute 12:01')).toBeVisible();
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
