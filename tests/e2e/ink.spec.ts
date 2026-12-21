import { expect, test as base, type Page } from '@playwright/test';
import { serializePage } from '../../src/ink/svg';
import type { Stroke } from '../../src/ink/types';
import { bringToForeground, lastHead, networkBack, openSeeded, queued, savedSettings, sendToBackground } from './helpers/app';
import { centerOf, inkNear, mouse, palm, pen, pinch, touch, twoFingerTap, viewOf, wheel } from './helpers/pointer';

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
const NEXT_DAY = '#/tag/2026-10-30';
const TAG = '07 Anhänge/Notizbuch/2026/2026-10-29 Tag.svg';
const QUICK = '[data-testid="quick-switch"]';
const UNREADABLE = 'Diese Seite lässt sich nicht lesen und wird nicht verändert.';
const NOT_LOADED = 'Diese Seite konnte nicht geladen werden. Neuer Versuch, sobald das Netz da ist.';
/** Ein Strich im unteren Teil der Seite. */
const LINE: [number, number][] = [
  [200, 1000],
  [260, 1020],
  [320, 1000],
];
/** Wie `LINE`, endet aber tiefer: Ein Finger verschiebt die Seite damit sichtbar (bei normaler Größe nur auf und ab). */
const DOWNHILL: [number, number][] = [
  [200, 1000],
  [260, 1040],
  [320, 1080],
];
const BROKEN = '<svg xmlns="http://www.w3.org/2000/svg" data-notizbuch="1"';
/** So beginnt jeder Strich in einer Datei. Der Hintergrund der Seite hat auch <path>-Elemente (die Linien), aber keine mit `data-id`. */
const STROKE = '<path data-id=';

const currentStrokes = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes);
const strokeCount = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes.length);
const strokeIds = async (page: Page) => (await currentStrokes(page)).map((s) => s.id);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Stift und Handballen: Finger gelten erst 250 ms nach dem Abheben des Stifts wieder. */
const afterPalmWindow = (page: Page) => page.waitForTimeout(300);

function stroke(id: string, t: number, y: number): Stroke {
  return {
    id,
    tool: 'kugel',
    color: 'schwarz',
    widthMm: 0.2,
    t,
    w: 1.2,
    pts: [
      { x: 100, y, w: 1.2 },
      { x: 160, y: y + 20, w: 1.2 },
    ],
  };
}

function pageWith(...strokes: Stroke[]): string {
  return serializePage({ kind: 'tag', key: '2026-10-29', meta: {}, strokes }, [], '');
}

// ---------- Stift ----------

test('pen draws a stroke', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke(LINE);
  await expect.poll(() => strokeCount(page)).toBe(1);
  const [s] = await currentStrokes(page);
  expect(s).toMatchObject({ tool: 'kugel', color: 'schwarz', widthMm: 0.2 });
  expect(s.pts).toHaveLength(3);
  expect(await page.evaluate(() => window.__notizbuch.currentPage())).toMatchObject({ kind: 'tag', key: '2026-10-29' });
  // Das Ergebnis steht auch auf dem Bildschirm: am Anfang des Strichs ist Tinte, sonst nirgends.
  expect(await inkNear(page, [200, 1000], 4)).toBeGreaterThan(0);
  expect(await inkNear(page, [600, 300], 4)).toBe(0);
});

test('toolbar sets color and width', async ({ page }) => {
  await openSeeded(page, DAY);
  await button(page, 'Rot (offen)').click();
  await button(page, 'Breit (0,4 mm)').click();
  await pen(page).stroke(LINE);
  await expect.poll(() => strokeCount(page)).toBe(1);
  expect((await currentStrokes(page))[0]).toMatchObject({ color: 'rot', widthMm: 0.4 });

  // Beim Radierer stehen statt Farben und Breiten seine Größen und Arten da. Zurück beim Stift sind die Farben wieder da.
  await button(page, 'Radierer').click();
  await expect(button(page, 'Blau')).toHaveCount(0);
  await expect(button(page, 'Radierer mittel')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Kugelschreiber').click();
  await button(page, 'Blau').click();
  await expect(button(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Radierer')).toHaveAttribute('aria-pressed', 'false');
});

test('touch does not draw', async ({ page }) => {
  await openSeeded(page, DAY);
  const before = await viewOf(page);
  await touch(page).stroke(DOWNHILL);
  expect(await strokeCount(page)).toBe(0);
  // Der Finger war nicht wirkungslos, er hat die Seite verschoben.
  expect((await viewOf(page)).y).not.toBeCloseTo(before.y, 0);
  expect(await queued(page)).toEqual({});
});

test('mouse does not draw on the iPad either', async ({ page }) => {
  await openSeeded(page, DAY);
  const before = await viewOf(page);
  await mouse(page).stroke(DOWNHILL);
  expect(await strokeCount(page)).toBe(0);
  expect((await viewOf(page)).y).not.toBeCloseTo(before.y, 0);
});

test('readOnly mouse never draws', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { device: 'Firmen-PC' });
  const before = await viewOf(page);
  await mouse(page).stroke(DOWNHILL);
  await pen(page).stroke(LINE);
  expect(await strokeCount(page)).toBe(0);
  // Die Maus verschiebt die Seite hier nicht, sie zieht einen Rahmen (siehe rahmen-pc.spec.ts). Werkzeuge gibt es nicht.
  expect(await viewOf(page)).toEqual(before);
  await expect(button(page, 'Radierer')).toHaveCount(0);
  await expect(page.getByTestId('quick-switch')).toHaveCount(0);
  // Ein Strich wird schon im Ereignis des Stifts gespeichert: Was die Warteschlange jetzt nicht hat, kommt auch nicht mehr.
  expect(await queued(page)).toEqual({});
  await sendToBackground(page);
  expect(repo.puts).toEqual([]);
});

test('touch is ignored while the pen is down', async ({ page }) => {
  await openSeeded(page, DAY);
  const p = pen(page);
  await p.down(200, 1000);
  await p.move(260, 1020);
  const before = await viewOf(page);
  // Die Hand liegt neben dem Stift auf dem Bildschirm.
  await touch(page).stroke([
    [600, 800],
    [500, 700],
  ]);
  expect(await viewOf(page)).toEqual(before);
  await p.up(260, 1020);
  await expect.poll(() => strokeCount(page)).toBe(1);
});

// ---------- Finger und Maus: Ansicht ----------

test('at normal size a finger drag moves the page only up and down, two fingers zoom', async ({ page }) => {
  await openSeeded(page, DAY);
  const start = await viewOf(page);

  await touch(page).stroke([
    [600, 800],
    [500, 700],
  ]);
  const panned = await viewOf(page);
  expect(panned.x).toBeCloseTo(start.x, 0); // waagrecht bleibt die Seite stehen
  expect(panned.y - start.y).toBeCloseTo(-100 * start.scale, 0);
  expect(panned.scale).toBeCloseTo(start.scale, 5);

  // Zwei Finger ziehen auseinander: doppelt so weit, doppelter Maßstab, und der Punkt zwischen ihnen bleibt stehen.
  const middle = await page.evaluate(() => window.__notizbuch.toClient(600, 800));
  await pinch(
    page,
    [
      [500, 800],
      [700, 800],
    ],
    [
      [400, 800],
      [800, 800],
    ],
  );
  const zoomed = await viewOf(page);
  expect(zoomed.scale / panned.scale).toBeCloseTo(2, 2);
  const after = await page.evaluate(() => window.__notizbuch.toClient(600, 800));
  expect(after.x).toBeCloseTo(middle.x, 0);
  expect(after.y).toBeCloseTo(middle.y, 0);
  expect(await strokeCount(page)).toBe(0);
});

test('zoomed in, a finger drag also moves the page sideways, but only up to its edge', async ({ page }) => {
  await openSeeded(page, DAY);
  const surface = (await page.locator('canvas[data-layer="live"]').boundingBox())!;
  await pinch(
    page,
    [
      [500, 800],
      [700, 800],
    ],
    [
      [400, 800],
      [800, 800],
    ],
  );
  const zoomed = await viewOf(page);
  await touch(page).stroke([
    [600, 800],
    [500, 700],
  ]);
  const panned = await viewOf(page);
  expect(panned.x - zoomed.x).toBeCloseTo(-100 * zoomed.scale, 0);
  expect(panned.y - zoomed.y).toBeCloseTo(-100 * zoomed.scale, 0);

  // Weit nach rechts gezogen: Der linke Seitenrand bleibt 16 Punkte vom Rand der Fläche entfernt.
  await touch(page).stroke([
    [300, 800],
    [1100, 800],
  ]);
  expect((await viewOf(page)).x).toBeCloseTo(surface.x + 16, 0);
  // Weit nach links gezogen: ebenso der rechte Seitenrand.
  await touch(page).stroke([
    [1100, 800],
    [100, 800],
  ]);
  const right = await page.evaluate(() => window.__notizbuch.toClient(1192, 0));
  expect(right.x).toBeCloseTo(surface.x + surface.width - 16, 0);
});

test('a wide contact does not move the page, a finger does', async ({ page }) => {
  await openSeeded(page, DAY);
  const start = await viewOf(page);
  await palm(page).stroke([
    [600, 800],
    [500, 700],
  ]);
  expect(await viewOf(page)).toEqual(start);
  await touch(page).stroke([
    [600, 800],
    [500, 700],
  ]);
  expect((await viewOf(page)).y).not.toBeCloseTo(start.y, 0);
});

test('mouse drag pans, wheel scrolls, ctrl wheel zooms', async ({ page }) => {
  await openSeeded(page, DAY);
  const start = await viewOf(page);

  await mouse(page).stroke([
    [600, 800],
    [550, 750],
  ]);
  const dragged = await viewOf(page);
  expect(dragged.x).toBeCloseTo(start.x, 0); // bei normaler Größe nur auf und ab
  expect(dragged.y - start.y).toBeCloseTo(-50 * start.scale, 0);

  await wheel(page, [600, 800], { dy: 120 });
  const scrolled = await viewOf(page);
  expect(scrolled.y - dragged.y).toBeCloseTo(-120, 0);
  expect(scrolled.x).toBeCloseTo(dragged.x, 0);

  const under = await page.evaluate(() => window.__notizbuch.toClient(600, 800));
  const cursor = await wheel(page, [600, 800], { dy: -200, ctrl: true });
  const zoomed = await viewOf(page);
  const factor = zoomed.scale / scrolled.scale;
  expect(factor).toBeCloseTo(Math.exp(0.5), 2);
  // Der Ort unter dem Zeiger bleibt stehen, alles andere wächst von ihm weg.
  const after = await page.evaluate(() => window.__notizbuch.toClient(600, 800));
  expect(after.x).toBeCloseTo(cursor.x + (under.x - cursor.x) * factor, 0);
  expect(after.y).toBeCloseTo(cursor.y + (under.y - cursor.y) * factor, 0);
});

test('zoom stays between the normal size and 10 times it', async ({ page }) => {
  await openSeeded(page, DAY);
  // Die Seite füllt die Breite des Bildschirms bis auf 16 px Rand: so viele Bildschirmpunkte je Seiteneinheit.
  const fit = (1200 - 32) / 1192;
  await wheel(page, [600, 800], { dy: -100_000, ctrl: true });
  expect((await viewOf(page)).scale).toBeCloseTo(fit * 10, 3);
  await wheel(page, [600, 800], { dy: 100_000, ctrl: true });
  expect((await viewOf(page)).scale).toBeCloseTo(fit, 3);
});

test('two fingers pinched together at normal size do not make the page smaller', async ({ page }) => {
  await openSeeded(page, DAY);
  const start = await viewOf(page);
  await pinch(
    page,
    [
      [300, 800],
      [900, 800],
    ],
    [
      [550, 800],
      [650, 800],
    ],
  );
  const after = await viewOf(page);
  expect(after.scale).toBeCloseTo(start.scale, 5);
  expect(after.x).toBeCloseTo(start.x, 0); // und sie bleibt waagrecht in der Mitte
});

test('a page with many points keeps its ink while a finger moves it and afterwards', async ({ page }) => {
  // 9000 Punkte: Über 8000 zeigt eine Geste nur ein Bild der Seite und zeichnet erst am Ende scharf neu.
  const strokes = Array.from({ length: 90 }, (_, i): Stroke => ({
    id: `s${i}`,
    tool: 'kugel',
    color: 'schwarz',
    widthMm: 0.2,
    t: 1000 + i,
    w: 1.2,
    pts: Array.from({ length: 100 }, (_, j) => ({ x: 100 + j * 8, y: 100 + i * 14 + (j % 2) * 3, w: 1.2 })),
  }));
  await openSeeded(page, DAY, { files: { [TAG]: pageWith(...strokes) } });
  expect(await strokeCount(page)).toBe(90);
  const frame = () => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const row: [number, number] = [300, 100 + 40 * 14];
  expect(await inkNear(page, row, 8)).toBeGreaterThan(0);

  const finger = touch(page);
  await finger.down(600, 800);
  await finger.move(600, 900);
  await frame();
  // Mitten in der Geste: Die Seite ist 100 Seiteneinheiten tiefer gerutscht, die Tinte mit ihr.
  expect(await inkNear(page, [300, 100 + 40 * 14 + 100], 8)).toBeGreaterThan(0);
  await finger.up(600, 900);
  await frame();
  expect(await inkNear(page, [300, 100 + 40 * 14 + 100], 8)).toBeGreaterThan(0);
  expect(await strokeCount(page)).toBe(90);
});

// ---------- Rückgängig, Radierer ----------

test('two-finger tap undoes', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke(LINE);
  await expect.poll(() => strokeCount(page)).toBe(1);
  await afterPalmWindow(page);
  const before = await viewOf(page);
  await twoFingerTap(page, [400, 800], [500, 800]);
  expect(await strokeCount(page)).toBe(0);
  expect(await viewOf(page)).toEqual(before);
  await expect(button(page, 'Wiederholen')).toBeEnabled();
});

test('eraser removes the stroke', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke(LINE);
  // Unter den Karten (bis y = 630) schreibt der Stift nicht: Der zweite Strich liegt im Feld darunter.
  await pen(page).stroke([
    [200, 700],
    [320, 700],
  ]);
  await expect.poll(() => strokeCount(page)).toBe(2);
  await button(page, 'Radierer').click();
  await expect(button(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
  // Quer über die untere Linie, die obere bleibt stehen.
  await pen(page).stroke([
    [260, 960],
    [260, 1060],
  ]);
  expect(await strokeCount(page)).toBe(1);
  expect((await currentStrokes(page))[0].pts[0].y).toBeCloseTo(700, 0);
  // Das Bild folgt im nächsten Bildwechsel.
  await expect.poll(() => inkNear(page, [200, 1000], 4)).toBe(0);
  expect(await inkNear(page, [200, 700], 4)).toBeGreaterThan(0);
});

test('undo brings back erased strokes in their place', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke([
    [200, 700],
    [320, 700],
  ]);
  await pen(page).stroke(LINE);
  const [first, second] = await strokeIds(page);
  await button(page, 'Radierer').click();
  await pen(page).stroke([
    [260, 660],
    [260, 740],
  ]);
  expect(await strokeIds(page)).toEqual([second]);

  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual([first, second]);
  await button(page, 'Wiederholen').click();
  expect(await strokeIds(page)).toEqual([second]);
  await button(page, 'Rückgängig').click();
  await button(page, 'Rückgängig').click(); // nimmt den zweiten Strich selbst zurück
  expect(await strokeIds(page)).toEqual([first]);
  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual([]);
  await expect(button(page, 'Rückgängig')).toBeDisabled();
});

test('an erase goes on when a change from another device replaces the page', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: pageWith(stroke('a', 1000, 300)) } });
  expect(await strokeIds(page)).toEqual(['a']);
  await expect.poll(() => lastHead(page)).not.toBeNull();

  await button(page, 'Radierer').click();
  const eraser = pen(page);
  await eraser.down(130, 310); // mitten auf dem Strich 'a'
  expect(await strokeIds(page)).toEqual([]);

  // Ein anderes Gerät ergänzt 'b'. Die Seite wird ersetzt, während der Stift noch auf dem Bildschirm liegt.
  repo.commit(TAG, pageWith(stroke('a', 1000, 300), stroke('b', 500, 500)));
  await bringToForeground(page);
  await expect.poll(() => strokeIds(page)).toContain('b');
  expect(await strokeIds(page)).toEqual(['b']); // 'a' ist bis hierhin radiert und bleibt es

  await eraser.move(130, 510); // der Stift radiert weiter und trifft 'b'
  await eraser.up(130, 510);
  expect(await strokeIds(page)).toEqual([]);
  await expect.poll(async () => (await queued(page))[TAG]).toBeDefined();
  const saved = (await queued(page))[TAG];
  expect(saved).not.toContain('data-id="a"');
  expect(saved).not.toContain('data-id="b"');

  // Rückgängig bringt beide zurück, an ihre Plätze.
  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual(['b', 'a']);
});

// ---------- Schnellwechsel ----------

test('quick switch toggles eraser with pen tap', async ({ page }) => {
  await openSeeded(page, DAY);
  const eraser = button(page, 'Radierer');
  await pen(page).stroke(LINE);
  await pen(page).tapOn(QUICK);
  await expect(eraser).toHaveAttribute('aria-pressed', 'true');
  await pen(page).stroke([
    [260, 960],
    [260, 1060],
  ]);
  expect(await strokeCount(page)).toBe(0);
  await pen(page).tapOn(QUICK);
  await expect(eraser).toHaveAttribute('aria-pressed', 'false');
  await expect(button(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
});

test('quick switch ignores finger taps and moves with a finger', async ({ page }) => {
  await openSeeded(page, DAY);
  const quick = page.getByTestId('quick-switch');
  await touch(page).tapOn(QUICK);
  await expect(button(page, 'Radierer')).toHaveAttribute('aria-pressed', 'false');

  const before = (await quick.boundingBox())!;
  await touch(page).dragOn(QUICK, -300, -200);
  const after = (await quick.boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(-300, 0);
  expect(after.y - before.y).toBeCloseTo(-200, 0);
  await expect(button(page, 'Radierer')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await savedSettings(page))?.quickSwitchPos).toBeDefined();

  // Nach dem Neuladen liegt der Knopf noch dort.
  await page.reload();
  await page.waitForFunction(() => 'currentPage' in (window.__notizbuch ?? {}));
  const reloaded = (await quick.boundingBox())!;
  expect(reloaded.x).toBeCloseTo(after.x, 0);
  expect(reloaded.y).toBeCloseTo(after.y, 0);
});

test('quick switch is not moved by a hand that rests on it while the pen is down', async ({ page }) => {
  await openSeeded(page, DAY);
  const quick = page.getByTestId('quick-switch');
  const rest = (await quick.boundingBox())!;
  const writer = pen(page);
  await writer.down(200, 1000);
  await writer.move(260, 1020);
  await touch(page).dragOn(QUICK, -300, -200);
  await writer.up(260, 1020);
  expect(await quick.boundingBox()).toEqual(rest);
  expect((await savedSettings(page))?.quickSwitchPos).toBeUndefined();

  // Die Sperre gilt nur für den Moment des Schreibens: Nach der Pause lässt sich der Knopf wieder schieben.
  await afterPalmWindow(page);
  await touch(page).dragOn(QUICK, -300, -200);
  expect(((await quick.boundingBox())!).x - rest.x).toBeCloseTo(-300, 0);
});

test('quick switch is not moved by a wide contact', async ({ page }) => {
  await openSeeded(page, DAY);
  const quick = page.getByTestId('quick-switch');
  const rest = (await quick.boundingBox())!;
  await palm(page).dragOn(QUICK, -300, -200);
  expect(await quick.boundingBox()).toEqual(rest);
  expect((await savedSettings(page))?.quickSwitchPos).toBeUndefined();

  await touch(page).dragOn(QUICK, -300, -200);
  expect(((await quick.boundingBox())!).x - rest.x).toBeCloseTo(-300, 0);
});

test('a finger drag of the quick switch is taken back when the pen comes down', async ({ page }) => {
  await openSeeded(page, DAY);
  const quick = page.getByTestId('quick-switch');
  const rest = (await quick.boundingBox())!;
  const centre = await centerOf(page, QUICK);
  const hand = touch(page);
  await hand.downOn(QUICK, centre.x, centre.y);
  await hand.moveOn(QUICK, centre.x - 100, centre.y - 100);
  expect(((await quick.boundingBox())!).x - rest.x).toBeCloseTo(-100, 0); // der Knopf folgt dem Finger

  // Jetzt schreibt jemand: Der Finger war die Hand. Der Knopf geht zurück und bleibt es.
  const writer = pen(page);
  await writer.down(200, 1000);
  await hand.moveOn(QUICK, centre.x - 300, centre.y - 200);
  expect(await quick.boundingBox()).toEqual(rest);
  await hand.upOn(QUICK, centre.x - 300, centre.y - 200);
  await writer.up(200, 1000);
  expect(await quick.boundingBox()).toEqual(rest);
  expect((await savedSettings(page))?.quickSwitchPos).toBeUndefined();
});

test('a cancelled finger drag puts the quick switch back and saves nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  const quick = page.getByTestId('quick-switch');
  const rest = (await quick.boundingBox())!;
  await touch(page).dragOn(QUICK, -300, -200, { cancel: true });
  expect(await quick.boundingBox()).toEqual(rest);
  expect((await savedSettings(page))?.quickSwitchPos).toBeUndefined();
});

test('the pen on the quick switch holds off fingers on the page for the moment', async ({ page }) => {
  await openSeeded(page, DAY);
  const centre = await centerOf(page, QUICK);
  const before = await viewOf(page);
  const writer = pen(page);
  await writer.downOn(QUICK, centre.x, centre.y); // der Stift liegt auf dem Knopf, die Hand daneben auf der Seite
  await touch(page).stroke([
    [600, 800],
    [500, 700],
  ]);
  expect(await viewOf(page)).toEqual(before);
  await writer.upOn(QUICK, centre.x, centre.y); // das Tippen wechselt das Werkzeug
  await expect(button(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');

  await afterPalmWindow(page);
  await touch(page).stroke([
    [600, 800],
    [500, 700],
  ]);
  expect((await viewOf(page)).y).not.toBeCloseTo(before.y, 0);
});

// ---------- Speichern ----------

test('strokes persist across reload before sync', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { offline: true });
  await pen(page).stroke(LINE);
  await expect.poll(async () => Object.keys(await queued(page))).toEqual([TAG]);

  await page.reload();
  await page.waitForFunction(() => 'currentPage' in (window.__notizbuch ?? {}));
  await expect.poll(() => strokeCount(page)).toBe(1);
  await expect.poll(() => inkNear(page, [200, 1000], 4)).toBeGreaterThan(0);
  await expect(page.getByTestId('status')).toHaveText('Wartet auf Netz · 1 Änderung');
  expect(repo.puts).toEqual([]);
});

test('a finished stroke is queued at once, undo and redo are written too', async ({ page }) => {
  await openSeeded(page, DAY);
  const queuedText = async () => (await queued(page))[TAG] ?? '';
  await pen(page).stroke(LINE);
  await expect.poll(queuedText).toContain(STROKE);

  await button(page, 'Rückgängig').click();
  await expect.poll(queuedText).not.toContain(STROKE);
  await button(page, 'Wiederholen').click();
  await expect.poll(queuedText).toContain(STROKE);
});

test('a stroke is uploaded when the app goes to the background', async ({ page }) => {
  const repo = await openSeeded(page, DAY);
  await pen(page).stroke(LINE);
  await expect.poll(async () => Object.keys(await queued(page))).toEqual([TAG]);
  await sendToBackground(page);
  await expect.poll(() => repo.puts.length).toBe(1);
  const [put] = repo.puts;
  expect(put.path).toBe(TAG);
  expect(put.message).toBe('Notizbuch: 2026-10-29 Tag.svg (iPad)');
  expect(put.text).toContain('data-seite="tag"');
  expect(put.text).toContain('data-schluessel="2026-10-29"');
  expect(put.text).toContain(STROKE);
  await expect(page.getByTestId('status')).toHaveText('Gesichert');
});

test('unreadable page stays unchanged', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: BROKEN } });
  await expect(page.getByText(UNREADABLE)).toBeVisible();
  await expect(button(page, 'Radierer')).toHaveCount(0);
  await pen(page).stroke(LINE);
  expect(await strokeCount(page)).toBe(0);
  expect(await queued(page)).toEqual({});
  await sendToBackground(page);
  expect(repo.puts).toEqual([]);
  expect(repo.read(TAG)).toBe(BROKEN);
});

test('a change from another device shows up and the next stroke keeps it', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: pageWith(stroke('a', 1000, 300)) } });
  expect(await strokeIds(page)).toEqual(['a']);
  // Die Abfrage nach fremden Änderungen merkt sich beim ersten Mal nur den Stand.
  await expect.poll(() => lastHead(page)).not.toBeNull();

  // Ein anderes Gerät hat einen Strich ergänzt, der früher begonnen wurde als der erste. In der Datei steht er hinten,
  // aber die Reihenfolge der Seite folgt der Zeit.
  repo.commit(TAG, pageWith(stroke('a', 1000, 300), stroke('b', 500, 400)));
  await bringToForeground(page);
  await expect.poll(() => strokeIds(page)).toEqual(['b', 'a']);

  await pen(page).stroke(LINE);
  await sendToBackground(page);
  await expect.poll(() => repo.puts.length).toBe(1);
  expect(repo.puts[0].text).toContain('data-id="a"');
  expect(repo.puts[0].text).toContain('data-id="b"');
  expect(repo.puts[0].text.match(/<path data-id=/g)).toHaveLength(3);
  expect(repo.unhandled).toEqual([]);
});

test('a page that another device breaks is locked and never written', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: pageWith(stroke('a', 1000, 300)) } });
  expect(await strokeIds(page)).toEqual(['a']);
  await expect.poll(() => lastHead(page)).not.toBeNull();

  repo.commit(TAG, BROKEN);
  await bringToForeground(page);
  await expect(page.getByText(UNREADABLE)).toBeVisible();
  await expect(button(page, 'Radierer')).toHaveCount(0);
  await expect(page.getByTestId('quick-switch')).toHaveCount(0);

  await pen(page).stroke(LINE);
  expect(await strokeIds(page)).toEqual(['a']);
  expect(await queued(page)).toEqual({});
  await sendToBackground(page);
  expect(repo.puts).toEqual([]);
  expect(repo.read(TAG)).toBe(BROKEN);
});

const leaveFor = (page: Page, hash: string) =>
  page.evaluate((next) => {
    window.location.hash = next;
  }, hash);
const waitForPageOf = (page: Page, key: string) =>
  page.waitForFunction((day) => window.__notizbuch?.currentPage?.().key === day, key);

test('leaving the page in the middle of a stroke keeps the stroke', async ({ page }) => {
  const repo = await openSeeded(page, DAY);
  const writer = pen(page);
  await writer.down(200, 1000);
  await writer.move(260, 1020);
  await writer.move(320, 1000);
  await leaveFor(page, NEXT_DAY); // der Stift liegt noch auf dem Bildschirm
  await waitForPageOf(page, '2026-10-30');
  // Der Strich ist gespeichert. Hoch geht er, sobald die App in den Hintergrund geht: Dann ist er auf GitHub (im Mock).
  await expect.poll(async () => (await queued(page))[TAG] ?? '').toContain(STROKE);
  await sendToBackground(page);
  await expect.poll(() => repo.puts.length).toBe(1);
  expect(repo.puts[0].path).toBe(TAG);
  expect(repo.puts[0].text).toContain(STROKE);
  expect(await strokeCount(page)).toBe(0);

  await leaveFor(page, DAY);
  await waitForPageOf(page, '2026-10-29');
  await expect.poll(() => strokeCount(page)).toBe(1);
});

test('leaving the page in the middle of an erase keeps the erase', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: pageWith(stroke('a', 1000, 300)) } });
  await expect.poll(() => lastHead(page)).not.toBeNull();
  await button(page, 'Radierer').click();
  await pen(page).down(130, 310); // der Radierer hat den Strich 'a' schon weggenommen, der Stift liegt noch auf
  expect(await strokeIds(page)).toEqual([]);
  await leaveFor(page, NEXT_DAY);
  await waitForPageOf(page, '2026-10-30');
  await expect.poll(async () => Object.keys(await queued(page))).toEqual([TAG]); // gespeichert, hoch geht es im Hintergrund
  await sendToBackground(page);
  await expect.poll(() => repo.puts.length).toBe(1);
  expect(repo.puts[0].path).toBe(TAG);
  expect(repo.puts[0].text).not.toContain('data-id="a"');

  await leaveFor(page, DAY);
  await waitForPageOf(page, '2026-10-29');
  await expect.poll(() => strokeCount(page)).toBe(0);
});

test('fingers work again on the next page when the pen was still down as the page was left', async ({ page }) => {
  await openSeeded(page, DAY);
  const writer = pen(page);
  await writer.down(200, 1000);
  await writer.move(260, 1020);
  await leaveFor(page, NEXT_DAY); // der Stift hebt auf der alten Fläche nie mehr ab
  await waitForPageOf(page, '2026-10-30');
  await afterPalmWindow(page);
  const before = await viewOf(page);
  await touch(page).stroke([
    [600, 800],
    [500, 700],
  ]);
  expect((await viewOf(page)).y).not.toBeCloseTo(before.y, 0);
});

test('a stroke in progress is dropped when the page gets locked', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: pageWith(stroke('a', 1000, 300)) } });
  await expect.poll(() => lastHead(page)).not.toBeNull();
  const writer = pen(page);
  await writer.down(200, 1000);
  await writer.move(260, 1020); // der Strich entsteht

  repo.commit(TAG, BROKEN); // ein anderes Gerät macht die Seite kaputt
  await bringToForeground(page);
  await expect(page.getByText(UNREADABLE)).toBeVisible();
  await writer.move(320, 1000);
  await writer.up(320, 1000);
  // Der Strich wäre nie gespeichert worden, also bleibt er auch nicht stehen.
  expect(await strokeIds(page)).toEqual(['a']);
  expect(await queued(page)).toEqual({});
});

test('an erase in progress is undone when the page gets locked', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: pageWith(stroke('a', 1000, 300)) } });
  await expect.poll(() => lastHead(page)).not.toBeNull();
  await button(page, 'Radierer').click();
  const eraser = pen(page);
  await eraser.down(130, 310);
  expect(await strokeIds(page)).toEqual([]);

  repo.commit(TAG, BROKEN);
  await bringToForeground(page);
  await expect(page.getByText(UNREADABLE)).toBeVisible();
  expect(await strokeIds(page)).toEqual(['a']); // radiert und nie gespeichert: Der Strich steht wieder da
  await eraser.up(130, 310);
  expect(await strokeIds(page)).toEqual(['a']);
  expect(await queued(page)).toEqual({});
});

test('leaving a page releases the memory of its canvases', async ({ page }) => {
  await openSeeded(page, DAY);
  type Held = { __held: HTMLCanvasElement[] };
  await page.evaluate(() => {
    (window as unknown as Held).__held = [...document.querySelectorAll('canvas')];
  });
  const state = () =>
    page.evaluate(() => (window as unknown as Held).__held.map((c) => ({ attached: c.isConnected, empty: c.width === 0 && c.height === 0 })));
  expect(await state()).toEqual(Array.from({ length: 3 }, () => ({ attached: true, empty: false })));

  await leaveFor(page, NEXT_DAY);
  await waitForPageOf(page, '2026-10-30');
  // Safari hält den Speicher einer Zeichenfläche, bis sie auf Größe 0 gesetzt wird; ein Tagwechsel soll nichts anhäufen.
  expect(await state()).toEqual(Array.from({ length: 3 }, () => ({ attached: false, empty: true })));
});

test('a page that could not be loaded is loaded again when the network is back', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: pageWith(stroke('a', 1000, 300)) }, failReads: true });
  await expect(page.getByText(NOT_LOADED)).toBeVisible();
  await expect(button(page, 'Radierer')).toHaveCount(0);
  await expect(page.getByTestId('quick-switch')).toHaveCount(0);
  await pen(page).stroke(LINE);
  expect(await strokeCount(page)).toBe(0);
  expect(await queued(page)).toEqual({});

  repo.failReads = false;
  await networkBack(page);
  await expect.poll(() => strokeIds(page)).toEqual(['a']);
  await expect(page.getByText(NOT_LOADED)).toHaveCount(0);
  await expect(button(page, 'Radierer')).toBeVisible();
  await pen(page).stroke(LINE);
  await expect.poll(() => strokeCount(page)).toBe(2);
});

test('a page that could not be loaded is loaded again when the app comes back to the front', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { files: { [TAG]: pageWith(stroke('a', 1000, 300)) }, failReads: true });
  await expect(page.getByText(NOT_LOADED)).toBeVisible();
  await sendToBackground(page);
  await bringToForeground(page);
  await expect(page.getByText(NOT_LOADED)).toBeVisible(); // GitHub macht noch Ärger: weiter warten

  repo.failReads = false;
  await sendToBackground(page);
  await bringToForeground(page);
  await expect.poll(() => strokeIds(page)).toEqual(['a']);
  await expect(page.getByText(NOT_LOADED)).toHaveCount(0);
});

test('live work per event does not grow with stroke length', async ({ page }) => {
  await openSeeded(page, DAY);
  const pts = Array.from({ length: 600 }, (_, i) => [100 + i * 1.5, 900 + Math.sin(i / 8) * 20] as [number, number]);
  await pen(page).stroke(pts);
  const s = await page.evaluate(() => window.__notizbuch.liveStats());
  expect(s.events).toBeGreaterThan(500);
  expect(s.ptsMax).toBeLessThanOrEqual(10);
});

/**
 * Wie viel Tinte auf den Ebenen liegt, als Summe der Deckung je Bildpunkt (1 heißt: ganz bedeckt). Auf durchsichtigen
 * Ebenen ist das die Deckkraft, auf der Grundebene wie dunkel der Punkt zwischen Papier (#fffefa) und Tinte (#1c1f26) ist.
 */
const inkCover = (page: Page, layers: string[]) =>
  page.evaluate((names) => {
    let n = 0;
    for (const name of names) {
      const c = document.querySelector<HTMLCanvasElement>(`canvas[data-layer="${name}"]`)!;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < d.length; i += 4) {
        if (name === 'grund') n += Math.max(0, Math.min(1, (764 - (d[i] + d[i + 1] + d[i + 2])) / (764 - 97)));
        else n += d[i + 3] / 255;
      }
    }
    return n;
  }, layers);

test('live stroke looks like the committed stroke', async ({ page }) => {
  await openSeeded(page, DAY);
  const before = await inkCover(page, ['grund']);
  const pts = Array.from({ length: 120 }, (_, i) => [150 + i * 3, 1100 + Math.sin(i / 6) * 25] as [number, number]);
  const p = pen(page);
  await p.down(...pts[0]);
  for (const q of pts.slice(1)) await p.move(...q);
  await page.waitForTimeout(60); // Vorhersage ist nach 40 ms wieder weg
  const live = await inkCover(page, ['live', 'vorhersage']);
  await p.up(...pts[pts.length - 1]);
  await expect.poll(() => strokeCount(page)).toBe(1);
  const committed = (await inkCover(page, ['grund'])) - before;
  expect(live).toBeGreaterThan(0);
  expect(Math.abs(live - committed) / committed).toBeLessThanOrEqual(0.15);
});

test('tool survives page change and reload', async ({ page }) => {
  await openSeeded(page, DAY);
  await button(page, 'Rot (offen)').click();
  await button(page, 'Breit (0,4 mm)').click();
  await button(page, 'Radierer').click();
  await button(page, 'Radierer groß').click();
  await button(page, 'Nur Stück').click();
  const eraser = async () => ({
    eraser: await button(page, 'Radierer').getAttribute('aria-pressed'),
    size: await button(page, 'Radierer groß').getAttribute('aria-pressed'),
    mode: await button(page, 'Nur Stück').getAttribute('aria-pressed'),
  });
  const ink = async () => ({
    red: await button(page, 'Rot (offen)').getAttribute('aria-pressed'),
    wide: await button(page, 'Breit (0,4 mm)').getAttribute('aria-pressed'),
  });
  await page.goto(`/notizbuch/${NEXT_DAY}`);
  await expect.poll(eraser).toEqual({ eraser: 'true', size: 'true', mode: 'true' });
  await page.waitForTimeout(600); // gespeichert wird 500 ms nach der letzten Wahl
  await page.reload();
  await expect.poll(eraser).toEqual({ eraser: 'true', size: 'true', mode: 'true' });
  await pen(page).stroke(LINE);
  await page.waitForTimeout(100);
  expect(await strokeCount(page)).toBe(0); // der Radierer schreibt nicht
  await button(page, 'Kugelschreiber').click();
  await expect.poll(ink).toEqual({ red: 'true', wide: 'true' });
});

test('eraser sizes change the hit area', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke([
    [200, 1000],
    [320, 1000],
  ]);
  const { scale } = await viewOf(page);
  const off = 8 / scale; // 8 Bildschirmpunkte neben dem Strich
  await button(page, 'Radierer').click();
  await button(page, 'Radierer klein').click();
  await pen(page).stroke([
    [150, 1000 + off],
    [370, 1000 + off],
  ]);
  expect(await strokeCount(page)).toBe(1);
  await button(page, 'Radierer groß').click();
  await pen(page).stroke([
    [150, 1000 + off],
    [370, 1000 + off],
  ]);
  expect(await strokeCount(page)).toBe(0);
});

test('partial eraser leaves two pieces', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke([
    [200, 1000],
    [320, 1000],
  ]);
  const [orig] = await strokeIds(page);
  await button(page, 'Radierer').click();
  await button(page, 'Nur Stück').click();
  await pen(page).stroke([
    [260, 960],
    [260, 1040],
  ]);
  const after = await currentStrokes(page);
  expect(after).toHaveLength(2);
  expect(after.map((s) => s.id)).not.toContain(orig);
  expect(Math.max(...after[0].pts.map((q) => q.x))).toBeLessThan(260);
  expect(Math.min(...after[1].pts.map((q) => q.x))).toBeGreaterThan(260);
  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual([orig]);
  await button(page, 'Wiederholen').click();
  expect(await strokeCount(page)).toBe(2);
});

// ---------- Kritzeln zum Löschen ----------

const WORD: [number, number][] = [
  [200, 1000],
  [230, 1004],
  [260, 1000],
];
/**
 * Zickzack, n Mal hin und her, `w` breit, über `h` nach unten verteilt. Wie beim echten Stift liegen viele Punkte auf jeder
 * Strecke (alle 4 Einheiten): Mit nur den Ecken glättete die Glättung das Zickzack fast weg.
 */
const zigzag = (n: number, x0: number, y0: number, w: number, h: number): [number, number][] => {
  const corners = Array.from({ length: n * 2 + 1 }, (_, i) => [x0 + (i % 2 ? w : 0), y0 + (i * h) / (n * 2)]);
  const pts: [number, number][] = [[corners[0][0], corners[0][1]]];
  for (let i = 1; i < corners.length; i++) {
    const [ax, ay] = corners[i - 1];
    const [bx, by] = corners[i];
    const k = Math.ceil(Math.hypot(bx - ax, by - ay) / 4);
    for (let j = 1; j <= k; j++) pts.push([ax + ((bx - ax) * j) / k, ay + ((by - ay) * j) / k]);
  }
  return pts;
};
/** Schreibschrift: k Bögen (oder Täler) nebeneinander, je 30 breit und 25 hoch. */
const arches = (k: number, x0: number, y0: number, up: boolean): [number, number][] =>
  Array.from({ length: k * 12 + 1 }, (_, i) => {
    const h = 25 * Math.sin((Math.PI * (i % 12)) / 12);
    return [x0 + (30 * i) / 12, y0 + (up ? 25 - h : h)];
  });

test('scribble over a word erases it', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke(WORD);
  const [word] = await strokeIds(page);
  await pen(page).stroke(zigzag(4, 190, 990, 80, 20));
  expect(await strokeCount(page)).toBe(0);
  await button(page, 'Rückgängig').click();
  expect(await strokeIds(page)).toEqual([word]);
});

test('writing next to text does not erase', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke(WORD);
  await pen(page).stroke(arches(3, 270, 985, true)); // „mmm“
  await pen(page).stroke(arches(3, 370, 985, false)); // „www“
  expect(await strokeCount(page)).toBe(3);
});

test('zigzag over empty paper stays ink', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke(zigzag(4, 190, 1200, 80, 20));
  expect(await strokeCount(page)).toBe(1);
});

test('switch off in settings', async ({ page }) => {
  await openSeeded(page, DAY);
  await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
  await page.getByRole('group', { name: 'Kritzeln löscht' }).getByRole('radio', { name: 'aus', exact: true }).check();
  await page.getByRole('link', { name: 'Tag', exact: true }).click();
  await expect.poll(() => page.evaluate(() => typeof window.__notizbuch)).toBe('object');
  await pen(page).stroke(WORD);
  await pen(page).stroke(zigzag(4, 190, 990, 80, 20));
  expect(await strokeCount(page)).toBe(2);
});

test('a stroke started right after a scribble keeps its end visible', async ({ page }) => {
  await openSeeded(page, DAY);
  await pen(page).stroke(WORD);
  await pen(page).stroke(zigzag(4, 190, 990, 80, 20));
  expect(await strokeCount(page)).toBe(0);
  // Gleich danach an derselben Stelle weiterschreiben und den Stift ruhen lassen.
  const p = pen(page);
  const pts: [number, number][] = [[205, 1000], [215, 1003], [225, 998], [235, 1001], [245, 999]];
  await p.down(...pts[0]);
  for (const q of pts.slice(1)) await p.move(...q);
  await page.waitForTimeout(60); // die Vorhersage ist weg, das Endstück steht
  const now = await inkCover(page, ['live', 'vorhersage']);
  await page.waitForTimeout(400); // länger als der Hinweis auf das Löschen
  const later = await inkCover(page, ['live', 'vorhersage']);
  await p.up(...pts[pts.length - 1]);
  expect(later).toBeGreaterThanOrEqual(now * 0.95);
});

// ---------- Messung ----------

/** Ein Strich mit 12 Bewegungen im Abstand von etwa 20 ms, damit Bilder vergehen. */
async function slowStroke(page: Page): Promise<void> {
  const p = pen(page);
  await p.down(200, 1000);
  for (let i = 1; i <= 12; i++) {
    await p.move(200 + i * 10, 1000 + (i % 2) * 6);
    await page.waitForTimeout(20);
  }
  await p.up(320, 1000);
}

test('ohne Messung zählt die Seite beim Schreiben nichts mit', async ({ page }) => {
  await openSeeded(page, DAY, { device: 'iPad' });
  await slowStroke(page);
  // Geschrieben wurde (die Seite zählt ihre Stiftbewegungen selbst), gemessen nichts.
  const live = await page.evaluate(() => window.__notizbuch.liveStats());
  expect(live.events).toBeGreaterThan(0);
  const s = await page.evaluate(() => window.__notizbuch.meterSummary());
  expect(s).toMatchObject({ events: 0, workAvg: 0, workMax: 0, frameAvg: 0, ptsMax: 0 });
  await expect(page.locator('.messung')).toHaveCount(0);
});

test('mit Messung zählt sie die Bilder und zeigt die Zeile wie bisher', async ({ page }) => {
  await openSeeded(page, DAY, { device: 'iPad', settings: { messung: true } });
  await expect(page.locator('.messung')).toHaveCount(0);
  await slowStroke(page);
  await expect(page.locator('.messung')).toBeVisible();
  await expect(page.locator('.messung')).not.toHaveText('');
  const s = await page.evaluate(() => window.__notizbuch.meterSummary());
  expect(s.frameAvg).toBeGreaterThan(0);
  expect(s.events).toBeGreaterThan(0);
  expect(s.ptsMax).toBeGreaterThan(0);
});

function tapStroke(id: string, tool: 'kugel' | 'fineliner' | 'fueller', x: number, w: number, widthMm: number): Stroke {
  return { id, tool, color: 'schwarz', widthMm, t: 1000, w, pts: [{ x, y: 900, w }, { x, y: 900, w }] };
}

test('a saved tap of the ballpoint and of the fineliner shows as a dot', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: pageWith(tapStroke('a', 'kugel', 300, 3, 0.5), tapStroke('b', 'fineliner', 400, 3, 0.5)) } });
  expect(await inkNear(page, [300, 900], 3)).toBeGreaterThan(0);
  expect(await inkNear(page, [400, 900], 3)).toBeGreaterThan(0);
});

test('a saved tap of the fountain pen shows as a dot', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: pageWith(tapStroke('a', 'fueller', 500, 3, 0.5)) } });
  expect(await inkNear(page, [500, 900], 3)).toBeGreaterThan(0);
});
