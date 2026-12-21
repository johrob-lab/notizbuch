import { expect, test as base, type Page } from '@playwright/test';
import { ERASER_PX } from '../../src/ink/erase';
import { INK, MARKER } from '../../src/ink/types';
import { tagLayout } from '../../src/pages/layouts';
import { openSeeded, queued, savedSettings } from './helpers/app';
import { colorAt, onPixelCentre, pen, viewOf } from './helpers/pointer';

// Der Textmarker: ihn wählen (seine vier Farben und drei Breiten, jeder Stift behält seine eigene Wahl) und wie er auf der Seite
// liegt, nämlich unter der Schrift, beim Ziehen, nach dem Abheben, nach Rückgängig und beim Verschieben mit dem Lasso.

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

// ---------- Unter der Schrift ----------

// Gemessen wird im Feld Notizen zwischen den gedruckten Linien bei 822 und 864: Dort ist das Papier frei, und eine Markierung
// mittlerer Breite (27) über der Zeile bei 843 berührt keine Linie. Wie eine Stelle nach dem Markieren aussieht, folgt aus ihrer Farbe
// davor: je Kanal mal 0,55 + 0,45 × Marker / 255 (Deckkraft 0,45, Mischart `multiply`), bei zwei Markierungen übereinander zweimal.
// Auf freiem Papier heißt das für Gelb (255, 241, 170), zweimal (255, 229, 116).

const ZEILE = 843;

const strokeCount = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes.length);

/** `#rrggbb` als `[rot, grün, blau]`. */
const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Die Farbe `before` unter `n` gelben Markierungen übereinander. */
const marked = (before: readonly number[], n = 1): number[] => before.map((v, i) => v * (0.55 + (0.45 * rgb(MARKER.gelb)[i]) / 255) ** n);

const show = (c: readonly number[]): string => c.map(Math.round).join(', ');

/** Rot, Grün und Blau von `got` liegen je höchstens `tol` neben denen von `want` (die Deckkraft zählt nicht). */
function expectColour(got: readonly number[], want: readonly number[], tol: number, what: string): void {
  const ok = want.slice(0, 3).every((v, i) => Math.abs(got[i] - v) <= tol);
  expect(ok, `${what}: ${show(got.slice(0, 3))}, erwartet ${show(want.slice(0, 3))} ± ${tol}`).toBe(true);
}

/** `n` Punkte in gleichen Abständen von `from` bis `to`. */
const line = (from: [number, number], to: [number, number], n: number): [number, number][] =>
  Array.from({ length: n }, (_, i): [number, number] => [from[0] + ((to[0] - from[0]) * i) / (n - 1), from[1] + ((to[1] - from[1]) * i) / (n - 1)]);

/**
 * Der Bildpunkt einer Ebene, in dem ein Ort der Seite liegt, als `[rot, grün, blau, Deckkraft]`. Anders als `colorAt` (rundet auf die
 * nächste Ecke eines Bildpunkts) genau der Bildpunkt um den Ort: Mit `onPixelCentre` trifft das auch eine Linie, die nur etwa einen
 * Bildpunkt breit ist, in ihrer Mitte.
 */
const pixelOn = (page: Page, layer: string, at: [number, number]): Promise<number[]> =>
  page.evaluate(
    ({ at: [x, y], name }) => {
      const canvas = document.querySelector<HTMLCanvasElement>(`canvas[data-layer="${name}"]`)!;
      const box = canvas.getBoundingClientRect();
      const c = window.__notizbuch.toClient(x, y);
      const k = canvas.width / box.width;
      return [...canvas.getContext('2d')!.getImageData(Math.floor((c.x - box.left) * k), Math.floor((c.y - box.top) * k), 1, 1).data];
    },
    { at, name: layer },
  );

/** Mit dem Fineliner (schwarz, mittel, 1,5 breit) eine waagrechte Linie von x 200 bis 520 auf der Höhe `y`. */
async function writeLine(page: Page, y: number): Promise<void> {
  await tool(page, 'Fineliner').click();
  await pen(page).stroke(line([200, y], [520, y], 17));
}

/** Mit dem Textmarker (Gelb, mittel) eine waagrechte Markierung von `x0` bis `x1` auf der Höhe `y`. */
async function highlight(page: Page, x0: number, x1: number, y: number): Promise<void> {
  await tool(page, 'Textmarker').click();
  await pen(page).stroke(line([x0, y], [x1, y], 6));
}

/**
 * Die Linie aus `writeLine` auf der Ebene `layer` (ohne Angabe die Grundebene), dort um `dy` verschoben: unter der Markierung bei x 350
 * so dunkel wie daneben bei x 470, je Kanal ± 4, ganz deckend und daneben wirklich die Tinte. Die Linie liegt dafür auf der Mitte einer
 * Zeile von Bildpunkten.
 */
async function expectWritingOnTop(page: Page, y: number, layer = 'grund', dy = 0): Promise<void> {
  const under = await pixelOn(page, layer, await onPixelCentre(page, [350, y + dy]));
  const beside = await pixelOn(page, layer, await onPixelCentre(page, [470, y + dy]));
  expect([under[3], beside[3]], 'Deckkraft der Schrift').toEqual([255, 255]);
  expectColour(beside, rgb(INK.schwarz), 4, 'Schrift neben der Markierung');
  expectColour(under, beside, 4, 'Schrift unter der Markierung');
}

/** Wartet nach dem Neuladen, bis die Seite wieder `n` Striche hat. */
async function reloadWith(page: Page, n: number): Promise<void> {
  await page.reload();
  await page.waitForFunction(() => 'currentPage' in (window.__notizbuch ?? {}));
  await expect.poll(() => strokeCount(page)).toBe(n);
}

test('a highlight drawn over writing lies under it, also after a reload', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const [, y] = await onPixelCentre(page, [200, ZEILE]);
  const paper = await colorAt(page, [350, y + 8]);
  await writeLine(page, y);
  await highlight(page, 300, 400, y);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);
  const check = async () => {
    expectColour(await colorAt(page, [350, y + 8]), marked(paper), 3, 'Markierung');
    await expectWritingOnTop(page, y);
  };
  await check();
  await reloadWith(page, 2);
  await expect(check).toPass({ timeout: 5000 });
});

test('writing on a highlight stays as dark as beside it', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const [, y] = await onPixelCentre(page, [200, ZEILE]);
  const paper = await colorAt(page, [350, y + 8]);
  await highlight(page, 300, 400, y);
  await writeLine(page, y);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);
  expectColour(await colorAt(page, [350, y + 8]), marked(paper), 3, 'Markierung');
  await expectWritingOnTop(page, y);
});

test('two highlights over each other are stronger', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const [, y] = await onPixelCentre(page, [200, ZEILE]);
  // Nur unter der ersten, unter beiden, nur unter der zweiten.
  const spots: [number, number][] = [[280, y], [365, y], [450, y]];
  const before = await Promise.all(spots.map((at) => colorAt(page, at)));
  await highlight(page, 250, 400, y);
  await highlight(page, 330, 480, y);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);
  const after = await Promise.all(spots.map((at) => colorAt(page, at)));
  expectColour(after[0], marked(before[0]), 3, 'nur die erste');
  expectColour(after[1], marked(before[1], 2), 3, 'beide übereinander');
  expectColour(after[2], marked(before[2]), 3, 'nur die zweite');
});

test('undo and redo keep the highlight under the writing', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const [, y] = await onPixelCentre(page, [200, ZEILE]);
  const paper = await colorAt(page, [350, y + 8]);
  await writeLine(page, y);
  await highlight(page, 300, 400, y);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);

  await page.getByRole('button', { name: 'Rückgängig', exact: true }).click();
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(1);
  expectColour(await colorAt(page, [350, y + 8]), paper, 1, 'nach Rückgängig');
  await expectWritingOnTop(page, y);

  await page.getByRole('button', { name: 'Wiederholen', exact: true }).click();
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);
  expectColour(await colorAt(page, [350, y + 8]), marked(paper), 3, 'nach Wiederholen');
  await expectWritingOnTop(page, y);
});

test('a tap with the highlighter leaves a round highlight', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const [, y] = await onPixelCentre(page, [200, ZEILE]);
  // Der Fleck ist 27 breit: Bei 8 und 8 neben der Mitte liegt er noch (11,3 weg), bei 11 und 11 nicht mehr (15,6 weg), auch wenn
  // beides in einem Quadrat dieser Breite läge.
  const spots: [number, number][] = [[350, y + 8], [358, y + 8], [361, y + 11]];
  const before = await Promise.all(spots.map((at) => colorAt(page, at)));
  await writeLine(page, y);
  await tool(page, 'Textmarker').click();
  await pen(page).tap(350, y);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);
  const tapped = (await savedStrokes(page)).filter((p) => attr(p, 'data-werkzeug') === 'textmarker');
  expect(tapped).toHaveLength(1);
  // Ein einziger Punkt steht in der Datei als `M x y L x y`.
  expect(attr(tapped[0], 'd')).toMatch(/^M (\S+) (\S+) L \1 \2$/);
  const check = async () => {
    const after = await Promise.all(spots.map((at) => colorAt(page, at)));
    expectColour(after[0], marked(before[0]), 3, 'im Fleck');
    expectColour(after[1], marked(before[1]), 3, 'am Rand des Flecks');
    expectColour(after[2], before[2], 1, 'außerhalb des Kreises');
    await expectWritingOnTop(page, y);
  };
  await check();
  // Aus der Datei kommt der Punkt als zwei gleiche Punkte zurück und bleibt ein runder Fleck.
  await reloadWith(page, 2);
  await expect(check).toPass({ timeout: 5000 });
});

test('while the highlighter draws, its layer blends with the page', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const [, y] = await onPixelCentre(page, [200, ZEILE]);
  const paper = await colorAt(page, [350, y + 8]);
  const live = page.locator('canvas[data-layer="live"]');
  const styles = () => live.evaluate((c) => [c.style.mixBlendMode, c.style.opacity]);
  expect(await styles()).toEqual(['', '']);
  await tool(page, 'Textmarker').click();
  const end: [number, number] = [420, y];
  const marker = pen(page);
  await marker.stroke(line([300, y], end, 7), { lift: false });
  expect(await styles()).toEqual(['multiply', '0.45']);
  // Der ganze Strich bis hierher steht deckend in seiner Farbe auf der Live-Ebene, auch sein Ende. Die Vorhersage-Ebene bleibt leer:
  // Dort läge er deckend über der Schrift. Auf der Grundebene ist noch nichts.
  expect(await pixelOn(page, 'live', end)).toEqual([...rgb(MARKER.gelb), 255]);
  expect((await pixelOn(page, 'vorhersage', end))[3]).toBe(0);
  expectColour(await colorAt(page, [350, y + 8]), paper, 1, 'Grundebene beim Ziehen');

  await marker.up(...end);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(1);
  expect(await styles()).toEqual(['', '']);
  expect((await pixelOn(page, 'live', [350, y + 8]))[3]).toBe(0);
  expectColour(await colorAt(page, [350, y + 8]), marked(paper), 3, 'nach dem Abheben');
});

test('a highlight cut at a card leaves no copy on the live layer', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  // Die Karte Kalender ist ein Rechteck ohne Tinte. Ist sie nicht zu sehen (hier versteckt), schneidet die Fläche den Strich an ihrem
  // Rand (`cutStroke`): Das Stück davor ist fertig, und ein neues beginnt, wo der Stift das Rechteck verlässt. Beides im Kopf der Seite
  // über der Karte, wo das Papier frei ist.
  const [kx, ky] = tagLayout('2026-10-29').cards.find((c) => c.id === 'kalender')!.rect;
  await page.addStyleTag({ content: 'section.kalender { visibility: hidden !important; }' });
  const first: [number, number] = [kx + 200, 70];
  const second: [number, number] = [kx + 300, 70];
  const before = await Promise.all([first, second].map((at) => colorAt(page, at)));
  await tool(page, 'Textmarker').click();
  const marker = pen(page);
  // Senkrecht hinein, in der Karte hinüber und senkrecht wieder hinaus, ohne abzuheben.
  await marker.stroke([...line([first[0], 40], [first[0], ky + 60], 9), ...line([second[0], ky + 60], [second[0], 40], 9)], { lift: false });
  expect(await strokeCount(page)).toBe(1);
  // Das fertige Stück steht nur noch auf der Grundebene, nicht ein zweites Mal auf der Live-Ebene. Dort steht allein das Stück, das
  // gerade entsteht.
  expect((await pixelOn(page, 'live', first))[3]).toBe(0);
  expect(await pixelOn(page, 'live', second)).toEqual([...rgb(MARKER.gelb), 255]);
  expectColour(await colorAt(page, first), marked(before[0]), 3, 'fertiges Stück');
  expectColour(await colorAt(page, second), before[1], 1, 'Stück im Gang auf der Grundebene');

  await marker.up(second[0], 40);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);
  expect((await pixelOn(page, 'live', second))[3]).toBe(0);
  expectColour(await colorAt(page, second), marked(before[1]), 3, 'zweites Stück nach dem Abheben');
});

test('dragging a selection keeps its highlight under its writing', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const [, y] = await onPixelCentre(page, [200, ZEILE]);
  await writeLine(page, y);
  await highlight(page, 300, 400, y);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);
  await tool(page, 'Lasso').click();
  await pen(page).stroke([[180, y - 30], [540, y - 30], [540, y + 30], [180, y + 30], [180, y - 30]]);
  await expect.poll(async () => (await page.evaluate(() => window.__notizbuch.auswahl()))?.ids.length).toBe(2);
  // Um genau 100 Bildpunkte nach unten: Das Bild der Auswahl landet auf ganzen Bildpunkten, die Linie bleibt auf der Mitte ihrer Zeile.
  const dy = 100 / (await viewOf(page)).scale;
  const stift = pen(page);
  await stift.down(250, y);
  for (const f of [0.25, 0.5, 0.75, 1]) await stift.move(250, y + dy * f);
  // Das Bild der Auswahl zieht auf der Ebene des Lassos mit, die Schrift darin über ihrer Markierung.
  await expectWritingOnTop(page, y, 'lasso', dy);
  await stift.up(250, y + dy);
  await expect.poll(async () => (await page.evaluate(() => window.__notizbuch.auswahl()))?.box[1]).toBeGreaterThan(y);
});

// ---------- Kritzeln, Umfärben und Radieren ----------

/** Die Striche der Seite als `[id, Werkzeug, Farbe]`, in der Reihenfolge der Seite. */
const pageStrokes = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes.map((s) => [s.id, s.tool, s.color]));

/** Ein Wort im Feld Notizen, wie in ink.spec.ts. */
const WORT: [number, number][] = [[200, 1000], [230, 1004], [260, 1000]];

/** Die Ecken eines Zickzacks über `WORT`: viermal hin und her, 80 breit, über 20 nach unten verteilt, ab (190, 990). */
const ECKEN = Array.from({ length: 9 }, (_, i): [number, number] => [190 + (i % 2 ? 80 : 0), 990 + (i * 20) / 8]);

/**
 * Das Zickzack als Weg des Stifts, wie in ink.spec.ts: Mit einem Schreibstift ist es ein Gekritzel, das `WORT` löscht. Wie beim echten
 * Stift liegt höchstens alle 4 Einheiten ein Punkt, mit nur den Ecken glättete die Glättung das Zickzack fast weg.
 */
const GEKRITZEL = ECKEN.flatMap((b, i): [number, number][] => {
  if (!i) return [b];
  const a = ECKEN[i - 1];
  return line(a, b, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4) + 1).slice(1);
});

test('a scribble with the highlighter stays a highlight', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  await tool(page, 'Kugelschreiber').click();
  await pen(page).stroke(WORT);
  const [[wort]] = await pageStrokes(page);
  await tool(page, 'Textmarker').click();
  await pen(page).stroke(GEKRITZEL);
  // Die Schrift bleibt, die Markierung kommt dazu.
  expect((await pageStrokes(page)).map(([id, werkzeug]) => [id, werkzeug])).toEqual([[wort, 'kugel'], [expect.any(String), 'textmarker']]);
  await expect.poll(async () => (await savedStrokes(page)).map((p) => attr(p, 'data-werkzeug'))).toEqual(['textmarker', 'kugel']);
});

test('a pen scribble over a highlight takes only the writing', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  await tool(page, 'Kugelschreiber').click();
  await pen(page).stroke(WORT);
  await tool(page, 'Textmarker').click();
  await pen(page).stroke(line([200, 1002], [260, 1002], 6));
  const [, [marker]] = await pageStrokes(page);
  await tool(page, 'Kugelschreiber').click();
  await pen(page).stroke(GEKRITZEL);
  // Die Schrift ist weg, die Markierung bleibt, und das Gekritzel kommt nicht auf die Seite.
  expect(await pageStrokes(page)).toEqual([[marker, 'textmarker', 'gelb']]);
  await expect.poll(async () => (await savedStrokes(page)).map((p) => [attr(p, 'data-id'), attr(p, 'data-werkzeug')])).toEqual([[marker, 'textmarker']]);
});

test('recolouring a selection leaves the highlight', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const [, y] = await onPixelCentre(page, [200, ZEILE]);
  const paper = await colorAt(page, [350, y + 8]);
  await writeLine(page, y);
  await highlight(page, 300, 400, y);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);
  const [, [marker]] = await pageStrokes(page);
  await tool(page, 'Lasso').click();
  await pen(page).stroke([[180, y - 30], [540, y - 30], [540, y + 30], [180, y + 30], [180, y - 30]]);
  await expect.poll(async () => (await page.evaluate(() => window.__notizbuch.auswahl()))?.ids.length).toBe(2);
  await page.getByRole('toolbar', { name: 'Auswahl' }).getByRole('button', { name: 'Rot', exact: true }).click();
  // Die Schrift wird rot, die Markierung bleibt derselbe Strich in Gelb, in der Datei, auf der Seite und im Bild.
  await expect.poll(async () => (await savedStrokes(page)).map((p) => [attr(p, 'data-werkzeug'), attr(p, 'data-farbe')])).toEqual([['textmarker', 'gelb'], ['fineliner', 'rot']]);
  const nachher = await pageStrokes(page);
  expect(nachher.map(([, werkzeug, farbe]) => [werkzeug, farbe])).toEqual([['fineliner', 'rot'], ['textmarker', 'gelb']]);
  expect(nachher[1][0]).toBe(marker);
  expectColour(await colorAt(page, [350, y + 8]), marked(paper), 3, 'Markierung nach dem Umfärben');
});

test('erasing a piece of a highlight leaves highlight pieces under the writing', async ({ page }) => {
  await openSeeded(page, DAY, { offline: true });
  const [, y] = await onPixelCentre(page, [200, ZEILE]);
  // In einem Stück der Markierung und in der Lücke, die der Radierer hinterlässt.
  const spots: [number, number][] = [[400, y + 8], [300, y + 8]];
  const before = await Promise.all(spots.map((at) => colorAt(page, at)));
  await writeLine(page, y);
  await highlight(page, 260, 440, y);
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(2);
  // Nur Stück, Radierer mittel (Radius `r` in Seiteneinheiten): Er kommt von oben und hält an, wo sein Rand 4 Einheiten über der Mitte
  // der Schrift steht. Die Schrift (1,5 breit) berührt er so nicht, die Markierung (27 breit) schon: Sie zerfällt bei x 300 in zwei Stücke.
  const r = ERASER_PX.mittel / (await viewOf(page)).scale;
  await tool(page, 'Radierer').click();
  await tool(page, 'Radierer mittel').click();
  await tool(page, 'Nur Stück').click();
  await pen(page).stroke(line([300, y - 40], [300, y - r - 4], 8));
  await expect.poll(async () => (await savedStrokes(page)).length).toBe(3);
  const saved = await savedStrokes(page);
  expect(saved.map((p) => [attr(p, 'data-werkzeug'), attr(p, 'data-farbe'), attr(p, 'data-breite'), attr(p, 'stroke-opacity')])).toEqual([
    ['textmarker', 'gelb', '4.5', '0.45'],
    ['textmarker', 'gelb', '4.5', '0.45'],
    ['fineliner', 'schwarz', '0.2', undefined],
  ]);
  // Nach dem Radieren zeichnet die Fläche erst mit dem nächsten Bild neu (`scheduleRender`): zwei Bilder warten, dann die Farben lesen.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
  const after = await Promise.all(spots.map((at) => colorAt(page, at)));
  expectColour(after[0], marked(before[0]), 3, 'Stück der Markierung');
  expectColour(after[1], before[1], 1, 'Lücke');
  await expectWritingOnTop(page, y);
});
