import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { feldVon, RAHMEN_PX } from '../../src/ink/lasso';
import { serializePage } from '../../src/ink/svg';
import type { Bestaetigung, Stroke } from '../../src/ink/types';
import type { GeleseneZeile } from '../../src/lesen/speicher';
import { tagLayout } from '../../src/pages/layouts';
import { bringToForeground, lastHead, openSeeded, queued } from './helpers/app';
import { mockClaude, type ClaudeMock } from './helpers/claude';
import { gelesenGespeichert, legeLesungAb } from './helpers/lesespeicher';
import { inkNear, palm, pen, touch, twoFingerTap, viewOf, type PathPoint } from './helpers/pointer';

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
/** Die Mitte des Griffs in Bildschirmkoordinaten: die untere rechte Ecke des Rahmens, 8 Punkte außerhalb der Auswahl. */
const griff = async (page: Page) => {
  const box = (await auswahl(page))!.box;
  const ecke = await page.evaluate(([x, y]) => window.__notizbuch.toClient(x, y), [box[2], box[3]]);
  return { x: ecke.x + 8, y: ecke.y + 8 };
};
const hinweis = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
const einfuegen = (page: Page) => page.getByRole('toolbar', { name: 'Einfügen' });
/**
 * Tippt mit dem Stift auf einen Knopf eines Menüs des Lassos, sobald das Menü zu sehen ist: wie am iPad über das Tor gegen Handballen
 * (`useActivation`), nicht mit der Maus.
 */
const stiftAuf = async (page: Page, menu: 'Auswahl' | 'Einfügen', name: string) => {
  await expect(menu === 'Auswahl' ? menue(page) : einfuegen(page)).toBeVisible();
  await pen(page).tapOn(`[role="toolbar"][aria-label="${menu}"] [aria-label="${name}"]`);
};
/** Ob das Kopierte im Speicherbereich `meta` liegt (Schlüssel `lassoAblage`): Erst dann übersteht es einen Neustart. */
const abgelegt = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const open = indexedDB.open('notizbuch');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const request = db.transaction('meta', 'readonly').objectStore('meta').get('lassoAblage');
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
          request.onsuccess = () => {
            db.close();
            resolve(typeof request.result === 'string');
          };
        };
      }),
  );

test('the lasso sits right of the eraser, shows no colours or widths and writes nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  const tools = page.getByRole('group', { name: 'Werkzeug' }).getByRole('button');
  expect(await tools.evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')))).toEqual(['Kugelschreiber', 'Fineliner', 'Füllfeder', 'Textmarker', 'Radierer', 'Lasso']);
  await lasso(page);
  await expect(button(page, 'Lasso')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Farbe' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Breite' })).toHaveCount(0);
  await pen(page).stroke([[100, 900], [200, 950]]);
  await page.waitForTimeout(200);
  expect(await currentStrokes(page)).toEqual([]);
});

test('with the lasso one separator stands between the tools and the history', async ({ page }) => {
  await openSeeded(page, DAY);
  await lasso(page);
  // Die Gruppen der Leiste mit ihrem Namen, die Trennlinien als „sep“: genau zwei Trennlinien.
  const reihe = await page.locator('.werkzeuge > *').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? el.className));
  expect(reihe).toEqual(['Werkzeug', 'sep', 'Verlauf', 'sep', 'Ansicht']);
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

test('a colour keeps a confirmed word whose other stroke already had the colour', async ({ page }) => {
  const blau = strich('b', 100, 770, { color: 'blau' });
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, blau, C], [{ wort: 'Probe', zeile: 'Probe', striche: ['a', 'b'] }]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await menue(page).getByRole('button', { name: 'Blau', exact: true }).click();
  const [a, b] = await currentStrokes(page);
  expect([a.id === 'a', a.color, b.id, b.color]).toEqual([false, 'blau', 'b', 'blau']);
  expect((await auswahl(page))!.ids).toEqual([a.id, 'b']);
  // Das Wort geht ganz mit: mit der neuen Id von a und mit b, das schon blau war und bleibt, wie es ist.
  await expect.poll(async () => (await queued(page))[TAG]).toContain(`{"wort":"Probe","zeile":"Probe","striche":["${a.id}","b"]}`);
});

// Teilweise umgefärbt: Ein Teil der gelesenen Zeile hatte die Farbe schon. Mit Schlüssel liest das iPad mit, Claude antwortet nur aus
// dem Mock. Die Zeile steht schon gelesen im Speicher des Mitlesens, ihre Striche sind von früher: An Claude geht nichts.

/** Eine Zeile im Feld Notizen: „Probe“ (p, schon blau), „Muster“ (q) und „Beispiel“ aus r (schon blau) und s. */
const P = strich('p', 100, 956, { color: 'blau' });
const Q = strich('q', 200, 956);
const R = strich('r', 300, 956, { color: 'blau' });
const S = strich('s', 370, 956);
const UM_ZEILE: PathPoint[] = [[80, 940], [450, 940], [450, 995], [80, 995], [80, 940]];
/** Nur um s, nicht um r. */
const UM_S: PathPoint[] = [[365, 940], [450, 940], [450, 995], [365, 995], [365, 940]];
/** „Beispiel“ ist bestätigt. */
const BEISPIEL: Bestaetigung = { wort: 'Beispiel', zeile: 'Probe Muster Beispiel', striche: ['r', 's'] };
/** So hat Claude die Zeile gelesen: alle drei Wörter unsicher. Die Rahmen sind die der Striche samt halber Breite. */
const GELESEN: GeleseneZeile = {
  schluessel: 'p q r s',
  feld: 'notizen',
  box: [99.4, 955.4, 331.2, 21.2],
  text: 'Probe Muster Beispiel',
  striche: ['p', 'q', 'r', 's'],
  woerter: ['p', 'q', 'r s'],
  marken: [
    { striche: ['p'], box: [99.4, 955.4, 61.2, 21.2], text: 'Probe', art: 'unsicher' },
    { striche: ['q'], box: [199.4, 955.4, 61.2, 21.2], text: 'Muster', art: 'unsicher' },
    { striche: ['r', 's'], box: [299.4, 955.4, 131.2, 21.2], text: 'Beispiel', art: 'unsicher' },
  ],
};

/** Die Wörter unter den Marken des Mitlesens, wie sie auf der Seite stehen. */
const markenTexte = (page: Page) => page.locator('.lesemarken [data-art]').evaluateAll((els) => els.map((el) => el.getAttribute('data-wort')));
/** Die Anfragen, mit denen die App eine Zeile lesen lässt. */
const lesungen = (claude: ClaudeMock) => claude.requests.filter((r) => r.body?.tools?.some((t: { name: string }) => t.name === 'lesung'));

/**
 * Öffnet den Tag mit der Zeile aus P, Q, R und S am iPad mit Schlüssel, „Beispiel“ bestätigt, die Zeile schon gelesen (`GELESEN`). Den
 * Eintrag des Tags liest der Mitleser erst, wenn der Tag aufgeht: Darum steht die App zuerst auf dem nächsten Tag, bis er mitliest.
 */
async function gelesenerTag(page: Page): Promise<ClaudeMock> {
  const claude = await mockClaude(page);
  await openSeeded(page, NEXT_DAY, { settings: { kiKey: 'sk-ant-test-0000' }, files: { [TAG]: seite([P, Q, R, S], [BEISPIEL]) } });
  await expect(page.locator('.lesemarken')).toHaveCount(1);
  await legeLesungAb(page, TAG, { zeilen: [GELESEN], ignoriert: [] });
  await page.evaluate((h) => {
    window.location.hash = h;
  }, DAY);
  await waitForDay(page, '2026-10-29');
  // „Probe“ und „Muster“ sind markiert, „Beispiel“ ist bestätigt.
  await expect.poll(() => markenTexte(page)).toEqual(['Probe', 'Muster']);
  return claude;
}

/** Die ganze Zeile wird blau: p und r hatten die Farbe schon und bleiben, q und s bekommen neue Ids. Die Lesung zieht mit. */
async function zeileBlau(page: Page): Promise<Stroke[]> {
  await lasso(page);
  await pen(page).stroke(UM_ZEILE);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['p', 'q', 'r', 's']);
  await menue(page).getByRole('button', { name: 'Blau', exact: true }).click();
  const striche = await currentStrokes(page);
  expect(striche.map((s) => [['p', 'r'].includes(s.id), s.color])).toEqual([
    [true, 'blau'],
    [false, 'blau'],
    [true, 'blau'],
    [false, 'blau'],
  ]);
  // Die Kopie der Zeile steht neben dem Original, das für Rückgängig bleibt.
  await expect.poll(() => gelesenGespeichert(page, TAG)).toBe(2);
  return striche;
}

test('each mark shows once after a partial recolor', async ({ page }) => {
  const claude = await gelesenerTag(page);
  const [, , , s] = await zeileBlau(page);
  await expect.poll(() => markenTexte(page)).toEqual(['Probe', 'Muster']);
  // Auch nach Speichern und Neuladen. „Beispiel“ bleibt bestätigt, mit r und der neuen Id von s, und seine Marke bleibt weg.
  const beispiel = { ...BEISPIEL, striche: ['r', s.id] };
  await expect.poll(async () => (await queued(page))[TAG]).toContain(JSON.stringify(beispiel));
  await page.reload();
  await waitForDay(page, '2026-10-29');
  await expect.poll(() => markenTexte(page)).toEqual(['Probe', 'Muster']);
  expect(await page.evaluate(() => window.__notizbuch.currentPage().bestaetigt)).toEqual([beispiel]);
  expect(lesungen(claude)).toHaveLength(0);
});

test('undo after a partial recolor shows each mark once', async ({ page }) => {
  const claude = await gelesenerTag(page);
  await zeileBlau(page);
  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual(['p', 'q', 'r', 's']);
  // Wieder je Wort eine Marke, „Beispiel“ bleibt bestätigt, auch in der gespeicherten Seite.
  await expect.poll(() => markenTexte(page)).toEqual(['Probe', 'Muster']);
  await expect.poll(async () => (await queued(page))[TAG]).toContain(JSON.stringify(BEISPIEL));
  expect(lesungen(claude)).toHaveLength(0);
});

test('a partly recoloured confirmed word stays confirmed', async ({ page }) => {
  const claude = await gelesenerTag(page);
  // Nur s wird ausgewählt und blau, r hatte die Farbe schon: Das ganze Wort ist jetzt blau.
  await lasso(page);
  await pen(page).stroke(UM_S);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['s']);
  await menue(page).getByRole('button', { name: 'Blau', exact: true }).click();
  const s = (await currentStrokes(page))[3];
  expect([s.id === 's', s.color]).toEqual([false, 'blau']);
  // Gespeichert und neu geladen bleibt „Beispiel“ bestätigt, mit r und der neuen Id von s. Ob seine Marke fehlt, sagt hier nichts: Mit
  // der neuen Id von s hat die gespeicherte Lesung ohnehin keine ganze Marke mehr für das Wort, auch ohne die Bestätigung.
  const beispiel = { ...BEISPIEL, striche: ['r', s.id] };
  await expect.poll(async () => (await queued(page))[TAG]).toContain(JSON.stringify(beispiel));
  await page.reload();
  await waitForDay(page, '2026-10-29');
  expect(await page.evaluate(() => window.__notizbuch.currentPage().bestaetigt)).toEqual([beispiel]);
  expect(lesungen(claude)).toHaveLength(0);
});

test('a partly selected confirmed word loses its confirmation when dragged', async ({ page }) => {
  const claude = await gelesenerTag(page);
  // Nur s wird ausgewählt und mit dem Stift im Rahmen nach unten gezogen (bleibt im Feld Notizen): Das Wort geht nicht ganz mit.
  await lasso(page);
  await pen(page).stroke(UM_S);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['s']);
  await pen(page).stroke([[380, 956], [380, 1050]]);
  const s = (await currentStrokes(page))[3];
  expect(s.id).not.toBe('s');
  // Anders als beim Umfärben bekommt „Beispiel“ keine Bestätigung mit der neuen Id von s, in der Datei nicht und nach dem Neuladen nicht.
  await expect.poll(async () => (await queued(page))[TAG]).toContain(s.id);
  expect((await queued(page))[TAG]).not.toContain('"wort":"Beispiel"');
  await page.reload();
  await waitForDay(page, '2026-10-29');
  const bestaetigt = await page.evaluate(() => window.__notizbuch.currentPage().bestaetigt);
  expect((bestaetigt ?? []).filter((b) => b.striche.includes(s.id))).toEqual([]);
  expect(lesungen(claude)).toHaveLength(0);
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

test('the pen drags the selection: new ids, the same time while it stays in its field', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await pen(page).stroke([[130, 750], [130, 950]]);
  const [a, b, c] = await currentStrokes(page);
  expect([a.id === 'a', b.id === 'b', c.id]).toEqual([false, false, 'c']);
  expect([a.t, b.t]).toEqual([1000, 1000]);
  expect(a.pts[0].y).toBeCloseTo(920, 1);
  expect(b.pts[0].y).toBeCloseTo(970, 1);
  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual(['a', 'b', 'c']);
});

test('dragged into another field the strokes get the time of the drag', async ({ page }) => {
  const vorher = Date.now();
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await pen(page).stroke([[130, 750], [790, 1000]]);
  const [a, b] = await currentStrokes(page);
  const felder = tagLayout('2026-10-29').fields;
  expect([feldVon(felder, a.pts), feldVon(felder, b.pts)]).toEqual(['aufgaben', 'aufgaben']);
  expect(a.t).toBeGreaterThanOrEqual(vorher);
  expect(b.t - a.t).toBe(1); // die Zeit des Zugs plus 0 und plus 1 ms, in der Reihenfolge der alten Zeiten
});

test('a finger in the frame drags the selection, outside the frame it moves the page', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await page.waitForTimeout(300); // so lange gilt ein Finger nach dem Stift noch als Hand
  await touch(page).stroke([[130, 750], [130, 950]]);
  const gezogen = await currentStrokes(page);
  expect(gezogen[0].pts[0].y).toBeCloseTo(920, 1);
  const vorher = await viewOf(page);
  await touch(page).stroke([[600, 1300], [600, 1100]]);
  expect((await viewOf(page)).y).toBeCloseTo(vorher.y - 200 * vorher.scale, 0);
  expect(await currentStrokes(page)).toEqual(gezogen);
  expect(await auswahl(page)).not.toBeNull();
  await expect(menue(page)).toBeVisible();
});

test('a palm in the frame moves nothing, and a pen landing during a finger drag puts the selection back', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await page.waitForTimeout(300);
  await palm(page).stroke([[130, 750], [130, 950]]);
  expect(await strokeIds(page)).toEqual(['a', 'b', 'c']);
  const finger = touch(page);
  await finger.down(130, 750);
  await finger.move(130, 850);
  await pen(page).tap(600, 1400);
  await finger.up(130, 850);
  expect((await currentStrokes(page)).map((s) => [s.id, s.pts[0].y])).toEqual([['a', 720], ['b', 770], ['c', 720]]);
});

test('a pen on a button above the page while a finger drags makes the finger the hand', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await page.waitForTimeout(300);
  const finger = touch(page);
  await finger.down(130, 750);
  await pen(page).tapOn('[role="toolbar"][aria-label="Auswahl"] [aria-label="Blau"]'); // der Stift auf dem Menü, nicht auf der Fläche
  await finger.move(130, 950);
  await finger.up(130, 950);
  expect((await currentStrokes(page)).map((s) => [s.color, s.pts[0].y])).toEqual([['blau', 720], ['blau', 770], ['schwarz', 720]]);
});

test('a second finger puts the selection back, then the fingers zoom the page', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await page.waitForTimeout(300);
  const eins = touch(page, 0);
  const zwei = touch(page, 1);
  await eins.down(130, 730);
  await eins.move(130, 830);
  expect(await inkNear(page, [130, 730])).toBe(0); // beim Ziehen steht a nur als Bild auf der Ebene des Lassos
  const vorher = await viewOf(page);
  await zwei.down(600, 1300);
  expect(await inkNear(page, [130, 730])).toBeGreaterThan(0); // zurück an den Anfang
  await zwei.move(600, 1500);
  await zwei.up(600, 1500);
  await eins.up(130, 830);
  expect((await viewOf(page)).scale).toBeGreaterThan(vorher.scale);
  expect((await currentStrokes(page)).map((s) => [s.id, s.pts[0].y])).toEqual([['a', 720], ['b', 770], ['c', 720]]);
  expect(await auswahl(page)).not.toBeNull();
});

test('a two-finger tap with one finger in the frame still undoes', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await menue(page).getByRole('button', { name: 'Blau', exact: true }).click();
  expect((await currentStrokes(page)).map((s) => s.color)).toEqual(['blau', 'blau', 'schwarz']);
  await page.waitForTimeout(300);
  await twoFingerTap(page, [130, 750], [600, 1300]);
  expect(await strokeIds(page)).toEqual(['a', 'b', 'c']);
});

test('dropped onto a card the selection springs back with the hint', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await pen(page).stroke([[130, 750], [130, 500]]); // a und b kämen unter das Morgenbriefing
  const orte = (strokes: Stroke[]) => strokes.map((s) => [s.id, s.pts.map((p) => [p.x, p.y])]);
  expect(orte(await currentStrokes(page))).toEqual(orte([A, B, C]));
  const text = 'Unter einer Karte ist kein Platz für Schrift.';
  await expect(hinweis(page, text)).toBeVisible();
  await page.waitForTimeout(3000);
  expect(await hinweis(page, text).count()).toBe(0);
  await expect(button(page, 'Rückgängig')).toBeDisabled();
});

test('the selection stops at the edge of the page and the page stays open', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await pen(page).stroke([[130, 750], [130, 1580], [130, 1650]]);
  expect((await auswahl(page))!.box[3]).toBeLessThanOrEqual(1590);
  expect(await page.evaluate(() => window.location.hash)).toBe(DAY);
});

test('the handle scales from the top left corner with the widths, between a quarter and four times', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  const box = (await auswahl(page))!.box;
  const s = (await viewOf(page)).scale;
  // In Seiteneinheiten: die obere linke Ecke der Auswahl und die Mitte des Griffs, 8 Punkte außerhalb ihrer unteren rechten Ecke.
  const o = { x: box[0], y: box[1] };
  const c = { x: box[2] + 8 / s, y: box[3] + 8 / s };
  await pen(page).stroke([[c.x, c.y], [o.x + 2 * (c.x - o.x), o.y + 2 * (c.y - o.y)]]);
  const [a] = await currentStrokes(page);
  expect(a.w).toBeCloseTo(2.4);
  expect(a.widthMm).toBeCloseTo(0.4);
  expect(a.pts[0].x).toBeCloseTo(o.x + 2 * (A.pts[0].x - o.x));
  expect(a.pts[0].y).toBeCloseTo(o.y + 2 * (A.pts[0].y - o.y));
  // Danach zum Zehnfachen ziehen: höchstens das Vierfache der Größe vor diesem Zug.
  const vorher = (await auswahl(page))!.box;
  const g = { x: vorher[2] + 8 / s, y: vorher[3] + 8 / s };
  await pen(page).stroke([[g.x, g.y], [o.x + 10 * (g.x - o.x), o.y + 10 * (g.y - o.y)]]);
  const nachher = (await auswahl(page))!.box;
  for (const [v0, v1, n0, n1] of [[vorher[0], vorher[2], nachher[0], nachher[2]], [vorher[1], vorher[3], nachher[1], nachher[3]]]) {
    expect(n1 - n0).toBeLessThanOrEqual(4 * (v1 - v0) + 1e-6);
    expect(n1 - n0).toBeCloseTo(4 * (v1 - v0), 1); // und es wurde wirklich das Vierfache
  }
});

test('the menu hides during a drag and comes back at the new place', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await expect(menue(page)).toBeVisible();
  const stift = pen(page);
  await stift.down(130, 750);
  await stift.move(130, 950);
  await expect(menue(page)).toHaveCount(0);
  await stift.up(130, 950);
  await expect(menue(page)).toBeVisible();
  const box = (await auswahl(page))!.box;
  const oben = await page.evaluate(([x, y]) => window.__notizbuch.toClient(x, y), [box[0], box[1]]);
  const m = (await menue(page).boundingBox())!;
  expect(m.y + m.height).toBeCloseTo(oben.y - 8 - 8, 0); // Rahmen 8 über der neuen Auswahl, Menü 8 darüber
});

test('dragging a page full of strokes redraws the base layer at most once while moving and once after', async ({ page }) => {
  const viele = Array.from({ length: 300 }, (_, i) => strich(`v${i}`, 70 + (i % 15) * 38, 700 + Math.floor(i / 15) * 40, { pts: [{ x: 70 + (i % 15) * 38, y: 700 + Math.floor(i / 15) * 40, w: 1.2 }, { x: 95 + (i % 15) * 38, y: 715 + Math.floor(i / 15) * 40, w: 1.2 }] }));
  await openSeeded(page, DAY, { files: { [TAG]: seite(viele) } });
  await lasso(page);
  await pen(page).stroke([[62, 690], [665, 690], [665, 1530], [62, 1530], [62, 690]]);
  await expect.poll(async () => (await auswahl(page))?.ids.length).toBe(300);
  const stift = pen(page);
  // Erst wenn die Grundebene 300 ms lang nicht neu gezeichnet hat: Ein spätes fremdes Zeichnen (Nachbarn, Termine) zählt so nicht mit.
  await expect
    .poll(async () => {
      const vorher = await page.evaluate(() => window.__notizbuch.grundBilder());
      await page.waitForTimeout(300);
      return (await page.evaluate(() => window.__notizbuch.grundBilder())) === vorher;
    })
    .toBe(true);
  const n0 = await page.evaluate(() => window.__notizbuch.grundBilder());
  await stift.down(300, 1000);
  for (let i = 1; i <= 20; i++) await stift.move(300, 1000 + i);
  const n1 = await page.evaluate(() => window.__notizbuch.grundBilder());
  await stift.up(300, 1020);
  await page.waitForTimeout(100);
  const n2 = await page.evaluate(() => window.__notizbuch.grundBilder());
  expect(n1 - n0).toBeLessThanOrEqual(1);
  expect(n2 - n1).toBeLessThanOrEqual(1);
  expect((await currentStrokes(page)).every((s) => !s.id.startsWith('v'))).toBe(true);
});

test('undo after a move brings back the old ids and confirmed words, redo the new ones', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C], [{ wort: 'Probe', zeile: 'Probe', striche: ['a'] }]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await pen(page).stroke([[130, 750], [130, 950]]); // bleibt im Feld Notizen
  const [a, b] = await currentStrokes(page);
  await expect.poll(async () => (await queued(page))[TAG]).toContain(`"striche":["${a.id}"]`);
  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual(['a', 'b', 'c']);
  await expect.poll(async () => (await queued(page))[TAG]).toContain('"striche":["a"]');
  await button(page, 'Wiederholen').click();
  expect(await strokeIds(page)).toEqual([a.id, b.id, 'c']);
  await expect.poll(async () => (await queued(page))[TAG]).toContain(`"striche":["${a.id}"]`);
});

test('below the frame the menu leaves the handle free', async ({ page }) => {
  // Ganz oben auf der Seite, über den Karten (Feld „frei“): Über dem Rahmen ist kein Platz für das Menü.
  await openSeeded(page, DAY, { files: { [TAG]: seite([strich('o', 500, 20)]) } });
  await lasso(page);
  await pen(page).stroke([[480, 8], [580, 8], [580, 52], [480, 52], [480, 8]]);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['o']);
  const g = await griff(page);
  const m = (await menue(page).boundingBox())!;
  expect(m.y).toBeGreaterThanOrEqual(g.y + 22); // die Trefferzone des Griffs (22 Punkte um seine Mitte) bleibt frei
  expect(m.y).toBeCloseTo(g.y + 22 + 8, 0); // Unterkante des Rahmens, Trefferzone, 8 Abstand
});

test('Kopieren keeps the selection and says Kopiert', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  const vorher = await currentStrokes(page);
  await stiftAuf(page, 'Auswahl', 'Kopieren');
  expect((await auswahl(page))?.ids).toEqual(['a', 'b']);
  await expect(hinweis(page, 'Kopiert')).toBeVisible();
  expect(await currentStrokes(page)).toEqual(vorher);
  await expect(button(page, 'Rückgängig')).toBeDisabled(); // Kopieren ändert die Seite nicht
});

test('a pen tap on another day offers Einfügen, the copy lands centred at the tap with new ids and the time of pasting', async ({ page }) => {
  const vorher = Date.now();
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await menue(page).getByRole('button', { name: 'Kopieren', exact: true }).click();
  await page.evaluate((h) => { window.location.hash = h; }, NEXT_DAY);
  await waitForDay(page, '2026-10-30');
  await pen(page).tap(300, 1000);
  await einfuegen(page).getByRole('button', { name: 'Einfügen', exact: true }).click();
  const neu = await currentStrokes(page);
  expect(neu).toHaveLength(2);
  expect(neu.every((s) => !['a', 'b'].includes(s.id) && s.t >= vorher)).toBe(true);
  const box = (await auswahl(page))!.box;
  expect((box[0] + box[2]) / 2).toBeCloseTo(300, 0);
  expect((box[1] + box[3]) / 2).toBeCloseTo(1000, 0);
  await expect.poll(async () => (await queued(page))[NEXT_TAG]).toBeDefined();
  await pen(page).tap(300, 1300); // ein Tipp neben der Auswahl beendet sie nur
  await pen(page).tap(300, 1300);
  await einfuegen(page).getByRole('button', { name: 'Einfügen', exact: true }).click();
  expect(await currentStrokes(page)).toHaveLength(4); // mehrmals einfügen geht
  await button(page, 'Rückgängig').click();
  expect(await currentStrokes(page)).toHaveLength(2);
});

test('Ausschneiden is one step, the copy stays after undo, pasting into the same field of the same page keeps the time', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await stiftAuf(page, 'Auswahl', 'Ausschneiden');
  expect(await strokeIds(page)).toEqual(['c']);
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);

  await pen(page).tap(130, 1100);
  await stiftAuf(page, 'Einfügen', 'Einfügen');
  const nachher = await currentStrokes(page);
  expect(nachher).toHaveLength(3);
  const [c, a, b] = nachher;
  expect([c.id, a.id === 'a', b.id === 'b']).toEqual(['c', false, false]);
  expect([a.t, b.t]).toEqual([1000, 1000]); // dieselbe Seite und dasselbe Feld wie beim Ausschneiden
  const felder = tagLayout('2026-10-29').fields;
  expect([feldVon(felder, a.pts), feldVon(felder, b.pts)]).toEqual(['notizen', 'notizen']);

  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual(['c']);
  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual(['a', 'b', 'c']);
  await expect(button(page, 'Rückgängig')).toBeDisabled(); // Ausschneiden war ein einziger Schritt

  await pen(page).tap(130, 1100);
  await expect(einfuegen(page)).toBeVisible(); // die Ablage bleibt bei Rückgängig
});

test('without a copy a pen tap shows nothing, with a selection a tap only ends it', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).tap(600, 1400);
  await page.waitForTimeout(200);
  await expect(einfuegen(page)).toHaveCount(0); // frische App: nichts kopiert

  await pen(page).stroke(SCHLINGE);
  await stiftAuf(page, 'Auswahl', 'Kopieren');
  await pen(page).tap(600, 1400);
  await expect(menue(page)).toHaveCount(0); // gezeichnet wie ein Menü „Einfügen“ es würde
  expect(await auswahl(page)).toBeNull();
  await expect(einfuegen(page)).toHaveCount(0); // der Tipp beendet nur die Auswahl

  await pen(page).tap(600, 1400);
  await expect(einfuegen(page)).toBeVisible();
});

test('pasting where the copy would lie under a card shows the hint and pastes nothing', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await stiftAuf(page, 'Auswahl', 'Kopieren');
  const vorher = await currentStrokes(page);
  await pen(page).tap(300, 640); // beendet erst die Auswahl
  await pen(page).tap(300, 640); // am Rand des Morgenbriefings (bis 630): Die Kopie ragt hinein
  await stiftAuf(page, 'Einfügen', 'Einfügen');
  await expect(hinweis(page, 'Hier ist kein Platz für die Schrift.')).toBeVisible();
  expect(await currentStrokes(page)).toEqual(vorher);
  expect(await auswahl(page)).toBeNull();
  await expect(button(page, 'Rückgängig')).toBeDisabled();
});

test('the copy survives a reload', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await stiftAuf(page, 'Auswahl', 'Kopieren');
  await expect.poll(() => abgelegt(page)).toBe(true);
  await page.reload();
  await waitForDay(page, '2026-10-29');
  await lasso(page);
  await pen(page).tap(300, 1000);
  await stiftAuf(page, 'Einfügen', 'Einfügen');
  const neu = (await currentStrokes(page)).filter((s) => !['a', 'b', 'c'].includes(s.id));
  expect(neu).toHaveLength(2);
});

test('a pasted copy carries the confirmed words', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C], [{ wort: 'Probe', zeile: 'Probe', striche: ['a'] }]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await stiftAuf(page, 'Auswahl', 'Kopieren');
  await page.evaluate((h) => {
    window.location.hash = h;
  }, NEXT_DAY);
  await waitForDay(page, '2026-10-30');
  await pen(page).tap(300, 1000);
  await stiftAuf(page, 'Einfügen', 'Einfügen');
  const [a] = await currentStrokes(page); // die Kopie von a, in der Reihenfolge der Seite vor der von b
  expect(['a', 'b']).not.toContain(a.id);
  await expect.poll(async () => (await queued(page))[NEXT_TAG]).toContain(`{"wort":"Probe","zeile":"Probe","striche":["${a.id}"]}`);
});

test('the Einfügen menu goes away on a tap elsewhere, another tool and another page', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await stiftAuf(page, 'Auswahl', 'Kopieren');
  await pen(page).tap(600, 1400); // beendet die Auswahl
  await expect(menue(page)).toHaveCount(0);

  // Ein Tipp daneben schließt das Menü nur, es wandert nicht mit. Erst der nächste Tipp öffnet es an der neuen Stelle.
  await pen(page).tap(600, 1400);
  await expect(einfuegen(page)).toBeVisible();
  await pen(page).tap(300, 1100);
  await expect(einfuegen(page)).toHaveCount(0);
  await pen(page).tap(300, 1100);
  await expect(einfuegen(page)).toBeVisible();
  const tipp = await page.evaluate(() => window.__notizbuch.toClient(300, 1100));
  const m = (await einfuegen(page).boundingBox())!;
  expect(m.x + m.width / 2).toBeCloseTo(tipp.x, 0);
  expect(m.y + m.height).toBeCloseTo(tipp.y - 12, 0); // Unterkante 12 über der Tippstelle

  await button(page, 'Kugelschreiber').click();
  await expect(einfuegen(page)).toHaveCount(0);

  await lasso(page);
  await pen(page).tap(600, 1400);
  await expect(einfuegen(page)).toBeVisible();
  await page.evaluate((h) => {
    window.location.hash = h;
  }, NEXT_DAY);
  await waitForDay(page, '2026-10-30');
  await expect(einfuegen(page)).toHaveCount(0);
});

test('a locked page closes the Einfügen menu, and it does not come back by itself', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await expect.poll(() => lastHead(page)).not.toBeNull();
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await stiftAuf(page, 'Auswahl', 'Kopieren');
  await pen(page).tap(600, 1400); // beendet die Auswahl
  await pen(page).tap(600, 1400);
  await expect(einfuegen(page)).toBeVisible();

  // Ein anderes Gerät macht die Datei unlesbar: Die Seite ist gesperrt.
  repo.commit(TAG, '<svg xmlns="http://www.w3.org/2000/svg" data-notizbuch="1"');
  await bringToForeground(page);
  await expect(page.getByText('Diese Seite lässt sich nicht lesen und wird nicht verändert.')).toBeVisible();
  await expect(einfuegen(page)).toHaveCount(0);

  // Wieder lesbar, mit denselben Strichen: Die Fläche zeigt dieselbe Seite weiter, und das Menü bleibt zu.
  repo.commit(TAG, seite([A, B, C]));
  await bringToForeground(page);
  await expect(button(page, 'Lasso')).toBeVisible();
  await expect(einfuegen(page)).toHaveCount(0);
});

test('the word buttons are 44 high, at the top of the stage the Einfügen menu stands 12 below the tap', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  const wortknopf = async (knopf: Locator) => {
    const b = (await knopf.boundingBox())!;
    expect(b.height).toBe(44);
    expect(b.width).toBeGreaterThanOrEqual(44);
  };
  for (const name of ['Ausschneiden', 'Kopieren']) await wortknopf(menue(page).getByRole('button', { name, exact: true }));
  await stiftAuf(page, 'Auswahl', 'Kopieren');
  await pen(page).tap(600, 20); // beendet die Auswahl
  await pen(page).tap(600, 20); // ganz oben: Über der Tippstelle ist kein Platz für das Menü
  await expect(einfuegen(page)).toBeVisible();
  await wortknopf(einfuegen(page).getByRole('button', { name: 'Einfügen', exact: true }));
  const tipp = await page.evaluate(() => window.__notizbuch.toClient(600, 20));
  expect((await einfuegen(page).boundingBox())!.y).toBeCloseTo(tipp.y + 12, 0);
});

/** So viele Bildpunkte der Ebene des Lassos sind in einem Rechteck (Bildschirmpunkte) nicht durchsichtig, und so viele hat es. */
const lassoBildpunkte = (page: Page, von: { x: number; y: number }, bis: { x: number; y: number }) =>
  page.evaluate(
    ([a, b]) => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-layer="lasso"]')!;
      const r = canvas.getBoundingClientRect();
      const k = canvas.width / r.width;
      const x0 = Math.round((a.x - r.left) * k);
      const y0 = Math.round((a.y - r.top) * k);
      const w = Math.max(1, Math.round((b.x - a.x) * k));
      const h = Math.max(1, Math.round((b.y - a.y) * k));
      const data = canvas.getContext('2d')!.getImageData(x0, y0, w, h).data;
      let belegt = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 128) belegt++;
      return { belegt, alle: w * h };
    },
    [von, bis] as const,
  );

test('the frame and the size handle are really drawn, as pixels on the layer of the lasso', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a', 'b']);
  const box = (await auswahl(page))!.box;
  const links = await page.evaluate(([x, y]) => window.__notizbuch.toClient(x, y), [box[0], box[1]]);
  const rechts = await page.evaluate(([x, y]) => window.__notizbuch.toClient(x, y), [box[2], box[3]]);
  // Der Rahmen steht RAHMEN_PX außerhalb der Auswahl: Seine linke Kante ist eine gestrichelte Linie, davor und dahinter ist nichts.
  const kante = links.x - RAHMEN_PX;
  const auf = await lassoBildpunkte(page, { x: kante - 1.5, y: links.y + 10 }, { x: kante + 1.5, y: rechts.y - 10 });
  expect(auf.belegt).toBeGreaterThan(0);
  const davor = await lassoBildpunkte(page, { x: kante - 8, y: links.y + 10 }, { x: kante - 4, y: rechts.y - 10 });
  const dahinter = await lassoBildpunkte(page, { x: kante + 4, y: links.y + 10 }, { x: kante + 8, y: rechts.y - 10 });
  expect([davor.belegt, dahinter.belegt]).toEqual([0, 0]);
  // Der Punkt für die Größe sitzt auf der unteren rechten Ecke des Rahmens und ist gefüllt.
  const ecke = { x: rechts.x + RAHMEN_PX, y: rechts.y + RAHMEN_PX };
  const griffMitte = await lassoBildpunkte(page, { x: ecke.x - 2, y: ecke.y - 2 }, { x: ecke.x + 2, y: ecke.y + 2 });
  expect(griffMitte.belegt).toBe(griffMitte.alle);
  const weitWeg = await lassoBildpunkte(page, { x: ecke.x + 14, y: ecke.y + 14 }, { x: ecke.x + 18, y: ecke.y + 18 });
  expect(weitWeg.belegt).toBe(0);
});

test('a cancelled drag puts the selection back', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a', 'b']);
  const vorher = await auswahl(page);
  const stift = pen(page);
  await stift.down(130, 750);
  await stift.move(130, 850);
  await stift.move(130, 950);
  expect(await inkNear(page, [130, 730])).toBe(0); // beim Ziehen steht a nur als Bild auf der Ebene des Lassos
  await stift.cancel(130, 950);
  // Nichts ist gewandert: dieselben Striche an denselben Orten, dieselbe Auswahl, das Menü ist wieder da, und es gibt nichts rückgängig zu machen.
  expect((await currentStrokes(page)).map((s) => [s.id, s.pts[0].y])).toEqual([['a', 720], ['b', 770], ['c', 720]]);
  expect(await auswahl(page)).toEqual(vorher);
  expect(await inkNear(page, [130, 730])).toBeGreaterThan(0);
  await expect(menue(page)).toBeVisible();
  await expect(button(page, 'Rückgängig')).toBeDisabled();
});

test('a change from another device in the middle of a drag loses no stroke', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await expect.poll(() => lastHead(page)).not.toBeNull();
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a', 'b']);
  const stift = pen(page);
  await stift.down(130, 750);
  await stift.move(130, 850);
  // Ein anderes Gerät hat dazugeschrieben, während der Stift noch zieht: Der Abgleich bringt seinen Strich auf die Seite.
  repo.commit(TAG, seite([A, B, C, strich('d', 400, 900)]));
  await bringToForeground(page);
  await expect.poll(() => strokeIds(page)).toContain('d');
  await stift.move(130, 950);
  await stift.up(130, 950);
  // Kein Strich ist verloren: a und b (mit alten oder neuen Ids, je mit ihren zwei Punkten), c und der fremde d.
  const striche = await currentStrokes(page);
  expect(striche).toHaveLength(4);
  expect(striche.map((s) => s.id)).toEqual(expect.arrayContaining(['c', 'd']));
  expect(striche.filter((s) => s.id !== 'c' && s.id !== 'd').map((s) => s.pts.length)).toEqual([2, 2]);
});

// Dieser Test hält nur das sichtbare Verhalten fest: Nach dem Blättern ist kein Menü „Einfügen“ offen, auch nach dem Zurückblättern nicht.
// Das ausdrückliche Schließen in der Fläche (`einfuegenSchliessen` beim Seitenwechsel) fängt er nicht: Beim Blättern, auch beim Weiterscrollen
// mit dem Mausrad, entsteht die Ansicht der Seite neu und mit ihr der Ort des Menüs, es gibt keinen Weg, auf dem das Menü ohne das Schließen
// stehen bliebe. Das Schließen selbst prüft der Test mit dem anderen Werkzeug (`the Einfügen menu goes away ...`).
test('after paging with the arrow no Einfügen menu is open, also not after paging back', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await lasso(page);
  await pen(page).stroke(SCHLINGE);
  await stiftAuf(page, 'Auswahl', 'Kopieren');
  await pen(page).tap(600, 1400); // beendet die Auswahl
  await pen(page).tap(600, 1400);
  await expect(einfuegen(page)).toBeVisible();
  await page.getByRole('group', { name: 'Blättern' }).locator('a.pfeil').nth(1).click(); // ›: der nächste Tag
  await waitForDay(page, '2026-10-30');
  await expect(einfuegen(page)).toHaveCount(0);
  // Es kommt nicht von selbst wieder, auch nicht, wenn man zurückblättert.
  await page.getByRole('group', { name: 'Blättern' }).locator('a.pfeil').nth(0).click();
  await waitForDay(page, '2026-10-29');
  await expect(einfuegen(page)).toHaveCount(0);
});
