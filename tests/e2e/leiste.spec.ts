import { expect, test as base, type Page } from '@playwright/test';
import { openSeeded } from './helpers/app';
import { centerOf, pen, penId, touch, viewOf } from './helpers/pointer';

// Die Knöpfe der Werkzeugleiste mit dem Stift: Er löst beim Abheben aus, auch knapp neben dem Knopf (auf dem Rand der Leiste oder an
// einer Trennlinie). Den Klick, den Safari nach dem Stift noch schickt, ahmt der Test mit `detail` 1 nach: Er löst nichts ein zweites
// Mal aus. Maus und Tastatur gehen wie bisher. Gleich unter der Leiste liegt auf der Fläche ein Schutzstreifen (12 Punkte): Ein
// Stifttipp dort gilt dem Knopf darüber und hinterlässt auf der Seite nichts, ein Strich von dort beginnt an seinem Aufsetzpunkt.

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

// Die Anfragen an GitHub laufen über page.route. Ein Service Worker würde sie am Test vorbei beantworten.
test.use({ serviceWorkers: 'block' });

const DAY = '#/tag/2026-10-29';
const LEISTE = '.leiste';
const PANEL = '.fueller-fenster';

const tool = (page: Page, name: string) => page.locator('.werkzeuge').getByRole('button', { name, exact: true });
/** Derselbe Knopf als Selektor für die Stift-Helfer. */
const toolAt = (name: string) => `.werkzeuge button[aria-label="${name}"]`;
const boxOf = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;

/** Ein Stifttipp auf den Rand der Leiste: Aufsetzen und Abheben an derselben Stelle (Bildschirmpunkte), nicht auf einem Knopf. */
async function tapMargin(page: Page, x: number, y: number): Promise<void> {
  await pen(page).downOn(LEISTE, x, y);
  await pen(page).upOn(LEISTE, x, y);
}

/** Zählt von jetzt an die Klicks in der Leiste. */
const countClicks = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { leisteKlicks: number };
    w.leisteKlicks = 0;
    document.querySelector('.leiste')!.addEventListener('click', () => w.leisteKlicks++, true);
  });
const clicks = (page: Page) => page.evaluate(() => (window as unknown as { leisteKlicks: number }).leisteKlicks);

test('the pen chooses a tool on lift', async ({ page }) => {
  await openSeeded(page, DAY);
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'false');
  await pen(page).tapOn(toolAt('Radierer'));
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
});

test('a pen tap on the margin below the eraser chooses the eraser', async ({ page }) => {
  await openSeeded(page, DAY);
  const leiste = await boxOf(page, LEISTE);
  const eraser = await centerOf(page, toolAt('Radierer'));
  await tapMargin(page, eraser.x, leiste.y + leiste.height - 3);
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
});

test('a pen tap on a separator chooses the nearer button', async ({ page }) => {
  await openSeeded(page, DAY);
  // Die Trennlinie zwischen den Werkzeugen und den Farben, 2 Punkte Richtung Lasso.
  const sep = await boxOf(page, '.werkzeuge > .sep');
  const leiste = await boxOf(page, LEISTE);
  await tapMargin(page, sep.x + sep.width / 2 - 2, leiste.y + leiste.height / 2);
  await expect(tool(page, 'Lasso')).toHaveAttribute('aria-pressed', 'true');
});

test('a pen tap far from any button changes nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  // Rechts neben den Werkzeugen ist die Leiste leer: in der Mitte dieses Platzes, weit weg von jedem Knopf.
  const werkzeuge = await boxOf(page, '.werkzeuge');
  const leiste = await boxOf(page, LEISTE);
  await countClicks(page);
  await tapMargin(page, (werkzeuge.x + werkzeuge.width + leiste.x + leiste.width) / 2, leiste.y + leiste.height / 2);
  expect(await clicks(page)).toBe(0);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
});

test('a pen that moves away on the margin and comes back is no tap', async ({ page }) => {
  await openSeeded(page, DAY);
  // Unter dem Radierer aufsetzen, 20 Punkte weit ziehen und wieder am Aufsetzpunkt abheben: Wie beim Lasso zählt der ganze Weg, das
  // war kein Tipp. Ein Tipp an derselben Stelle wählte den Radierer.
  const leiste = await boxOf(page, LEISTE);
  const eraser = await centerOf(page, toolAt('Radierer'));
  const y = leiste.y + leiste.height - 3;
  await countClicks(page);
  await pen(page).downOn(LEISTE, eraser.x, y);
  await pen(page).moveOn(LEISTE, eraser.x + 20, y);
  await pen(page).upOn(LEISTE, eraser.x, y);
  expect(await clicks(page)).toBe(0);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
});

test('a pen whose lift on the margin got lost does not make the next tap on a button act twice', async ({ page }) => {
  await openSeeded(page, DAY);
  const leiste = await boxOf(page, LEISTE);
  const knopf = await boxOf(page, toolAt('Füllfeder'));
  const fueller = tool(page, 'Füllfeder');
  const x = knopf.x + knopf.width / 2;
  const aufRand = leiste.y + leiste.height - 3;
  const aufKnopf = knopf.y + knopf.height - 2;
  // Keine 10 Punkte auseinander: Zählte der alte Rand-Tipp noch, wäre der Tipp auf den Knopf zugleich ein Tipp auf den Rand.
  expect(aufRand - aufKnopf).toBeLessThan(10);
  // Der Stift setzt auf dem Rand unter der Füllfeder auf, sein Abheben kommt nie an. Dann tippt er auf die Füllfeder, knapp über ihrer
  // Unterkante: Sie ist gewählt, und ihr Fenster bleibt zu. Löste sie zweimal aus (Abheben und Klick vom Rand), ginge es auf.
  await pen(page).downOn(LEISTE, x, aufRand);
  await countClicks(page);
  await pen(page).downOn(toolAt('Füllfeder'), x, aufKnopf);
  await pen(page).upOn(toolAt('Füllfeder'), x, aufKnopf);
  await expect(fueller).toHaveAttribute('aria-pressed', 'true');
  await expect(fueller).toHaveAttribute('aria-expanded', 'false');
  expect(await clicks(page)).toBe(0);
});

test('the click Safari sends after the pen does not act twice', async ({ page }) => {
  await openSeeded(page, DAY);
  const fueller = tool(page, 'Füllfeder');
  // Der erste Tipp wählt die Füllfeder. Löste der Klick danach noch einmal aus, ginge ihr Fenster auf.
  // Tipp und Klick folgen gleich aufeinander (das Fenster für den Klick nach dem Stift ist 1 s lang), geprüft wird erst danach am Zustand.
  await pen(page).tapOn(toolAt('Füllfeder'));
  await fueller.dispatchEvent('click', { detail: 1 });
  await expect(fueller).toHaveAttribute('aria-pressed', 'true');
  await expect(fueller).toHaveAttribute('aria-expanded', 'false');
  // Der zweite öffnet es. Löste der Klick danach noch einmal aus, ginge es gleich wieder zu.
  await pen(page).tapOn(toolAt('Füllfeder'));
  await fueller.dispatchEvent('click', { detail: 1 });
  await expect(fueller).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator(PANEL)).toBeVisible();
});

test('the click Safari sends after a pen tap on the margin does not act again', async ({ page }) => {
  await openSeeded(page, DAY);
  const fueller = tool(page, 'Füllfeder');
  // Mit der Maus gewählt: Auf dem Knopf selbst war kein Stift.
  await fueller.click();
  await expect(fueller).toHaveAttribute('aria-expanded', 'false');
  // Der Stifttipp unter der Füllfeder auf den Rand öffnet ihr Fenster. Safari macht aus dem Tipp danach noch einen Klick und gibt
  // ihn oft dem Knopf, der neben dem Tipp liegt: Der schlösse das Fenster sonst gleich wieder.
  const leiste = await boxOf(page, LEISTE);
  const knopf = await centerOf(page, toolAt('Füllfeder'));
  await tapMargin(page, knopf.x, leiste.y + leiste.height - 3);
  await fueller.dispatchEvent('click', { detail: 1 });
  await expect(fueller).toHaveAttribute('aria-expanded', 'true');
  // Ein echter Klick setzt zuerst als Zeiger auf und wirkt wie immer: Er schließt das Fenster.
  await fueller.click();
  await expect(fueller).toHaveAttribute('aria-expanded', 'false');
});

test('mouse and keyboard still work', async ({ page }) => {
  await openSeeded(page, DAY);
  await tool(page, 'Radierer').click();
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
  await tool(page, 'Kugelschreiber').focus();
  await page.keyboard.press('Enter');
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
});

// ---------- Schutzstreifen unter der Leiste ----------

/** Die Schreibfläche: Die Stift-Helfer schicken ihre Ereignisse direkt an sie, Orte in Bildschirmpunkten. */
const SURFACE = '.flaeche';

const strokes = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes);
const einfuegen = (page: Page) => page.getByRole('toolbar', { name: 'Einfügen' });

/** Ein Stifttipp auf die Fläche: Aufsetzen und Abheben an derselben Stelle (Bildschirmpunkte). */
async function tapSurface(page: Page, x: number, y: number): Promise<void> {
  await pen(page).downOn(SURFACE, x, y);
  await pen(page).upOn(SURFACE, x, y);
}

/**
 * Ein Ereignis des Stifts an die Fläche, das die Stift-Helfer nicht schicken, mit der Kennung, die sie ihm geben (`penId`): Das System
 * bricht ihn ab (`pointercancel`), oder er schwebt (`pointermove` ohne Taste und ohne Druck). Ort in Bildschirmpunkten.
 */
const penEvent = (page: Page, type: 'pointercancel' | 'pointermove', x: number, y: number) =>
  page.evaluate(
    ({ sel, type: t, x: cx, y: cy, id }) => {
      const ev = { pointerId: id, pointerType: 'pen', isPrimary: true, clientX: cx, clientY: cy, buttons: 0, pressure: 0, bubbles: true, composed: true };
      document.querySelector(sel)!.dispatchEvent(new PointerEvent(t, ev));
    },
    { sel: SURFACE, type, x, y, id: penId() },
  );

/**
 * Schiebt die Seite mit dem Finger 60 Einheiten nach oben: Unter der Leiste liegt dann statt des Spalts vor dem Vortag der Kopf der
 * Tagesseite, Papier über den Karten (die erst bei 144 beginnen). Prüft das mit `toClient` und gibt die Unterkante der Leiste zurück.
 */
async function paperBelowBar(page: Page): Promise<number> {
  await touch(page).stroke([
    [600, 400],
    [600, 340],
  ]);
  const leiste = await boxOf(page, LEISTE);
  const bottom = leiste.y + leiste.height;
  const [oben, unten] = await page.evaluate(
    (b) => {
      const o = window.__notizbuch.toClient(0, 0);
      const s = window.__notizbuch.toClient(0, 1).y - o.y;
      return [(b - o.y) / s, (b + 12 - o.y) / s];
    },
    bottom,
  );
  expect(oben).toBeGreaterThan(0);
  expect(unten).toBeLessThan(144);
  return bottom;
}

test('a pen tap just below the eraser chooses it and draws nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const eraser = await centerOf(page, toolAt('Radierer'));
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
  await tapSurface(page, eraser.x, bottom + 6);
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
  expect(await strokes(page)).toEqual([]);
  // Gegenprobe: 20 Punkte unter der Leiste ist kein Schutzstreifen mehr. Mit dem Kugelschreiber malt derselbe Tipp dort einen Punkt.
  await tool(page, 'Kugelschreiber').click();
  await tapSurface(page, eraser.x, bottom + 20);
  expect(await strokes(page)).toHaveLength(1);
});

test('with the eraser a tap below the pen button erases nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const kugel = await centerOf(page, toolAt('Kugelschreiber'));
  // Ein Strich, der im Schutzstreifen unter dem Kugelschreiber beginnt und nach unten läuft.
  const start = { x: kugel.x, y: bottom + 6 };
  await pen(page).downOn(SURFACE, start.x, start.y);
  for (const dy of [10, 20, 30]) await pen(page).moveOn(SURFACE, start.x, start.y + dy);
  await pen(page).upOn(SURFACE, start.x, start.y + 30);
  const vorher = await strokes(page);
  expect(vorher).toHaveLength(1);
  await tool(page, 'Radierer').click();
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
  // Genau auf den Anfang des Strichs im Streifen: Der Tipp gilt dem Kugelschreiber darüber, radiert wird nichts.
  await tapSurface(page, start.x, start.y);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
  expect(await strokes(page)).toEqual(vorher);
});

test('a stroke that starts in the strip is drawn from its start', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const kugel = await centerOf(page, toolAt('Kugelschreiber'));
  // Drei schnelle Schritte zu 4 Punkten nach unten: Erst der dritte kommt weiter als ein Tipp (10 Punkte).
  const start = { x: kugel.x, y: bottom + 6 };
  await pen(page).downOn(SURFACE, start.x, start.y);
  for (const dy of [4, 8, 12]) await pen(page).moveOn(SURFACE, start.x, start.y + dy);
  await pen(page).upOn(SURFACE, start.x, start.y + 12);
  const [strich, ...mehr] = await strokes(page);
  expect(mehr).toEqual([]);
  const [anfang, ende] = await page.evaluate(
    (pts) => pts.map((p) => window.__notizbuch.toClient(p.x, p.y)),
    [strich.pts[0], strich.pts[strich.pts.length - 1]],
  );
  expect(Math.hypot(anfang.x - start.x, anfang.y - start.y)).toBeLessThanOrEqual(1);
  expect(Math.hypot(ende.x - start.x, ende.y - start.y - 12)).toBeLessThanOrEqual(1);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
});

test('a short fast stroke from the strip that gets far only with the lift is drawn, not a tap', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const kugel = await centerOf(page, toolAt('Kugelschreiber'));
  await countClicks(page);
  // Die letzte Bewegung fällt mit dem Abheben in ein Bild: Erst der Ort des Abhebens liegt 16 Punkte vom Aufsetzpunkt. Wie beim
  // Lasso zählt auch er zum Weg, das war ein Strich.
  const start = { x: kugel.x, y: bottom + 6 };
  await pen(page).downOn(SURFACE, start.x, start.y);
  await pen(page).moveOn(SURFACE, start.x, start.y + 4);
  await pen(page).upOn(SURFACE, start.x, start.y + 16);
  const [strich, ...mehr] = await strokes(page);
  expect(strich).toBeDefined();
  expect(mehr).toEqual([]);
  const anfang = await page.evaluate((p) => window.__notizbuch.toClient(p.x, p.y), strich.pts[0]);
  expect(Math.hypot(anfang.x - start.x, anfang.y - start.y)).toBeLessThanOrEqual(1);
  expect(await clicks(page)).toBe(0);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
});

test('with the lasso a tap in the strip goes to the bar, not to Einfügen', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  // Etwas kopieren: einen Strich im Kopf der Seite (unter dem Streifen) einkreisen und auf „Kopieren“ tippen.
  await pen(page).stroke([
    [800, 90],
    [860, 110],
  ]);
  await tool(page, 'Lasso').click();
  await pen(page).stroke([
    [780, 80],
    [880, 80],
    [880, 120],
    [780, 120],
    [780, 80],
  ]);
  await page.getByRole('toolbar', { name: 'Auswahl' }).getByRole('button', { name: 'Kopieren', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Kopiert' })).toBeVisible();
  // Ein Tipp neben der Auswahl beendet sie nur. Der nächste Tipp auf die Seite öffnete das Menü „Einfügen“.
  await pen(page).tap(300, 100);
  expect(await page.evaluate(() => window.__notizbuch.auswahl())).toBeNull();
  const kugel = await centerOf(page, toolAt('Kugelschreiber'));
  await tapSurface(page, kugel.x, bottom + 6);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
  await expect(einfuegen(page)).toHaveCount(0);
});

test('a tap in the strip with no button above stays a tap on the page', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  // Rechts neben den Werkzeugen ist die Leiste leer: Darunter liegt kein Knopf in 16 Punkten.
  const werkzeuge = await boxOf(page, '.werkzeuge');
  const leiste = await boxOf(page, LEISTE);
  await countClicks(page);
  await tapSurface(page, (werkzeuge.x + werkzeuge.width + leiste.x + leiste.width) / 2, bottom + 6);
  expect(await strokes(page)).toHaveLength(1);
  expect(await clicks(page)).toBe(0);
});

test('while the pen rests in the strip a finger is the hand, and a cancelled contact leaves nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const eraser = await centerOf(page, toolAt('Radierer'));
  const vorher = await viewOf(page);
  await pen(page).downOn(SURFACE, eraser.x, bottom + 6);
  // Das Tor gegen Handballen weiß schon beim Aufsetzen vom Stift: Ein Finger, der jetzt zieht, ist die Hand und schiebt nichts.
  await touch(page).stroke([
    [600, 400],
    [600, 340],
  ]);
  expect(await viewOf(page)).toEqual(vorher);
  // Das System bricht den Stift ab: kein Punkt, kein Knopf.
  await countClicks(page);
  await penEvent(page, 'pointercancel', eraser.x, bottom + 6);
  expect(await strokes(page)).toEqual([]);
  expect(await clicks(page)).toBe(0);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
  // Das Tor hat auch das Ende erfahren: Nach der Pause für die Hand schiebt ein Finger die Seite wieder.
  await page.waitForTimeout(300);
  await touch(page).stroke([
    [600, 400],
    [600, 340],
  ]);
  expect((await viewOf(page)).y).toBeLessThan(vorher.y);
});

test('a finger that lay down before a pen tap in the strip neither taps nor undoes', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const eraser = await centerOf(page, toolAt('Radierer'));
  // Ein Strich im Feld unter den Karten. Danach die Pause für die Hand abwarten: Gleich nach dem Stift nähme das Tor keinen Finger an.
  await pen(page).stroke([
    [200, 700],
    [320, 700],
  ]);
  const vorher = await strokes(page);
  expect(vorher).toHaveLength(1);
  await page.waitForTimeout(300);
  const ansicht = await viewOf(page);
  // Die Hand liegt schon mit zwei Fingern auf, als der Stift im Streifen unter den Radierer tippt, und hebt gleich danach ab, alles in
  // weniger als 300 ms. Ohne den Stift wäre das ein Zwei-Finger-Tipp, der den Strich rückgängig macht. Mit ihm war es die Hand.
  await touch(page, 0).down(400, 800);
  await touch(page, 1).down(500, 800);
  await tapSurface(page, eraser.x, bottom + 6);
  await touch(page, 0).up(400, 800);
  await touch(page, 1).up(500, 800);
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
  expect(await strokes(page)).toEqual(vorher);
  expect(await viewOf(page)).toEqual(ansicht);
});

test('a page shift by a finger that lay down before a pen tap in the strip is taken back', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const eraser = await centerOf(page, toolAt('Radierer'));
  const vorher = await viewOf(page);
  // Ein Finger schiebt die Seite 40 Einheiten hoch und bleibt liegen, dann tippt der Stift im Streifen unter den Radierer. Wie bei jedem
  // Aufsetzen des Stifts war der Finger die Hand: Die Seite springt zurück, und sein Abheben ändert nichts mehr.
  await touch(page).stroke(
    [
      [600, 800],
      [600, 760],
    ],
    { lift: false },
  );
  expect((await viewOf(page)).y).toBeLessThan(vorher.y);
  await tapSurface(page, eraser.x, bottom + 6);
  await touch(page).up(600, 760);
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
  expect(await viewOf(page)).toEqual(vorher);
});

test('a pen in the strip that hovers again without a lift leaves nothing', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const eraser = await centerOf(page, toolAt('Radierer'));
  await countClicks(page);
  await pen(page).downOn(SURFACE, eraser.x, bottom + 6);
  // Sein Abheben kommt nie an, und er schwebt schon 30 Punkte tiefer: Das war kein Strich und kein Tipp für die Leiste.
  await penEvent(page, 'pointermove', eraser.x, bottom + 36);
  // Der nächste Stifttipp tiefer auf der Seite malt nur seinen eigenen Punkt.
  await tapSurface(page, eraser.x, bottom + 60);
  const [punkt, ...mehr] = await strokes(page);
  expect(mehr).toEqual([]);
  expect(punkt.pts).toHaveLength(1);
  expect(await clicks(page)).toBe(0);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
});

test('the click Safari sends after a pen tap in the strip does not act again', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const fueller = tool(page, 'Füllfeder');
  // Mit der Maus gewählt. Der Stifttipp im Streifen unter der Füllfeder öffnet dann ihr Fenster. Safari macht aus dem Tipp vielleicht
  // noch einen eigenen Klick auf den Knopf daneben: Der schlösse das Fenster sonst gleich wieder.
  await fueller.click();
  await expect(fueller).toHaveAttribute('aria-expanded', 'false');
  const knopf = await centerOf(page, toolAt('Füllfeder'));
  await tapSurface(page, knopf.x, bottom + 6);
  await fueller.dispatchEvent('click', { detail: 1 });
  await expect(fueller).toHaveAttribute('aria-expanded', 'true');
  expect(await strokes(page)).toEqual([]);
});

test('a pen in the strip ends a stroke whose lift was lost', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const eraser = await centerOf(page, toolAt('Radierer'));
  // Ein Strich beginnt auf der Seite, sein Abheben kommt nie an.
  await pen(page).down(200, 700);
  await pen(page).move(260, 700);
  await pen(page).move(320, 700);
  expect(await strokes(page)).toEqual([]);
  // Der Stift setzt im Streifen unter dem Radierer auf: Der alte Strich ist schon beim Aufsetzen fertig und gespeichert, nicht erst beim
  // Abheben. Er endet dort, wo der Stift zuletzt war, nicht im Streifen.
  await pen(page).downOn(SURFACE, eraser.x, bottom + 6);
  const [strich, ...mehr] = await strokes(page);
  expect(mehr).toEqual([]);
  const ende = await page.evaluate((p) => window.__notizbuch.toClient(p.x, p.y), strich.pts[strich.pts.length - 1]);
  const ziel = await page.evaluate(([x, y]) => window.__notizbuch.toClient(x, y), [320, 700]);
  expect(Math.hypot(ende.x - ziel.x, ende.y - ziel.y)).toBeLessThanOrEqual(1);
  // Das Abheben nach dem Tipp wählt den Radierer und ändert an dem Strich nichts mehr.
  await pen(page).upOn(SURFACE, eraser.x, bottom + 6);
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
  expect(await strokes(page)).toEqual([strich]);
});

test('a finger in the strip does not end a running pen stroke', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const eraser = await centerOf(page, toolAt('Radierer'));
  await pen(page).down(200, 700);
  await pen(page).move(260, 700);
  // Ein Finger setzt im Streifen auf und hebt ab: Der Strich läuft weiter.
  await touch(page).downOn(SURFACE, eraser.x, bottom + 6);
  await touch(page).upOn(SURFACE, eraser.x, bottom + 6);
  expect(await strokes(page)).toEqual([]);
  await pen(page).move(320, 700);
  await pen(page).up(320, 700);
  const [strich, ...mehr] = await strokes(page);
  expect(mehr).toEqual([]);
  expect(strich.pts.length).toBeGreaterThan(2);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
});

test('the strip keeps at most 256 moves, the newest ones', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const kugel = await centerOf(page, toolAt('Kugelschreiber'));
  const start = { x: kugel.x, y: bottom + 6 };
  // 300 Bewegungen, alle unter `TAP_SLOP_PX` vom Aufsetzpunkt (je 5 Punkte seitwärts hin und her), dann eine weite: Erst sie reicht nach.
  // Die Ereignisse sind gebaut wie die der Stift-Helfer (helpers/pointer.ts): Taste 0 beim Aufsetzen und Abheben, -1 bei Bewegungen.
  await page.evaluate(
    ({ sel, x, y, id }) => {
      const flaeche = document.querySelector(sel)!;
      const senden = (type: string, cx: number, cy: number, buttons: number) =>
        flaeche.dispatchEvent(
          new PointerEvent(type, { pointerId: id, pointerType: 'pen', isPrimary: true, clientX: cx, clientY: cy, buttons, button: type === 'pointermove' ? -1 : 0, pressure: buttons ? 0.5 : 0, bubbles: true, cancelable: true, composed: true }),
        );
      senden('pointerdown', x, y, 1);
      // Die letzten zehn Bewegungen liegen 8 Punkte rechts vom Aufsetzpunkt (noch unter dem Tipp), die davor springen um ±5: So sind
      // die neuesten von den ältesten zu unterscheiden. Abheben und weite Bewegung liegen an verschiedenen Orten.
      for (let i = 0; i < 300; i++) senden('pointermove', x + (i >= 290 ? 8 : i % 2 ? 5 : -5), y + 1 + (i % 3), 1);
      senden('pointermove', x, y + 30, 1);
      senden('pointerup', x + 2, y + 34, 0);
    },
    { sel: SURFACE, x: start.x, y: start.y, id: penId() },
  );
  const [strich, ...mehr] = await strokes(page);
  expect(mehr).toEqual([]);
  const orte = await page.evaluate((pts) => pts.map((p) => window.__notizbuch.toClient(p.x, p.y)), strich.pts);
  expect(Math.hypot(orte[0].x - start.x, orte[0].y - start.y)).toBeLessThanOrEqual(1);
  // Aufsetzpunkt plus höchstens 256 nachgespielte Bewegungen.
  expect(strich.pts.length).toBeLessThanOrEqual(257);
  expect(strich.pts.length).toBeGreaterThan(100);
  // Die neuesten bleiben: Der Block der letzten zehn Bewegungen (8 Punkte rechts) ist im Strich, die ältesten (nur ±5) sind es nicht allein.
  expect(Math.max(...orte.map((o) => o.x - start.x))).toBeGreaterThanOrEqual(7);
  // Und er reicht bis zur weiten Bewegung und dem Abheben (30 bis 34 Punkte unter dem Aufsetzpunkt).
  const letzter = orte[orte.length - 1];
  expect(letzter.y - start.y).toBeGreaterThanOrEqual(28);
});

// ---------- Was im Schutzstreifen beginnt, wirkt wie außerhalb ----------

/** Ein Weg des Stifts auf der Fläche in Bildschirmpunkten: aufsetzen am ersten Punkt, zu jedem weiteren bewegen, am letzten abheben. */
async function wegAufFlaeche(page: Page, punkte: [number, number][]): Promise<void> {
  const stift = pen(page);
  await stift.downOn(SURFACE, ...punkte[0]);
  for (const p of punkte.slice(1)) await stift.moveOn(SURFACE, ...p);
  await stift.upOn(SURFACE, ...punkte[punkte.length - 1]);
}

test('an erasing stroke that starts in the strip erases like one outside', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const kugel = await centerOf(page, toolAt('Kugelschreiber'));
  // Ein Strich, der selbst im Streifen beginnt und nach unten läuft.
  await wegAufFlaeche(page, [[kugel.x, bottom + 6], [kugel.x, bottom + 20], [kugel.x, bottom + 40]]);
  expect(await strokes(page)).toHaveLength(1);
  await tool(page, 'Radierer').click();
  // Der Radierstrich beginnt im Streifen, 30 Punkte neben dem Strich, läuft quer darüber (mehr als ein Tipp) und radiert ihn.
  await wegAufFlaeche(page, [[kugel.x - 30, bottom + 6], [kugel.x, bottom + 6], [kugel.x + 30, bottom + 6]]);
  expect(await strokes(page)).toEqual([]);
  // Es war kein Tipp für die Leiste: Der Radierer bleibt gewählt.
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
});

test('a loop and a drag of the frame that start in the strip act like ones outside', async ({ page }) => {
  await openSeeded(page, DAY);
  const bottom = await paperBelowBar(page);
  const kugel = await centerOf(page, toolAt('Kugelschreiber'));
  const x = kugel.x;
  // Ein Strich knapp unter dem Streifen (er endet 12 Punkte unter der Leiste): Sein Rahmen reicht mit 8 Punkten Abstand in den Streifen.
  await wegAufFlaeche(page, [[x, bottom + 14], [x, bottom + 40], [x, bottom + 60]]);
  const [strich] = await strokes(page);
  await tool(page, 'Lasso').click();
  // Die Schlinge beginnt im Streifen, läuft um den Strich und endet wieder dort.
  await wegAufFlaeche(page, [[x - 40, bottom + 6], [x + 40, bottom + 6], [x + 40, bottom + 90], [x - 40, bottom + 90], [x - 40, bottom + 6]]);
  expect((await page.evaluate(() => window.__notizbuch.auswahl()))?.ids).toEqual([strich.id]);
  await expect(tool(page, 'Lasso')).toHaveAttribute('aria-pressed', 'true');
  // Der Zug beginnt im Streifen, schon im Rahmen der Auswahl, und schiebt sie 100 Punkte nach unten.
  const s = (await viewOf(page)).scale;
  await wegAufFlaeche(page, [[x, bottom + 9], [x, bottom + 40], [x, bottom + 109]]);
  const [gezogen, ...mehr] = await strokes(page);
  expect(mehr).toEqual([]);
  expect(gezogen.pts[0].y - strich.pts[0].y).toBeCloseTo(100 / s, 0);
  await expect(tool(page, 'Lasso')).toHaveAttribute('aria-pressed', 'true');
});

test('a cancelled contact on the margin of the bar triggers no button', async ({ page }) => {
  await openSeeded(page, DAY);
  const leiste = await boxOf(page, LEISTE);
  const eraser = await centerOf(page, toolAt('Radierer'));
  const y = leiste.y + leiste.height - 3;
  await countClicks(page);
  // Der Stift setzt auf dem Rand unter dem Radierer auf, das System bricht ab: Ohne Abheben löst kein Knopf aus.
  await pen(page).downOn(LEISTE, eraser.x, y);
  await pen(page).cancelOn(LEISTE, eraser.x, y);
  expect(await clicks(page)).toBe(0);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
  // Auch auf dem Knopf selbst löst ein Abbruch nichts aus.
  await pen(page).downOn(toolAt('Radierer'), eraser.x, eraser.y);
  await pen(page).cancelOn(toolAt('Radierer'), eraser.x, eraser.y);
  await expect(tool(page, 'Kugelschreiber')).toHaveAttribute('aria-pressed', 'true');
  // Der Abbruch hat nichts hängen lassen: Der nächste Tipp auf den Rand wählt den Radierer wie immer.
  await tapMargin(page, eraser.x, y);
  await expect(tool(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');
});
