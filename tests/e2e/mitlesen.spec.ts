import { expect, test as base, type Page } from '@playwright/test';
import { feldVon } from '../../src/ink/lasso';
import { serializePage } from '../../src/ink/svg';
import type { Stroke } from '../../src/ink/types';
import { meetingLayout, tagLayout } from '../../src/pages/layouts';
import { bringToForeground, changeStoredSettings, networkBack, openSeeded, queued, savedSettings, sendToBackground, shareRepos } from './helpers/app';
import { mockClaude, pngSize, type ClaudeMock, type ClaudeToolReply } from './helpers/claude';
import { pen, touch, wheel } from './helpers/pointer';

// Mitlesen: Kurz nachdem eine Zeile geschrieben ist, liest Claude ein Bild von ihr. Die App unterstreicht unsicher gelesene Wörter
// gepunktet und Schreibfehler gewellt, ein Fingertipp öffnet eine kleine Karte. GitHub antwortet aus einem Repo im Speicher
// (helpers/app.ts), Claude aus helpers/claude.ts: Es geht keine Anfrage ins Netz. Die Uhr der Seite ist eine Attrappe
// (`page.clock`): Sobald eine Seite mitliest, steht sie, und die Zeitgeber laufen nur, wenn ein Test sie weiterstellt. Alles hier ist
// erfunden, auch der Schlüssel und die Wörter.

const START = new Date('2026-10-29T12:00:00+01:00');

/** Jede Seite des Kontexts wird auf unbehandelte Fehler geprüft. Die Uhr gilt für alle Seiten des Kontexts, auch das zweite Fenster. */
const test = base.extend<{ browserErrors: void; uhr: void }>({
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
  uhr: [
    async ({ context }, use) => {
      await context.clock.install({ time: START });
      await use();
    },
    { auto: true },
  ],
});

// Die Anfragen an GitHub laufen über page.route. Ein Service Worker würde sie am Test vorbei beantworten.
test.use({ serviceWorkers: 'block', viewport: { width: 1200, height: 1700 } });

const KI_KEY = 'sk-ant-test-0000';
const WITH_KEY = { settings: { kiKey: KI_KEY } };
const DAY = '#/tag/2026-10-29';
const NEXT_DAY = '#/tag/2026-10-30';
const WEEK = '#/woche/2026-W44';
const TAG = '07 Anhänge/Notizbuch/2026/2026-10-29 Tag.svg';
const WOERTERBUCH = '07 Anhänge/Notizbuch/_Wörterbuch.md';
const MEETING_BASE = '2026-10-29 0900 Abstimmung Beispiel';
const MEETING = `#/besprechung/${encodeURIComponent(MEETING_BASE)}/1`;
const MEETING_PAGE = `07 Anhänge/Notizbuch/2026/${MEETING_BASE} S1.svg`;
const OTHER_WINDOW = 'Das Notizbuch ist schon in einem anderen Fenster offen.';
/** Die Ebene der Marken. Es gibt sie, sobald die Seite mitliest. */
const EBENE = '.lesemarken';
const MARKE = '.lesemarken [data-art]';
const KARTE = '.wortkarte';

/** Oberkante der Wörter in der siebten Zeile des Felds Notizen der Tagesseite (ihre Linien liegen bei 948 und 990). */
const ZEILE = 956;
/** Oberkante der Wörter in der achten Zeile (ihre Linien liegen bei 990 und 1032). */
const ZEILE_8 = 998;
/** Oberkante der Wörter zwei Zeilen tiefer, in der neunten Zeile (ihre Linien liegen bei 1032 und 1074). */
const ZEILE_9 = 1040;

/** Ein Wort aus einem Strich: ein V von `x0` bis `x1`, von `y + 24` hinauf zu `y` und wieder hinunter (die Glättung flacht es ab). */
const wort = (x0: number, x1: number, y: number): [number, number][] => [
  [x0, y + 24],
  [(x0 + x1) / 2, y],
  [x1, y + 24],
];
const TERMIN = wort(100, 160, ZEILE);
const DIENSTAG = wort(220, 300, ZEILE);

type Kaestchen = { nr: number; text: string; sicher: boolean; fehler?: { vorschlag: string; art: 'Rechtschreibung' | 'Grammatik' } };

/** Die Antwort von Claude auf eine Zeile: das Werkzeug `lesung` mit dem Text der Zeile und je Kästchen einem Eintrag. */
const lesung = (zeile: string, woerter: Kaestchen[]): ClaudeToolReply => ({ tools: [{ name: 'lesung', input: { zeile, woerter } }], thinking: 'Ich lese die Zeile.' });

/** Die Anfragen, mit denen die App eine Zeile lesen lässt (Werkzeug `lesung`). */
const lesungen = (claude: ClaudeMock) => claude.requests.filter((r) => r.body?.tools?.some((t: { name: string }) => t.name === 'lesung'));
/** Der Text, den eine Anfrage zur Zeile mitschickt, und ihr Bild (PNG, Base64). */
const kontextOf = (body: any): string => body.messages[0].content.find((b: { type: string }) => b.type === 'text').text;
const bildOf = (body: any): string => body.messages[0].content.find((b: { type: string }) => b.type === 'image').source.data;

const go = (page: Page, hash: string) => page.evaluate((h) => void (window.location.hash = h), hash);
const opened = (page: Page) => page.waitForFunction(() => 'currentPage' in (window.__notizbuch ?? {}));
const currentStrokes = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes);
const toClient = (page: Page, x: number, y: number) => page.evaluate(([px, py]) => window.__notizbuch.toClient(px, py), [x, y]);
const queuedText = async (page: Page, path: string) => (await queued(page))[path] ?? '';
const button = (page: Page, name: string) => page.locator(KARTE).getByRole('button', { name, exact: true });
/** Der Knopf „Prüfen“ in der Werkzeugleiste, rechts neben „Frag Claude“. */
const pruefenKnopf = (page: Page) => page.locator('.leiste').getByRole('button', { name: 'Prüfen', exact: true });
/** Das Rad im Vollbild öffnet sich mit einem Tipp auf den Schnellwechsel. */
const QUICK = '[data-testid="quick-switch"]';
const ringLabels = (page: Page) => page.locator('.ring-knopf').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
/** Wählt das Lasso in der Werkzeugleiste (wie in lasso.spec.ts). */
const lasso = (page: Page) => page.getByRole('button', { name: 'Lasso', exact: true }).click();
/** Ids und Rahmen der Auswahl des Lassos, `null` ohne Auswahl (wie in lasso.spec.ts). */
const auswahl = (page: Page) => page.evaluate(() => window.__notizbuch.auswahl());
/** Der Zähler des Mitlesens für einen Monat (`2026-10`), nur gelesen aus der IndexedDB `notizbuch-lesen`, die die App angelegt hat. */
const zaehlerIn = (page: Page, monat: string) =>
  page.evaluate(
    (m) =>
      new Promise<{ zeilen: number; cents: number } | null>((resolve, reject) => {
        const open = indexedDB.open('notizbuch-lesen');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const request = db.transaction('zaehler').objectStore('zaehler').get(m);
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
          request.onsuccess = () => {
            db.close();
            resolve(request.result ?? null);
          };
        };
      }),
    monat,
  );
/** Was nicht geschehen soll, hätte Zeit dazu: Bild, Speicher und Anfrage laufen in echter Zeit, nicht mit der Uhr der Seite. */
const nachRuhe = (page: Page) => page.waitForTimeout(300);

/** Wartet, bis die Seite mitliest (die Ebene der Marken ist da), und hält dann die Uhr an: Zeitgeber laufen nur noch mit `runFor`. */
async function mitlesend(page: Page): Promise<void> {
  await expect(page.locator(EBENE)).toHaveCount(1);
  const jetzt = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(jetzt + 1000);
  await page.clock.runFor(100); // die Effekte der Seite laufen, sie meldet sich beim Mitleser an
}

/** Öffnet eine Seite am iPad mit Schlüssel und wartet, bis sie mitliest. */
async function oeffne(page: Page, hash: string, files: Record<string, string> = {}) {
  const claude = await mockClaude(page);
  const repo = await openSeeded(page, hash, { ...WITH_KEY, files });
  await mitlesend(page);
  return { claude, repo };
}

/** Ein Strich, wie ihn das iPad früher geschrieben hat, vor dem Einschalten des Mitlesens. */
function alterStrich(id: string, punkte: [number, number][]): Stroke {
  return { id, tool: 'kugel', color: 'schwarz', widthMm: 0.2, t: Date.parse('2026-10-28T09:00:00+01:00'), w: 1.2, pts: punkte.map(([x, y]) => ({ x, y, w: 1.2 })) };
}

const tagMit = (...strokes: Stroke[]) => serializePage({ kind: 'tag', key: '2026-10-29', meta: {}, strokes }, [], '');

/** Der linke Rand eines Strichs, wie die App ihn für den Rahmen eines Worts rechnet (Punkte und halbe Breite). */
const linksVon = (s: Stroke) => Math.min(...s.pts.map((p) => p.x)) - s.w / 2;

test('markiert ein unsicheres Wort, „Passt“ speichert es in der Datei', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(
    lesung('Termin Dienstag', [
      { nr: 1, text: 'Termin', sicher: true },
      { nr: 2, text: 'Dienstag', sicher: false },
    ]),
  );
  await pen(page).stroke(TERMIN);
  await pen(page).stroke(DIENSTAG);
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);

  // Gelesen wird erst 4 Sekunden nach dem letzten Strich.
  await page.clock.runFor(3_900);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(0);
  await page.clock.runFor(100);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  const body = lesungen(claude)[0].body;
  expect(body.tools.map((t: { name: string }) => t.name)).toEqual(['lesung']);
  expect(body.tool_choice).toEqual({ type: 'auto' });
  expect(body.stream).toBeUndefined();
  const { w, h } = pngSize(bildOf(body));
  expect(w).toBeGreaterThan(h);
  expect(kontextOf(body)).toContain('Feld: Notizen');
  expect(kontextOf(body)).toContain('mit 2 Kästchen');

  // Eine Marke, gepunktet, unter dem zweiten Wort: Ihr linker Rand ist der linke Rand seines Strichs.
  const marke = page.locator(MARKE);
  await expect(marke).toHaveCount(1);
  await expect(marke).toHaveAttribute('data-art', 'unsicher');
  await expect(marke).toHaveAttribute('data-wort', 'Dienstag');
  const zweites = (await currentStrokes(page)).find((s) => s.pts[0].x > 200)!;
  const links = await toClient(page, linksVon(zweites), ZEILE);
  const unten = await toClient(page, 0, ZEILE + 24);
  const box = (await marke.boundingBox())!;
  expect(Math.abs(box.x - links.x)).toBeLessThan(3);
  expect(box.y).toBeGreaterThan(unten.y);

  // Ein Fingertipp auf das Wort öffnet die Karte.
  await touch(page).tap(260, ZEILE + 12);
  const karte = page.locator(KARTE);
  await expect(karte).toHaveAttribute('role', 'dialog');
  await expect(karte).toContainText('Claude liest: „Dienstag“');
  await expect(karte).toContainText('Sonst schreib das Wort neu.');
  await expect(karte.getByRole('button')).toHaveText(['Passt', 'Ins Wörterbuch']);
  for (const knopf of await karte.getByRole('button').all()) expect((await knopf.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // „Passt“: Die Marke ist weg, das bestätigte Wort steht unsichtbar in der Seitendatei.
  await button(page, 'Passt').click();
  await expect(marke).toHaveCount(0);
  await expect(karte).toHaveCount(0);
  await expect.poll(() => queuedText(page, TAG)).toContain('data-lesungen');
  const text = await queuedText(page, TAG);
  expect(text).toContain('Dienstag');
  expect(await page.evaluate(() => window.__notizbuch.currentPage().bestaetigt)).toEqual([{ wort: 'Dienstag', zeile: 'Termin Dienstag', striche: [zweites.id] }]);
});

test('Fehler: „Ins Wörterbuch“ und „Ignorieren“', async ({ page }) => {
  const { claude, repo } = await oeffne(page, DAY);
  claude.queue.push(
    lesung('Begehunng Brükke Nordseite', [
      { nr: 1, text: 'Begehunng', sicher: true, fehler: { vorschlag: 'Begehung', art: 'Rechtschreibung' } },
      { nr: 2, text: 'Brükke', sicher: true, fehler: { vorschlag: 'Brücke', art: 'Rechtschreibung' } },
      { nr: 3, text: 'Nordseite', sicher: false },
    ]),
  );
  await pen(page).stroke(wort(100, 180, ZEILE));
  await pen(page).stroke(wort(230, 300, ZEILE));
  await pen(page).stroke(wort(350, 450, ZEILE));
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  const fehler = page.locator('.lesemarken [data-art="fehler"]');
  await expect(fehler).toHaveCount(2);
  await expect(page.locator('.lesemarken [data-art="unsicher"]')).toHaveCount(1);

  // „Ins Wörterbuch“: Die Marke ist weg, und das Wort kommt als Zeile ans Ende des Wörterbuchs.
  await touch(page).tap(140, ZEILE + 12);
  const karte = page.locator(KARTE);
  await expect(karte).toContainText('Vorschlag: „Begehung“');
  await expect(karte).toContainText('Rechtschreibung');
  await expect(karte.getByRole('button')).toHaveText(['Ignorieren', 'Ins Wörterbuch']);
  await button(page, 'Ins Wörterbuch').click();
  await expect(page.locator('[data-wort="Begehunng"]')).toHaveCount(0);
  await expect(karte).toHaveCount(0);
  await expect(fehler).toHaveCount(1);
  await sendToBackground(page);
  await expect.poll(() => repo.puts.find((put) => put.path === WOERTERBUCH)?.text ?? '').toContain('\n- Begehunng\n');

  // „Ignorieren“: Die zweite Marke ist weg, auch nach dem Neuladen der Seite.
  await touch(page).tap(265, ZEILE + 12);
  await expect(karte).toContainText('Vorschlag: „Brücke“');
  await button(page, 'Ignorieren').click();
  await expect(fehler).toHaveCount(0);
  await page.clock.resume();
  await page.reload();
  await opened(page);
  await expect(page.locator('[data-wort="Nordseite"]')).toHaveCount(1); // die Marken der Seite sind wieder da
  await expect(fehler).toHaveCount(0);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(1);
});

test('alte Seite wird nicht geprüft', async ({ page }) => {
  const alt = [alterStrich('alt-1', wort(100, 160, ZEILE)), alterStrich('alt-2', wort(220, 300, ZEILE)), alterStrich('alt-3', wort(100, 200, ZEILE_9))];
  const { claude } = await oeffne(page, DAY, { [TAG]: tagMit(...alt) });
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(3);
  await page.clock.runFor(10_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(0);
  await expect(page.locator(MARKE)).toHaveCount(0);
});

test('Seite verlassen schickt sofort', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.next = lesung('Termin Dienstag', [
    { nr: 1, text: 'Termin', sicher: true },
    { nr: 2, text: 'Dienstag', sicher: true },
  ]);
  await pen(page).stroke(TERMIN);
  await pen(page).stroke(DIENSTAG);
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await go(page, NEXT_DAY);
  await page.clock.runFor(100); // die Seite geht: Ihre wartende Zeile ist sofort dran, nicht erst nach 4 Sekunden
  await expect.poll(() => lesungen(claude).length).toBe(1);
  const kontext = kontextOf(lesungen(claude)[0].body);
  expect(kontext).toContain('Tagesseite, Do 29.10.2026');
  expect(kontext).toContain('mit 2 Kästchen');
});

test('solange der Stift schreibt, wird keine Zeile gelesen', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(lesung('Termin', [{ nr: 1, text: 'Termin', sicher: true }]));
  await pen(page).stroke(TERMIN);
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(1);

  // Der Stift setzt in der neunten Zeile auf und hebt nicht ab: Die Zeile mit „Termin“ wäre nach 4 Sekunden dran, sie wartet.
  await pen(page).stroke(wort(100, 160, ZEILE_9), { lift: false });
  await page.clock.runFor(6_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(0);

  // Er hebt ab. Erst wenn er eine halbe Sekunde ruht, geht die Zeile.
  await pen(page).up(160, ZEILE_9 + 24);
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await page.clock.runFor(300);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(0);
  await page.clock.runFor(500);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  expect(kontextOf(lesungen(claude)[0].body)).toContain('mit 1 Kästchen');
});

test('solange das Lasso die Auswahl oder eine Schlinge zieht, wird keine Zeile gelesen', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(lesung('Termin', [{ nr: 1, text: 'Termin', sicher: true }]), lesung('Dienstag', [{ nr: 1, text: 'Dienstag', sicher: true }]));
  await pen(page).stroke(TERMIN);
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(1);

  // „Termin“ auswählen, bevor die Zeile dran ist, und mit dem Stift zwei Zeilen tiefer ziehen, ohne abzuheben.
  await lasso(page);
  await pen(page).stroke([[80, ZEILE - 16], [180, ZEILE - 16], [180, ZEILE + 40], [80, ZEILE + 40], [80, ZEILE - 16]]);
  await expect.poll(async () => (await auswahl(page))?.ids.length).toBe(1);
  await pen(page).stroke([[130, ZEILE + 12], [130, ZEILE_9 + 12]], { lift: false });
  await page.clock.runFor(6_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(0);
  // Er hebt ab: Die Zeile geht am neuen Ort.
  await pen(page).up(130, ZEILE_9 + 12);
  await page.clock.runFor(300);
  await expect.poll(() => lesungen(claude).length).toBe(1);

  // Ein neues Wort in der achten Zeile, dann zieht das Lasso eine Schlinge und hebt nicht ab: Auch diese Zeile wartet.
  await page.locator('.werkzeuge').getByRole('button', { name: 'Kugelschreiber', exact: true }).click();
  await pen(page).stroke(wort(100, 160, ZEILE_8));
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await lasso(page);
  await pen(page).stroke([[600, 1300], [700, 1300], [700, 1400]], { lift: false });
  await page.clock.runFor(6_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(1);
  await pen(page).up(700, 1400);
  await page.clock.runFor(300);
  await expect.poll(() => lesungen(claude).length).toBe(2);
});

test('der Stift schreibt durch die Marke, ein Tipp daneben öffnet den Tag', async ({ page }) => {
  const { claude } = await oeffne(page, WEEK);
  claude.queue.push(lesung('Probe', [{ nr: 1, text: 'Probe', sicher: false }]));
  claude.next = lesung('Probe', [{ nr: 1, text: 'Probe', sicher: true }]);
  // Donnerstag 29.10.: Das Feld beginnt bei 750, seine erste Linie liegt bei 800, die Zeile darunter endet bei 836.
  await pen(page).stroke(wort(100, 160, 806));
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  expect(kontextOf(lesungen(claude)[0].body)).toContain('Feld: Donnerstag 29');
  const marke = page.locator(MARKE);
  await expect(marke).toHaveCount(1);

  // Unter der Marke liegt für Zeiger die Schreibfläche: Der Stift schreibt dort, und eine Karte geht nicht auf.
  const box = (await marke.boundingBox())!;
  const mitte = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  expect(await page.evaluate(({ x, y }) => (document.elementFromPoint(x, y) as HTMLElement | null)?.dataset.layer, mitte)).toBe('live');
  await pen(page).stroke([
    [110, 834],
    [150, 835],
  ]);
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await expect(page.locator(KARTE)).toHaveCount(0);

  // Ein Finger auf dem Wort öffnet die Karte, auch wo die Tippfläche der Tageszahl beginnt: Zuerst gelten die Marken.
  await page.clock.runFor(300); // Finger gelten erst kurz nach dem Stift wieder
  await touch(page).tap(130, 810);
  await expect(page.locator(KARTE)).toContainText('Claude liest: „Probe“');
  expect(await page.evaluate(() => window.location.hash)).toBe(WEEK);

  // Ein Tipp daneben, auf die Tageszahl, öffnet den Tag wie immer.
  await touch(page).tap(400, 790);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe(DAY);
});

test('nicht am Firmen-PC, nicht im zweiten Fenster, nicht in der Tabelle', async ({ context, page }) => {
  const meta = { thema: 'Abstimmung Beispiel', datum: '2026-10-29', zeit: '09:00', ort: '', projekt: '', seitennr: '1', art: 'tabelle' };
  const tabelle = meetingLayout(meta);
  const files = { [MEETING_PAGE]: serializePage({ kind: 'besprechung', key: MEETING_BASE, meta, strokes: [] }, tabelle.fields, tabelle.background()) };
  const { claude } = await oeffne(page, DAY, files);
  claude.queue.push(lesung('Dienstag', [{ nr: 1, text: 'Dienstag', sicher: false }]));
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  await expect(page.locator(MARKE)).toHaveCount(1);
  await page.clock.resume();

  // Im zweiten Fenster liest nichts mit: keine Ebene, keine Marke, auch wenn das erste Fenster sie zeigt.
  const second = await context.newPage();
  const claude2 = await mockClaude(second);
  await shareRepos(page, second);
  await second.goto(`/notizbuch/${DAY}`);
  await opened(second);
  await expect(second.getByText(OTHER_WINDOW, { exact: true })).toBeVisible();
  await expect(second.locator(EBENE)).toHaveCount(0);
  await expect(second.locator(MARKE)).toHaveCount(0);
  await expect(page.locator(MARKE)).toHaveCount(1);
  await second.close();
  expect(claude2.requests).toEqual([]);

  // Am Firmen-PC auch nicht.
  await changeStoredSettings(page, { device: 'Firmen-PC' });
  await page.reload();
  await opened(page);
  await expect(page.getByRole('toolbar', { name: 'Werkzeuge' })).toHaveCount(0);
  await expect(page.locator(EBENE)).toHaveCount(0);
  await expect(page.locator(MARKE)).toHaveCount(0);

  // Am iPad in der Tabelle der Arbeitsvorbereitung auch nicht: Ein Strich in einer Zeile der Tabelle geht nicht an Claude.
  await changeStoredSettings(page, { device: 'iPad' });
  await page.reload();
  await opened(page);
  await expect(page.locator(MARKE)).toHaveCount(1);
  await go(page, MEETING);
  await page.waitForFunction((key) => window.__notizbuch?.currentPage?.().key === key, MEETING_BASE);
  await expect(page.getByLabel('Art', { exact: true })).toHaveValue('tabelle');
  await pen(page).stroke(wort(300, 380, 352));
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(1);
  await page.clock.runFor(10_000);
  await nachRuhe(page);
  await expect(page.locator(EBENE)).toHaveCount(0);
  await expect(page.locator(MARKE)).toHaveCount(0);
  expect(lesungen(claude)).toHaveLength(1);
});

test('eine geänderte Zeile wird neu gelesen', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(
    lesung('Termin Dienstag', [
      { nr: 1, text: 'Termin', sicher: true },
      { nr: 2, text: 'Dienstag', sicher: false },
    ]),
    lesung('Termin Dienstag Abend', [
      { nr: 1, text: 'Termin', sicher: true },
      { nr: 2, text: 'Dienstag', sicher: true },
      { nr: 3, text: 'Abend', sicher: false },
    ]),
  );
  await pen(page).stroke(TERMIN);
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  await expect(page.locator('[data-wort="Dienstag"]')).toHaveCount(1);

  // Ein Wort dazu: Die ganze Zeile geht noch einmal, mit allen ihren Strichen, und ihre Marken gelten neu.
  await pen(page).stroke(wort(350, 420, ZEILE));
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(2);
  const [erste, zweite] = lesungen(claude).map((r) => r.body);
  expect(kontextOf(zweite)).toContain('mit 3 Kästchen');
  expect(pngSize(bildOf(zweite)).w).toBeGreaterThan(pngSize(bildOf(erste)).w);
  const marke = page.locator(MARKE);
  await expect(marke).toHaveCount(1);
  await expect(marke).toHaveAttribute('data-wort', 'Abend');
});

test('ein geändertes bestätigtes Wort verliert die Bestätigung', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(
    lesung('Termin Dienstag', [
      { nr: 1, text: 'Termin', sicher: true },
      { nr: 2, text: 'Dienstag', sicher: false },
    ]),
    lesung('Termin Dienstag', [
      { nr: 1, text: 'Termin', sicher: true },
      { nr: 2, text: 'Dienstag', sicher: true },
    ]),
  );
  await pen(page).stroke(TERMIN);
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  await expect(page.locator(MARKE)).toHaveCount(1);
  await touch(page).tap(260, ZEILE + 12);
  await button(page, 'Passt').click();
  await expect.poll(() => queuedText(page, TAG)).toContain('data-lesungen');

  // Ein Punkt ins bestätigte Wort: Claude liest die Zeile neu, das Wort hat jetzt zwei Striche, die alte Bestätigung gilt nicht mehr.
  await pen(page).stroke([
    [258, ZEILE - 5],
    [262, ZEILE - 4],
  ]);
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(2);
  expect(kontextOf(lesungen(claude)[1].body)).toContain('mit 2 Kästchen');
  await expect
    .poll(async () => {
      await page.clock.runFor(50);
      return queuedText(page, TAG);
    })
    .not.toContain('data-lesungen');
  expect(await page.evaluate(() => window.__notizbuch.currentPage().bestaetigt)).toBeUndefined();
  await expect(page.locator(MARKE)).toHaveCount(0);
});

test('ein Strich in ein bestätigtes Wort nimmt die Bestätigung heraus, auch bei „Prüfen“ aus', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(
    lesung('Termin Dienstag', [
      { nr: 1, text: 'Termin', sicher: true },
      { nr: 2, text: 'Dienstag', sicher: false },
    ]),
  );
  await pen(page).stroke(TERMIN);
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  await expect(page.locator(MARKE)).toHaveCount(1);
  await touch(page).tap(260, ZEILE + 12);
  await button(page, 'Passt').click();
  await expect.poll(() => queuedText(page, TAG)).toContain('data-lesungen');

  // „Prüfen“ aus: Die Zeile wird nicht mehr gelesen. Ein Strich weit weg lässt die Bestätigung stehen.
  const knopf = pruefenKnopf(page);
  await knopf.click();
  await expect(knopf).toHaveAttribute('aria-pressed', 'false');
  await pen(page).stroke(wort(600, 680, ZEILE_9));
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(3);
  expect(await page.evaluate(() => window.__notizbuch.currentPage().bestaetigt)).toHaveLength(1);

  // Ein kurzer Strich mitten ins bestätigte Wort: Die Bestätigung ist weg, auch in der gespeicherten Datei.
  const dienstag = (await currentStrokes(page)).find((s) => s.pts[0].x > 200 && s.pts[0].y < ZEILE_8)!;
  const hoehen = dienstag.pts.map((p) => p.y);
  const mitte = (Math.min(...hoehen) + Math.max(...hoehen)) / 2;
  await pen(page).stroke([
    [258, mitte],
    [262, mitte + 1],
  ]);
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(4);
  expect(await page.evaluate(() => window.__notizbuch.currentPage().bestaetigt)).toBeUndefined();
  await expect
    .poll(async () => {
      await page.clock.runFor(50);
      return queuedText(page, TAG);
    })
    .not.toContain('data-lesungen');
  await page.clock.runFor(10_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(1);
});

test('ein Wort in der Zeile darunter lässt die Bestätigung stehen', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(
    lesung('Termin Dienstag', [
      { nr: 1, text: 'Termin', sicher: true },
      { nr: 2, text: 'Dienstag', sicher: false },
    ]),
    lesung('Probe', [{ nr: 1, text: 'Probe', sicher: true }]),
  );
  await pen(page).stroke(TERMIN);
  // „Dienstag“ mit einer Unterlänge, die 2 mm unter seine Linie bei 990 reicht.
  await pen(page).stroke([
    [220, 966],
    [245, 990],
    [270, 964],
    [290, 990],
    [300, 1002],
  ]);
  await page.clock.runFor(4_000);
  const marke = page.locator(MARKE);
  await expect(marke).toHaveCount(1);
  await touch(page).tap(260, ZEILE + 24);
  await button(page, 'Passt').click();
  await expect(marke).toHaveCount(0);
  await expect.poll(() => queuedText(page, TAG)).toContain('data-lesungen');

  // Gleich darunter in der nächsten Zeile ein Wort, dessen Strich bis an die Linie hinaufreicht: Die Bestätigung bleibt, auch in
  // der gespeicherten Seite mit dem neuen Strich, und die gepunktete Linie kommt nicht wieder.
  await pen(page).stroke([
    [230, 1030],
    [250, 991],
    [270, 1030],
  ]);
  const neu = (await currentStrokes(page)).find((s) => s.pts[0].y > 1010)!;
  expect(await page.evaluate(() => window.__notizbuch.currentPage().bestaetigt)).toHaveLength(1);
  await expect
    .poll(async () => {
      await page.clock.runFor(50);
      return queuedText(page, TAG);
    })
    .toContain(neu.id);
  expect(await queuedText(page, TAG)).toContain('data-lesungen');
  await expect(marke).toHaveCount(0);

  // Claude liest die neue Zeile, die bestätigte bleibt, wie sie ist.
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(2);
  expect(kontextOf(lesungen(claude)[1].body)).toContain('mit 1 Kästchen');
  await nachRuhe(page);
  await expect(marke).toHaveCount(0);
  expect(await page.evaluate(() => window.__notizbuch.currentPage().bestaetigt)).toHaveLength(1);
});

test('ein Stiftstrich schließt die offene Karte', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(lesung('Dienstag', [{ nr: 1, text: 'Dienstag', sicher: false }]));
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  const marke = page.locator(MARKE);
  await expect(marke).toHaveCount(1);
  await touch(page).tap(260, ZEILE + 12);
  await expect(page.locator(KARTE)).toHaveCount(1);

  // Der Stift schreibt weiter, zwei Zeilen tiefer und links vom Wort: Die Karte geht zu, die Marke bleibt.
  await pen(page).stroke(wort(100, 160, ZEILE_9));
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await expect(page.locator(KARTE)).toHaveCount(0);
  await expect(marke).toHaveCount(1);
});

test('eine Zeile von vor dem Einschalten wird nicht geprüft', async ({ page }) => {
  const { claude } = await oeffne(page, DAY, { [TAG]: tagMit(alterStrich('alt-1', wort(100, 160, ZEILE))) });
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(1);
  claude.next = lesung('Probe', [{ nr: 1, text: 'Probe', sicher: true }]);
  await pen(page).stroke(DIENSTAG);
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await page.clock.runFor(5_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(0);

  // Eine Zeile nur aus neuen Strichen geht wie sonst.
  await pen(page).stroke(wort(100, 200, ZEILE_9));
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  expect(kontextOf(lesungen(claude)[0].body)).toContain('mit 1 Kästchen');
});

test('„Ins Wörterbuch“ bei einem unsicheren Wort bestätigt es überall auf der Seite', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(lesung('Dienstag', [{ nr: 1, text: 'Dienstag', sicher: false }]), lesung('dienstag', [{ nr: 1, text: 'dienstag', sicher: false }]));
  await pen(page).stroke(wort(100, 180, ZEILE));
  await pen(page).stroke(wort(100, 180, ZEILE_9));
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(2);
  await expect(page.locator(MARKE)).toHaveCount(2);

  // Dasselbe Wort, auch klein geschrieben, gilt in beiden Zeilen als bestätigt, in einem Zug. Ins Wörterbuch kommt es einmal.
  await touch(page).tap(140, ZEILE + 12);
  await button(page, 'Ins Wörterbuch').click();
  await expect(page.locator(MARKE)).toHaveCount(0);
  const bestaetigt = await page.evaluate(() => window.__notizbuch.currentPage().bestaetigt ?? []);
  expect(bestaetigt.map((b) => b.wort).sort()).toEqual(['Dienstag', 'dienstag']);
  expect(bestaetigt.map((b) => b.zeile).sort()).toEqual(['Dienstag', 'dienstag']);
  await expect.poll(() => queuedText(page, WOERTERBUCH)).toContain('\n- Dienstag\n');
  expect(await queuedText(page, WOERTERBUCH)).not.toContain('- dienstag');
});

test('die Marke wandert mit der Seite, die Karte schließt bei einem Tipp daneben und beim Verschieben', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(lesung('Dienstag', [{ nr: 1, text: 'Dienstag', sicher: false }]));
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  const marke = page.locator(MARKE);
  await expect(marke).toHaveCount(1);
  const karte = page.locator(KARTE);
  /** Wie weit die Marke unter der Grundlinie der Wörter liegt (Bildschirmpunkte): Wandert sie mit, bleibt das gleich. */
  const unterGrundlinie = async () => (await marke.boundingBox())!.y - (await toClient(page, 0, ZEILE + 24)).y;
  const vorher = await unterGrundlinie();
  const oben = (await toClient(page, 0, 0)).y;

  // Ein Tipp daneben aufs Papier schließt die Karte.
  await touch(page).tap(260, ZEILE + 12);
  await expect(karte).toHaveCount(1);
  await touch(page).tap(500, ZEILE + 12);
  await expect(karte).toHaveCount(0);

  // Verschieben schließt sie auch, und die Marke bleibt unter ihrem Wort.
  await touch(page).tap(260, ZEILE + 12);
  await expect(karte).toHaveCount(1);
  await wheel(page, [600, 800], { dy: 100 });
  await page.clock.runFor(50); // die Fläche zeichnet im nächsten Bild und meldet die neue Ansicht
  await expect(karte).toHaveCount(0);
  expect(Math.abs((await toClient(page, 0, 0)).y - oben)).toBeGreaterThan(50);
  expect(Math.abs((await unterGrundlinie()) - vorher)).toBeLessThan(1);
});

test('a marked word keeps its mark when the lasso moves it, without asking Claude again', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(lesung('Dienstag', [{ nr: 1, text: 'Dienstag', sicher: false }]));
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  const marke = page.locator(MARKE);
  await expect(marke).toHaveCount(1);
  const anfragen = claude.requests.length;
  /** Die Mitte der Marke in Bildschirmpunkten. */
  const mitte = async () => {
    const box = (await marke.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const vorher = await mitte();
  const [wort] = await currentStrokes(page);

  // Das Wort einkreisen und mit dem Stift 200 Einheiten nach unten ziehen, im Feld Notizen.
  await lasso(page);
  await pen(page).stroke([
    [200, 940],
    [320, 940],
    [320, 1010],
    [200, 1010],
    [200, 940],
  ]);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual([wort.id]);
  await pen(page).stroke([
    [260, 970],
    [260, 1170],
  ]);
  const [gezogen] = await currentStrokes(page);
  expect(gezogen.id).not.toBe(wort.id);
  expect(gezogen.pts[0].y - wort.pts[0].y).toBeCloseTo(200, 1);

  // Die Marke steht unter dem Wort am neuen Ort: ihre Mitte etwa 200 Einheiten tiefer.
  await expect(marke).toHaveCount(1);
  await expect(marke).toHaveAttribute('data-wort', 'Dienstag');
  const zweihundert = (await toClient(page, 0, 200)).y - (await toClient(page, 0, 0)).y;
  const nachher = await mitte();
  expect(Math.abs(nachher.x - vorher.x)).toBeLessThan(2);
  expect(Math.abs(nachher.y - vorher.y - zweihundert)).toBeLessThan(2);

  // Claude liest das Wort nicht noch einmal.
  await page.clock.runFor(10_000);
  await nachRuhe(page);
  expect(claude.requests).toHaveLength(anfragen);
});

/** Eine Schlinge des Lassos um „Termin“. */
const UM_TERMIN: [number, number][] = [[80, ZEILE - 16], [180, ZEILE - 16], [180, ZEILE + 40], [80, ZEILE + 40], [80, ZEILE - 16]];
const kugelschreiber = (page: Page) => page.locator('.werkzeuge').getByRole('button', { name: 'Kugelschreiber', exact: true }).click();

/** Schreibt „Termin“ bei „Prüfen“ aus und schaltet danach wieder ein: alte Schrift, die nie an Claude geht. */
async function terminBeiAus(page: Page): Promise<void> {
  const knopf = pruefenKnopf(page);
  await knopf.click();
  await expect(knopf).toHaveAttribute('aria-pressed', 'false');
  await pen(page).stroke(TERMIN);
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(1);
  await page.clock.runFor(1_000); // der neue Zeitraum beginnt erst nach dem Wort
  await knopf.click();
  await expect(knopf).toHaveAttribute('aria-pressed', 'true');
}

test('old writing dragged into another field with the lasso is not read there either', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  await terminBeiAus(page);
  const anfragen = claude.requests.length;

  // Mit dem Lasso ins Feld Aufgaben ziehen: Dort hat das Wort die Zeit des Zugs, die Seite sperrt sie.
  await lasso(page);
  await pen(page).stroke(UM_TERMIN);
  await expect.poll(async () => (await auswahl(page))?.ids.length).toBe(1);
  await pen(page).stroke([[130, ZEILE + 12], [780, ZEILE + 12]]);
  const [gezogen] = await currentStrokes(page);
  expect(feldVon(tagLayout('2026-10-29').fields, gezogen.pts)).toBe('aufgaben');
  await page.clock.runFor(1_000);

  // Daneben schreiben: Die Zeile geht nicht an Claude.
  await kugelschreiber(page);
  await pen(page).stroke(wort(840, 900, ZEILE));
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await page.clock.runFor(5_000);
  await nachRuhe(page);
  expect(claude.requests).toHaveLength(anfragen);
});

test('old writing pasted on another day is not read there either', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  await terminBeiAus(page);
  await lasso(page);
  await pen(page).stroke(UM_TERMIN);
  await expect.poll(async () => (await auswahl(page))?.ids.length).toBe(1);
  await page.getByRole('toolbar', { name: 'Auswahl' }).getByRole('button', { name: 'Kopieren', exact: true }).click();
  await go(page, NEXT_DAY);
  await page.waitForFunction((key) => window.__notizbuch?.currentPage?.().key === key, '2026-10-30');
  await page.clock.runFor(100); // die Seite meldet sich beim Mitleser an
  const anfragen = claude.requests.length;

  // Auf dem nächsten Tag einfügen: Die Kopie hat die Zeit des Einfügens, die Seite sperrt sie.
  await pen(page).tap(130, ZEILE + 12);
  await page.getByRole('toolbar', { name: 'Einfügen' }).getByRole('button', { name: 'Einfügen', exact: true }).click();
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(1);
  await page.clock.runFor(1_000);

  await kugelschreiber(page);
  await pen(page).stroke(wort(220, 300, ZEILE));
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await page.clock.runFor(5_000);
  await nachRuhe(page);
  expect(claude.requests).toHaveLength(anfragen);
});

test('old writing stays locked when it travels over a Sperren page', async ({ page }) => {
  // „Termin“ ist vom Vortag, von vor dem Zeitraum, in dem „Prüfen“ an ist.
  const { claude } = await oeffne(page, DAY, { [TAG]: tagMit(alterStrich('alt-1', TERMIN)) });
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(1);
  const kopieren = () => page.getByRole('toolbar', { name: 'Auswahl' }).getByRole('button', { name: 'Kopieren', exact: true }).click();
  /** Ein Stifttipp öffnet das Menü „Einfügen“ an dieser Stelle, dann wird eingefügt. Die Kopie ist danach ausgewählt. */
  const einfuegen = async (x: number, y: number) => {
    await pen(page).tap(x, y);
    await page.getByRole('toolbar', { name: 'Einfügen' }).getByRole('button', { name: 'Einfügen', exact: true }).click();
    await expect.poll(async () => (await currentStrokes(page)).length).toBe(1);
  };
  const geoeffnet = async (hash: string, key: string) => {
    await go(page, hash);
    await page.waitForFunction((k) => window.__notizbuch?.currentPage?.().key === k, key);
    await page.clock.runFor(100); // die Seite ist gelesen, ein Tag meldet sich beim Mitleser an
  };

  // Kopieren und auf der Sperrenseite einfügen: Dort wird nicht mitgelesen, die Kopie hat die Zeit des Einfügens.
  await lasso(page);
  await pen(page).stroke(UM_TERMIN);
  await expect.poll(async () => (await auswahl(page))?.ids.length).toBe(1);
  await kopieren();
  await geoeffnet('#/sperren/IB-2027-01', 'IB-2027-01');
  await einfuegen(600, 700);
  await page.clock.runFor(1_000);

  // Dort wieder kopieren und auf dem nächsten Tag einfügen.
  await kopieren();
  await geoeffnet(NEXT_DAY, '2026-10-30');
  await einfuegen(130, ZEILE + 12);
  await page.clock.runFor(1_000);

  // Daneben schreiben: Die Zeile geht nicht an Claude.
  await kugelschreiber(page);
  await pen(page).stroke(wort(220, 300, ZEILE));
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await page.clock.runFor(5_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(0);

  // Eine Zeile nur aus neuen Strichen geht wie sonst.
  await pen(page).stroke(wort(100, 200, ZEILE_9));
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  expect(kontextOf(lesungen(claude)[0].body)).toContain('mit 1 Kästchen');
});

test('ohne Netz geht die Zeile, sobald das Netz zurück ist oder die App wieder zu sehen ist', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push('offline', lesung('Dienstag', [{ nr: 1, text: 'Dienstag', sicher: false }]), 'offline', lesung('Termin', [{ nr: 1, text: 'Termin', sicher: false }]));
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(1); // ohne Netz wartet die Zeile
  await networkBack(page);
  await expect.poll(() => lesungen(claude).length).toBe(2);
  await expect(page.locator('[data-wort="Dienstag"]')).toHaveCount(1);

  // Safari bricht einen Abruf ab, wenn die App in den Hintergrund geht: Ist sie wieder zu sehen, geht die Zeile.
  await pen(page).stroke(wort(100, 160, ZEILE_9));
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(3);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(3);
  await bringToForeground(page);
  await expect.poll(() => lesungen(claude).length).toBe(4);
  await expect(page.locator('[data-wort="Termin"]')).toHaveCount(1);
});

test('„Prüfen“ aus und wieder an', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push(lesung('Dienstag', [{ nr: 1, text: 'Dienstag', sicher: false }]));
  const knopf = pruefenKnopf(page);
  await expect(knopf).toHaveAttribute('aria-pressed', 'true');
  await expect(knopf).toHaveAttribute('title', 'Prüfen');
  const marke = page.locator(MARKE);
  const karte = page.locator(KARTE);
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  await expect(marke).toHaveCount(1);
  await touch(page).tap(260, ZEILE + 12);
  await expect(karte).toHaveCount(1);

  // Aus: Marke und Karte sind weg, die Wahl ist gespeichert, und was jetzt geschrieben wird, geht nicht an Claude.
  await knopf.click();
  await expect(knopf).toHaveAttribute('aria-pressed', 'false');
  await expect(marke).toHaveCount(0);
  await expect(karte).toHaveCount(0);
  await expect.poll(async () => (await savedSettings(page))?.pruefen).toBe(false);
  await pen(page).stroke(wort(100, 200, ZEILE_9));
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await page.clock.runFor(5_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(1);

  // Wieder an: Die Marke ist wieder da, die Karte bleibt zu. Die Zeile von eben geht nie, auch nicht mit einem neuen Strich darin.
  await knopf.click();
  await expect(knopf).toHaveAttribute('aria-pressed', 'true');
  await expect(marke).toHaveCount(1);
  await expect(karte).toHaveCount(0);
  await expect.poll(async () => (await savedSettings(page))?.pruefen).toBe(true);
  await pen(page).stroke(wort(250, 320, ZEILE_9));
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(3);
  await page.clock.runFor(5_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(1);

  // Eine Zeile, die ganz nach dem Einschalten entstand, geht wie sonst.
  claude.next = lesung('Termin', [{ nr: 1, text: 'Termin', sicher: true }]);
  await pen(page).stroke(wort(100, 160, ZEILE_8));
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(2);
  expect(kontextOf(lesungen(claude)[1].body)).toContain('mit 1 Kästchen');

  // Aus bleibt aus, auch nach dem Neuladen: Der Knopf ist nicht gedrückt, und die Seite zeigt keine Marken.
  await knopf.click();
  await expect.poll(async () => (await savedSettings(page))?.pruefen).toBe(false);
  await page.clock.resume();
  await page.reload();
  await opened(page);
  await expect(knopf).toHaveAttribute('aria-pressed', 'false');
  await nachRuhe(page); // der Mitleser ist bereit, die Marken der Seite bleiben trotzdem weg
  await expect(page.locator(EBENE)).toHaveCount(0);
});

test('pausiert nach 401', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  claude.queue.push({ status: 401, type: 'authentication_error', message: 'invalid x-api-key' });
  const knopf = pruefenKnopf(page);
  await expect(knopf).toHaveAttribute('aria-pressed', 'true');
  await expect(knopf).not.toHaveClass(/pausiert/);
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);

  // Ein Punkt am Knopf zeigt die Pause, sein Text sagt warum, so wie „Frag Claude“ es hier sagt. „Prüfen“ bleibt an.
  await expect(knopf).toHaveClass(/\bpausiert\b/);
  await expect(knopf).toHaveAttribute('title', 'Prüfen pausiert: Der KI-Schlüssel passt nicht. Bitte in den Einstellungen prüfen.');
  await expect(knopf).toHaveAttribute('aria-label', 'Prüfen');
  await expect(knopf).toHaveAttribute('aria-pressed', 'true');

  // Eine zweite Zeile schickt nichts.
  await pen(page).stroke(wort(100, 200, ZEILE_9));
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(2);
  await page.clock.runFor(5_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(1);

  // „Frag Claude“ öffnet und fragt wie immer.
  await touch(page).tapOn('.frag-claude');
  await expect(page.locator('.frag-fenster')).toBeVisible();
  await page.locator('#frag-feld').click();
  await page.keyboard.type('Was steht an?');
  await page.keyboard.press('Enter');
  await expect(page.locator('.frag-fenster .frag-antwort')).toHaveText(['Hallo.']);
  expect(claude.requests.filter((r) => r.body?.stream === true)).toHaveLength(1);
  expect(lesungen(claude)).toHaveLength(1);

  // Am iPad zeigt ein Knopf keinen Titel: Den Grund liest man in den Einstellungen unter „KI“, mit demselben Text.
  await page.clock.resume();
  await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
  await expect(page.locator('section.ki .ki-pruefen-pause')).toHaveText('Prüfen pausiert: Der KI-Schlüssel passt nicht. Bitte in den Einstellungen prüfen.');
  await page.getByRole('link', { name: 'Tag', exact: true }).click();
  await opened(page);

  // Ist „Prüfen“ aus, zeigt der Knopf die Pause nicht, wieder an schon.
  await knopf.click();
  await expect(knopf).toHaveAttribute('aria-pressed', 'false');
  await expect(knopf).not.toHaveClass(/pausiert/);
  await expect(knopf).toHaveAttribute('title', 'Prüfen');
  await knopf.click();
  await expect(knopf).toHaveAttribute('aria-pressed', 'true');
  await expect(knopf).toHaveClass(/\bpausiert\b/);
  expect(lesungen(claude)).toHaveLength(1);
});

test('Rad im Vollbild zeigt „Prüfen“', async ({ page }) => {
  const claude = await mockClaude(page);
  await openSeeded(page, DAY, { settings: { kiKey: KI_KEY, vollbild: { an: true, werkzeuge: 'kreis' } } });
  await mitlesend(page);
  await touch(page).tapOn(QUICK);
  const knopf = page.locator('.ring-knopf[aria-label="Prüfen"]');
  await expect(knopf).toHaveAttribute('aria-pressed', 'true');
  await expect(knopf).toHaveAttribute('title', 'Prüfen');
  const labels = await ringLabels(page);
  const frag = labels.indexOf('Frag Claude');
  expect(labels.slice(frag, frag + 3)).toEqual(['Frag Claude', 'Prüfen', 'Vollbild aus']);

  // Ein Tipp schaltet aus und schließt das Rad wie jede Wahl. Beim nächsten Öffnen ist der Knopf nicht mehr gedrückt.
  await touch(page).tapOn('.ring-knopf[aria-label="Prüfen"]');
  await expect(page.locator('.ring-knopf')).toHaveCount(0);
  await expect.poll(async () => (await savedSettings(page))?.pruefen).toBe(false);
  await expect(page.locator(EBENE)).toHaveCount(0);
  await touch(page).tapOn(QUICK);
  await expect(knopf).toHaveAttribute('aria-pressed', 'false');
  expect(lesungen(claude)).toHaveLength(0);
});

test('die Einstellungen zeigen, wie viele Zeilen in diesem Monat gelesen wurden und was sie kosteten', async ({ page }) => {
  const { claude } = await oeffne(page, DAY);
  const zeile = page.locator('.ki-pruefen');
  /**
   * In die Einstellungen bei angehaltener Uhr: Sind sie zu sehen, läuft die Uhr ein Stück weiter, dann laufen ihre Effekte (dort wird
   * der Zähler gelesen).
   */
  const einstellungen = async () => {
    await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Einstellungen' })).toBeVisible();
    await page.clock.runFor(100);
  };
  await einstellungen();
  await expect(zeile).toHaveText('Prüfen im Oktober: noch keine Zeilen');
  await expect(page.locator('.ki-pruefen-pause')).toHaveCount(0); // ohne Pause keine Zeile dazu

  // Zurück zum Tag: Ist die Seite gelesen, meldet sie sich beim Mitleser an, sobald die Uhr weiterläuft.
  await page.getByRole('link', { name: 'Tag', exact: true }).click();
  await opened(page);
  await page.clock.runFor(100);
  claude.queue.push(lesung('Dienstag', [{ nr: 1, text: 'Dienstag', sicher: true }]));
  await pen(page).stroke(DIENSTAG);
  await page.clock.runFor(4_000);
  await expect.poll(() => lesungen(claude).length).toBe(1);
  // Die Antwort des Mocks hat 3000 Token hinein und 50 hinaus: mit Sonnet 0,65 Cent.
  await expect.poll(async () => (await zaehlerIn(page, '2026-10'))?.zeilen).toBe(1);
  expect((await zaehlerIn(page, '2026-10'))?.cents).toBeCloseTo(0.65, 6);
  await einstellungen();
  await expect(zeile).toHaveText('Prüfen im Oktober: 1 Zeile, unter 1 Cent');
});

test('„Prüfen“ steht gleich mit „Frag Claude“ da, auch wenn das Mitlesen nie bereit wird', async ({ page }) => {
  // Der Speicher des Mitlesens geht in diesem Test nie auf: Es entsteht kein Mitleser, und die Seite liest nicht mit.
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
      return name === 'notizbuch-lesen' ? (new EventTarget() as IDBOpenDBRequest) : open.call(this, name, version);
    };
  });
  const claude = await mockClaude(page);
  await openSeeded(page, DAY, WITH_KEY);
  const knopf = pruefenKnopf(page);
  await expect(knopf).toHaveAttribute('aria-pressed', 'true');
  // Der Knopf steht von Anfang an rechts neben „Frag Claude“: Nichts rückt, wenn das Mitlesen später bereit wird.
  const frag = (await page.locator('.leiste .frag-claude').boundingBox())!;
  const check = (await knopf.boundingBox())!;
  expect(frag.x + frag.width).toBeLessThanOrEqual(check.x);
  await page.clock.runFor(100);
  await expect(page.locator(EBENE)).toHaveCount(0);

  // Ohne Mitleser geht nichts an Claude.
  await pen(page).stroke(DIENSTAG);
  await expect.poll(async () => (await currentStrokes(page)).length).toBe(1);
  await page.clock.runFor(5_000);
  await nachRuhe(page);
  expect(lesungen(claude)).toHaveLength(0);

  // Der Knopf schaltet trotzdem um und merkt sich die Wahl.
  await knopf.click();
  await expect(knopf).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await savedSettings(page))?.pruefen).toBe(false);
});
