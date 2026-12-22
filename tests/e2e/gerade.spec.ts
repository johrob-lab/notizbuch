import { expect, test as base, type Page } from '@playwright/test';
import type { Pt, Stroke } from '../../src/ink/types';
import { tagLayout } from '../../src/pages/layouts';
import { openSeeded } from './helpers/app';
import { inkNear, pen } from './helpers/pointer';

// Gerade Linien: Hält der Stift am Ende eines ungefähr geraden Strichs still, wird der Strich eine gerade Linie vom ersten Punkt bis
// zur Spitze, und ihr Ende folgt der Spitze bis zum Abheben. Ein Bogen, ein kurzer Strich und ein kurzes Innehalten bleiben, wie sie
// sind. Gewartet wird mit der echten Uhr und ohne ein Ereignis: Der Apple Pencil schickt beim Stillhalten oft gar keine Bewegungen,
// das Einrasten kommt vom Zeitgeber der Fläche.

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
// Die Seite ist hoch genug, dass die ganze Papierseite auf den Bildschirm passt: Pixelproben brauchen sichtbare Orte.
test.use({ serviceWorkers: 'block', viewport: { width: 1200, height: 1700 } });

const DAY = '#/tag/2026-10-29';
const HALTEN_MS = 800; // länger als GERADE.haltMs, mit Luft für einen langsamen Rechner
const KURZ_MS = 150;
/** Ungefähr gerade, endet 10 Einheiten tiefer: rastet waagrecht ein. */
const WACKLIG: [number, number][] = [[200, 1000], [260, 1004], [320, 997], [380, 1003], [440, 999], [500, 1010]];

const currentStrokes = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes);
const strokeCount = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes.length);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tool = (page: Page, label: string) => page.locator(`.werkzeuge button[aria-label="${label}"]`);

/** Setzt auf, zieht den Weg und hält den Stift am Ende still, ohne abzuheben und ohne ein weiteres Ereignis. */
async function haltenAmEnde(page: Page, punkte: [number, number][]): Promise<void> {
  await pen(page).stroke(punkte, { lift: false });
  await page.waitForTimeout(HALTEN_MS);
}

/** Der Strich, der als einziger auf der Seite steht. */
async function einStrich(page: Page): Promise<Stroke> {
  const strokes = await currentStrokes(page);
  expect(strokes).toHaveLength(1);
  return strokes[0];
}

/** Der Punkt liegt bei `[x, y]` (Seiteneinheiten, auf eine halbe Einheit genau). */
function expectAt(p: Pt, [x, y]: [number, number], what: string): void {
  expect(p.x, `${what}: x`).toBeCloseTo(x, 0);
  expect(p.y, `${what}: y`).toBeCloseTo(y, 0);
}

test('holding still at the end makes a roughly straight stroke a straight line', async ({ page }) => {
  await openSeeded(page, DAY);
  await haltenAmEnde(page, WACKLIG);
  await pen(page).up(500, 1010);
  const s = await einStrich(page);
  expect(s.pts).toHaveLength(2);
  expectAt(s.pts[0], [200, 1000], 'Anfang');
  expectAt(s.pts[1], [500, 1000], 'Ende');
  expect(await inkNear(page, [350, 1000], 3)).toBeGreaterThan(0);
});

test('the end follows the pen until it lifts', async ({ page }) => {
  await openSeeded(page, DAY);
  await haltenAmEnde(page, WACKLIG);
  // Schräg, weit mehr als 5 Grad: Hier rastet nichts ein.
  await pen(page).move(520, 1080);
  await pen(page).up(520, 1080);
  const s = await einStrich(page);
  expect(s.pts).toHaveLength(2);
  expectAt(s.pts[1], [520, 1080], 'Ende');
});

test('nearly vertical snaps to the vertical', async ({ page }) => {
  await openSeeded(page, DAY);
  await haltenAmEnde(page, [[700, 800], [702, 860], [699, 920], [703, 980]]);
  await pen(page).move(710, 1100);
  await pen(page).up(710, 1100);
  const s = await einStrich(page);
  expect(s.pts).toHaveLength(2);
  expectAt(s.pts[1], [700, 1100], 'Ende');
});

test('holding too briefly changes nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke(WACKLIG, { lift: false });
  await page.waitForTimeout(KURZ_MS);
  await pen(page).up(500, 1010);
  expect((await einStrich(page)).pts.length).toBeGreaterThan(2);
});

test('trembling by a few points still counts as holding still', async ({ page }) => {
  await openSeeded(page, DAY);
  const p = pen(page);
  await p.stroke(WACKLIG, { lift: false });
  // Die Spitze zittert um gut 2 Bildschirmpunkte: weniger als 5, das Warten beginnt nicht neu.
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(100);
    if (i % 2 === 0) await p.move(502, 1011);
    else await p.move(500, 1010);
  }
  await p.up(500, 1010);
  const s = await einStrich(page);
  expect(s.pts).toHaveLength(2);
  expect(s.pts[1].y).toBe(s.pts[0].y);
  expect(s.pts[1].x).toBeGreaterThanOrEqual(497);
  expect(s.pts[1].x).toBeLessThanOrEqual(503);
});

test('pausing inside a curved letter changes nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  // Ein Bogen wie im „o“: Seine Mitte liegt 20 Einheiten neben der Strecke vom Anfang zur Spitze, erlaubt sind 9.
  await haltenAmEnde(page, [[300, 1200], [310, 1186], [325, 1180], [340, 1186], [350, 1200]]);
  await pen(page).move(360, 1214);
  await pen(page).move(375, 1220);
  await pen(page).up(375, 1220);
  const s = await einStrich(page);
  expect(s.pts.length).toBeGreaterThan(2);
  expectAt(s.pts[0], [300, 1200], 'Anfang');
});

test('a short stroke never becomes a line', async ({ page }) => {
  await openSeeded(page, DAY);
  // 24 Einheiten vom Anfang zur Spitze, gerade wird es erst ab 30.
  await haltenAmEnde(page, [[300, 1300], [312, 1301], [324, 1300]]);
  await pen(page).up(324, 1300);
  expect((await einStrich(page)).pts.length).toBeGreaterThan(2);
});

test('pulled back to the start, the line becomes a dot', async ({ page }) => {
  await openSeeded(page, DAY);
  // Breit statt mittel: Ein Punkt der mittleren Breite (1,2 Einheiten) fällt hier auf eine Ecke von vier Bildpunkten und färbt keinen
  // so dunkel, wie `inkNear` es verlangt (gemessen: am dunkelsten RGB-Summe 524, verlangt unter 450). Gezeichnet wird er trotzdem.
  await button(page, 'Breit (0,4 mm)').click();
  await haltenAmEnde(page, WACKLIG);
  // 3 Einheiten vom Anfang: kürzer als 6, die Linie wird ein Punkt am Anfang.
  await pen(page).move(203, 1000);
  await pen(page).up(203, 1000);
  const s = await einStrich(page);
  expect(s.pts).toHaveLength(2);
  expect(s.pts[1]).toEqual(s.pts[0]);
  expectAt(s.pts[0], [200, 1000], 'Punkt');
  expect(await inkNear(page, [200, 1000], 3)).toBeGreaterThan(0);
});

test('the highlighter draws a straight highlight', async ({ page }) => {
  await openSeeded(page, DAY);
  await tool(page, 'Textmarker').click();
  await haltenAmEnde(page, WACKLIG);
  await pen(page).up(500, 1010);
  const s = await einStrich(page);
  expect(s.tool).toBe('textmarker');
  expect(s.pts).toHaveLength(2);
  expectAt(s.pts[1], [500, 1000], 'Ende');
});

test('a fountain pen line is evenly wide', async ({ page }) => {
  await openSeeded(page, DAY);
  await tool(page, 'Füllfeder').click();
  await haltenAmEnde(page, WACKLIG);
  await pen(page).up(500, 1010);
  const s = await einStrich(page);
  expect(s.tool).toBe('fueller');
  expect(s.pts).toHaveLength(2);
  expect(s.pts[0].w).toBe(s.pts[1].w);
  expect(s.pts[0].w).toBeGreaterThan(0);
});

test('undo removes the line in one step and redo brings it back', async ({ page }) => {
  await openSeeded(page, DAY);
  await haltenAmEnde(page, WACKLIG);
  await pen(page).up(500, 1010);
  expect((await einStrich(page)).pts).toHaveLength(2);
  await button(page, 'Rückgängig').click();
  await expect.poll(() => strokeCount(page)).toBe(0);
  await button(page, 'Wiederholen').click();
  await expect.poll(() => strokeCount(page)).toBe(1);
  expect((await einStrich(page)).pts).toHaveLength(2);
});

test('the line never reaches under a card', async ({ page }) => {
  await openSeeded(page, DAY);
  const karten = tagLayout('2026-10-29').cards;
  const [bx, by, , bh] = karten.find((c) => c.id === 'briefing')!.rect;
  // Senkrecht nach oben auf das Morgenbriefing zu, einrasten, dann mit der Spitze in die Karte hinein.
  await haltenAmEnde(page, [[bx + 100, by + bh + 160], [bx + 101, by + bh + 120], [bx + 100, by + bh + 80]]);
  await pen(page).move(bx + 100, by + bh + 20);
  await pen(page).move(bx + 100, by + bh - 40);
  await pen(page).up(bx + 100, by + bh - 40);
  const s = await einStrich(page);
  expect(s.pts).toHaveLength(2);
  const ende = s.pts[1];
  const darunter = karten.filter(({ rect: [x, y, w, h] }) => ende.x >= x && ende.x <= x + w && ende.y >= y && ende.y <= y + h).map((c) => c.id);
  expect(darunter, `Ende bei ${ende.x}, ${ende.y}`).toEqual([]);
  expect(ende.y).toBeGreaterThan(by + bh);
});

// Das Morgenbriefing liegt als Element über der Seite: Läuft die Spitze hinein, ist die Linie schon an ihm fertig (`entersCard`, Test
// davor). Versteckt (wie in textmarker.spec.ts) fängt es nichts mehr ab, sein Rechteck bleibt aber ein Rechteck ohne Tinte. So kommt
// die Linie bis zum Schnitt an der Karte der Seite (`bisZurKarte`).
const [BX, BY, , BH] = tagLayout('2026-10-29').cards.find((c) => c.id === 'briefing')!.rect;
const UNTEN = BY + BH; // unterer Rand der Karte

/** Versteckt das Morgenbriefing, setzt wie im Test davor darunter an, zieht senkrecht nach oben auf die Karte zu und hält. */
async function unterVersteckterKarteEinrasten(page: Page): Promise<void> {
  await page.addStyleTag({ content: 'section.briefing { visibility: hidden !important; }' });
  await haltenAmEnde(page, [[BX + 100, UNTEN + 160], [BX + 101, UNTEN + 120], [BX + 100, UNTEN + 80]]);
}

/** Ein Strich mit zwei Punkten: Das Ende liegt senkrecht über dem Anfang, von unten kommend eine halbe Einheit vor dem Rand der Karte. */
async function expectVorDerKarte(page: Page): Promise<void> {
  const s = await einStrich(page);
  expect(s.pts).toHaveLength(2);
  expectAt(s.pts[0], [BX + 100, UNTEN + 160], 'Anfang');
  expect(s.pts[1].x, 'Ende: x').toBe(s.pts[0].x);
  expect(s.pts[1].y, 'Ende: y').toBeCloseTo(UNTEN + 0.5, 2);
}

test('a tip inside a hidden card ends the line half a unit before its edge', async ({ page }) => {
  await openSeeded(page, DAY);
  await unterVersteckterKarteEinrasten(page);
  await pen(page).move(BX + 100, UNTEN + 20);
  await pen(page).move(BX + 100, UNTEN - 40); // in der Karte
  await pen(page).up(BX + 100, UNTEN - 40);
  await expectVorDerKarte(page);
});

test('a tip behind a hidden card ends the line half a unit before the card', async ({ page }) => {
  await openSeeded(page, DAY);
  await unterVersteckterKarteEinrasten(page);
  // Über die Karte hinweg bis in den Kopf der Seite darüber: Die Verbindung kreuzt die ganze Karte, dahinter entsteht nichts.
  await pen(page).move(BX + 100, UNTEN + 20);
  await pen(page).move(BX + 100, BY + BH / 2);
  await pen(page).move(BX + 100, BY - 40);
  await pen(page).up(BX + 100, BY - 40);
  await expectVorDerKarte(page);
});

test('cancelled by the system after snapping, the line is set', async ({ page }) => {
  await openSeeded(page, DAY);
  await haltenAmEnde(page, WACKLIG);
  await pen(page).cancel(500, 1010);
  expect((await einStrich(page)).pts).toHaveLength(2);
});

test('a waiting hold never straightens the next stroke', async ({ page }) => {
  await openSeeded(page, DAY);
  const p = pen(page);
  await p.stroke(WACKLIG, { lift: false });
  await page.waitForTimeout(KURZ_MS);
  await p.up(500, 1010);
  // Gleich danach ein zweiter, ebenso gerader Strich, ganz gezogen: Das Warten des ersten darf ihn nicht treffen.
  await p.stroke([[200, 1100], [260, 1104], [320, 1097], [380, 1103], [440, 1099], [500, 1110]]);
  await page.waitForTimeout(HALTEN_MS);
  const strokes = await currentStrokes(page);
  expect(strokes).toHaveLength(2);
  for (const s of strokes) expect(s.pts.length).toBeGreaterThan(2);
});

test('with the switch off, holding changes nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
  await page.getByRole('group', { name: 'Gerade Linien' }).getByRole('radio', { name: 'aus', exact: true }).check();
  await page.getByRole('link', { name: 'Tag', exact: true }).click();
  await expect.poll(() => page.evaluate(() => typeof window.__notizbuch)).toBe('object');
  await haltenAmEnde(page, WACKLIG);
  await pen(page).up(500, 1010);
  expect((await einStrich(page)).pts.length).toBeGreaterThan(2);
});
