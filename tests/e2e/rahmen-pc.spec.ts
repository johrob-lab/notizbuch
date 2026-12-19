import { expect, test as base, type Page } from '@playwright/test';
import { PAGE_GAP } from '../../src/ink/chain';
import { RAHMEN_PX } from '../../src/ink/lasso';
import { WHEEL_SETTLE_MS } from '../../src/ink/surface';
import { serializePage } from '../../src/ink/svg';
import { PAGE_H, type Stroke } from '../../src/ink/types';
import { sperrenLayout } from '../../src/pages/layouts';
import { ablageEinrichten, ablageGelesen } from './helpers/ablage';
import { openSeeded, queued, sendToBackground, shareRepos } from './helpers/app';
import { mouse, touch, viewOf, wheel } from './helpers/pointer';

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
test.use({ serviceWorkers: 'block', viewport: { width: 1200, height: 1700 } });

// Am Firmen-PC zieht die linke Maustaste einen Rahmen, der Handschrift auswählt, statt die Seite zu verschieben. Das Menü der Auswahl
// bietet dort nur „Als Bild kopieren“, und die Seite ändert sich nie. Die Maus ist hier eine echte Maus (`page.mouse`): Sie trifft, was
// an ihrer Stelle oben liegt, wie am PC.
const DAY = '#/tag/2026-10-29';
const NEXT_DAY = '#/tag/2026-10-30';
const TAG = '07 Anhänge/Notizbuch/2026/2026-10-29 Tag.svg';
const SPERREN = '#/sperren/IB-2027-01';
const SPERREN_DATEI = '07 Anhänge/Notizbuch/2027/2027-01 Sperren IB.svg';

type Ort = [x: number, y: number];

/** Ein Kugelschreiberstrich, schwarz, von (x, y) nach (x + 60, y + dy), Seiteneinheiten. */
function strich(id: string, x: number, y: number, dy = 20): Stroke {
  return {
    id,
    tool: 'kugel',
    color: 'schwarz',
    widthMm: 0.2,
    t: 1000,
    w: 1.2,
    pts: [
      { x, y, w: 1.2 },
      { x: x + 60, y: y + dy, w: 1.2 },
    ],
  };
}

// Die Tagesseite: a und b untereinander im Feld Notizen, der Rahmen fasst nur a.
const A = strich('a', 100, 720);
const B = strich('b', 100, 770);
const tagSeite = serializePage({ kind: 'tag', key: '2026-10-29', meta: {}, strokes: [A, B] }, [], '');
const UM_A: [Ort, Ort] = [
  [80, 705],
  [190, 755],
];
/** Ein Ort auf dem Strich a, im Rahmen seiner Auswahl. */
const AUF_A: Ort = [130, 730];
/** Leeres Papier weit unter den Strichen. */
const LEER: Ort = [600, 1300];

// Die Sperrenseite: a in Platz 1 am 10. Jänner, b in Platz 1 am 12. Jänner, der Rahmen fasst nur a.
const sperrenSeite = (() => {
  const layout = sperrenLayout('IB-2027-01');
  const strokes = [strich('a', 140, 595, 15), strich('b', 140, 683, 15)];
  return serializePage({ kind: 'sperren', key: 'IB-2027-01', meta: {}, strokes }, layout.fields, layout.background());
})();
const UM_A_SPERREN: [Ort, Ort] = [
  [125, 585],
  [215, 620],
];

const hash = (page: Page) => page.evaluate(() => window.location.hash);
const go = (page: Page, next: string) => page.evaluate((h) => void (window.location.hash = h), next);
const waitForPageOf = (page: Page, kind: string, key: string) =>
  page.waitForFunction(
    ([k, id]) => {
      const current = window.__notizbuch?.currentPage?.();
      return current?.kind === k && current.key === id;
    },
    [kind, key],
  );
const strokes = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes);
const strokeIds = async (page: Page) => (await strokes(page)).map((s) => s.id);
const auswahl = (page: Page) => page.evaluate(() => window.__notizbuch.auswahl());
const neighbors = (page: Page) => page.evaluate(() => window.__notizbuch?.neighbors?.() ?? null);
const menue = (page: Page) => page.getByRole('toolbar', { name: 'Auswahl' });
const hinweis = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/** Ein Ort der Seite (Seiteneinheiten) auf dem Bildschirm. */
const aufSchirm = (page: Page, [x, y]: Ort) => page.evaluate(([px, py]) => window.__notizbuch.toClient(px, py), [x, y] as Ort);

/** Zieht die Maus mit gedrückter linker Taste von `von` nach `bis` (Seiteneinheiten), in kleinen Schritten wie eine echte Maus. */
async function ziehen(page: Page, von: Ort, bis: Ort): Promise<void> {
  const a = await aufSchirm(page, von);
  const b = await aufSchirm(page, bis);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

/**
 * Wartet, bis das Rad zur Ruhe gekommen ist: `WHEEL_SETTLE_MS` auf der Uhr der Seite, ab dem Aufruf. Ob die Fläche dann einen Nachbarn
 * öffnet, entscheidet sie in diesem Augenblick. Wo sie keinen öffnet, ist an ihr nichts zu sehen, worauf sich warten ließe.
 */
async function radRuhe(page: Page): Promise<void> {
  const ab = await page.evaluate(() => performance.now());
  await page.waitForFunction(([t, ms]) => performance.now() - t > ms, [ab, WHEEL_SETTLE_MS + 100] as const);
}

/** Ein Klick mit der linken Maustaste an einem Ort der Seite. */
async function klick(page: Page, at: Ort): Promise<void> {
  const p = await aufSchirm(page, at);
  await page.mouse.click(p.x, p.y);
}

/** Wie viele Bildpunkte die Ebene des Lassos in einem Rechteck auf dem Bildschirm (links, oben, rechts, unten) deckend zeigt. */
const deckend = (page: Page, [links, oben, rechts, unten]: [number, number, number, number]) =>
  page.evaluate(
    ([l, o, r, u]) => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-layer="lasso"]');
      if (!canvas) return 0;
      const box = canvas.getBoundingClientRect();
      const k = canvas.width / box.width;
      const x = Math.max(0, Math.round((l - box.left) * k));
      const y = Math.max(0, Math.round((o - box.top) * k));
      const data = canvas.getContext('2d')!.getImageData(x, y, Math.max(1, Math.round((r - l) * k)), Math.max(1, Math.round((u - o) * k))).data;
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 128) n++;
      return n;
    },
    [links, oben, rechts, unten] as [number, number, number, number],
  );

/** Wie viele Bildpunkte die Ebene des Lassos auf der ganzen Fläche deckend zeigt (Rahmen der Maus, Rahmen der Auswahl), 0 ohne Ebene. */
async function lassoDeckend(page: Page): Promise<number> {
  const box = (await page.getByTestId('surface').boundingBox())!;
  return deckend(page, [box.x, box.y, box.x + box.width, box.y + box.height]);
}

/** Der Mauszeiger, den der Browser über einem Ort der Seite zeigt: der des obersten Elements dort. */
const zeigerUeber = (page: Page, at: Ort) =>
  page.evaluate(([x, y]) => {
    const p = window.__notizbuch.toClient(x, y);
    const el = document.elementFromPoint(p.x, p.y);
    return el ? getComputedStyle(el).cursor : null;
  }, at);

/**
 * Um die Auswahl steht ihr gestrichelter Rahmen, `RAHMEN_PX` Punkte außerhalb ihrer Striche, aber kein Griff: Innen an der unteren rechten Ecke,
 * wo am iPad der Punkt zum Ziehen sitzt, ist nichts gezeichnet.
 */
async function rahmenOhneGriff(page: Page): Promise<void> {
  const box = (await auswahl(page))!.box;
  const lo = await aufSchirm(page, [box[0], box[1]]);
  const hi = await aufSchirm(page, [box[2], box[3]]);
  const [x0, y0, x1, y1] = [lo.x - RAHMEN_PX, lo.y - RAHMEN_PX, hi.x + RAHMEN_PX, hi.y + RAHMEN_PX];
  expect(await deckend(page, [x0, y0 - 1, x1, y0 + 1]), 'oberer Rand').toBeGreaterThan(0);
  expect(await deckend(page, [x0 - 1, y0, x0 + 1, y1]), 'linker Rand').toBeGreaterThan(0);
  expect(await deckend(page, [x1 - 4, y1 - 4, x1 - 2, y1 - 2]), 'Griff').toBe(0);
}

test('a mouse frame selects the strokes inside and offers copy as image', async ({ page }) => {
  await ablageEinrichten(page);
  await openSeeded(page, DAY, { device: 'Firmen-PC', files: { [TAG]: tagSeite, [SPERREN_DATEI]: sperrenSeite } });
  const seiten: { hash: string; kind: string; key: string; um: [Ort, Ort] }[] = [
    { hash: DAY, kind: 'tag', key: '2026-10-29', um: UM_A },
    { hash: SPERREN, kind: 'sperren', key: 'IB-2027-01', um: UM_A_SPERREN },
  ];
  for (const [i, s] of seiten.entries()) {
    if (i > 0) await go(page, s.hash);
    await waitForPageOf(page, s.kind, s.key);
    await expect.poll(() => strokeIds(page), s.kind).toEqual(['a', 'b']);
    const vorher = await strokes(page);
    await ziehen(page, ...s.um);
    await expect.poll(async () => (await auswahl(page))?.ids, s.kind).toEqual(['a']);
    await rahmenOhneGriff(page);
    // Das Menü hat genau einen Knopf.
    await expect(menue(page).getByRole('button')).toHaveText(['Als Bild kopieren']);
    await menue(page).getByRole('button', { name: 'Als Bild kopieren', exact: true }).click();
    await expect(hinweis(page, 'Bild kopiert')).toBeVisible();
    const eintraege = await ablageGelesen(page);
    expect(eintraege, s.kind).toHaveLength(i + 1);
    const e = eintraege[i];
    expect(e.art).toBe('bild');
    if (e.art === 'bild') {
      expect(e.typen).toEqual(['image/png']);
      expect(e.pngBytes).toBeGreaterThan(0);
    }
    // Die Auswahl bleibt, die Seite ist dieselbe.
    expect((await auswahl(page))?.ids).toEqual(['a']);
    expect(await strokes(page)).toEqual(vorher);
  }
});

test('the mouse no longer moves the page on the company PC', async ({ page }) => {
  await openSeeded(page, DAY, { device: 'Firmen-PC', files: { [TAG]: tagSeite } });
  await expect.poll(() => strokeIds(page)).toEqual(['a', 'b']);
  const vorher = await viewOf(page);
  await ziehen(page, LEER, [520, 1200]);
  expect(await viewOf(page)).toEqual(vorher);
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);
  // Das Mausrad scrollt weiter, mit Strg zoomt es.
  await wheel(page, [600, 800], { dy: 120 });
  const gescrollt = await viewOf(page);
  expect(gescrollt.y).toBeCloseTo(vorher.y - 120, 0);
  await wheel(page, [600, 800], { dy: -200, ctrl: true });
  expect((await viewOf(page)).scale).toBeGreaterThan(gescrollt.scale);
});

test('the company PC never changes a stroke', async ({ page }) => {
  const repo = await openSeeded(page, DAY, { device: 'Firmen-PC', files: { [TAG]: tagSeite } });
  await expect.poll(() => strokeIds(page)).toEqual(['a', 'b']);
  const vorher = await strokes(page);
  await ziehen(page, ...UM_A);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a']);
  // Ziehen in der Auswahl verschiebt nichts: Es beginnt einen neuen Rahmen, hier um b.
  await ziehen(page, [150, 735], [90, 800]);
  expect((await auswahl(page))?.ids).toEqual(['b']);
  expect(await strokes(page)).toEqual(vorher);
  // Ein Finger im Rahmen zieht die Auswahl nicht, er verschiebt die Seite.
  const ansicht = await viewOf(page);
  await touch(page).stroke([
    [130, 780],
    [130, 700],
  ]);
  expect((await viewOf(page)).y).not.toBeCloseTo(ansicht.y, 0);
  expect((await auswahl(page))?.ids).toEqual(['b']);
  expect(await strokes(page)).toEqual(vorher);
  await page.keyboard.press('Escape');
  expect(await auswahl(page)).toBeNull();
  expect(await strokes(page)).toEqual(vorher);
  expect(await queued(page)).toEqual({});
  await sendToBackground(page);
  expect(repo.puts).toEqual([]);
});

test('a click outside or escape ends the selection', async ({ page }) => {
  await openSeeded(page, DAY, { device: 'Firmen-PC', files: { [TAG]: tagSeite } });
  await expect.poll(() => strokeIds(page)).toEqual(['a', 'b']);
  await ziehen(page, ...UM_A);
  await expect(menue(page)).toBeVisible();
  // Ein Klick in der Auswahl lässt sie stehen.
  await klick(page, AUF_A);
  expect((await auswahl(page))?.ids).toEqual(['a']);
  await expect(menue(page)).toBeVisible();
  // Ein Klick daneben beendet sie.
  await klick(page, LEER);
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);
  // Escape auch.
  await ziehen(page, ...UM_A);
  await expect(menue(page)).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);
  // Und ein Seitenwechsel.
  await ziehen(page, ...UM_A);
  await expect(menue(page)).toBeVisible();
  await go(page, NEXT_DAY);
  await waitForPageOf(page, 'tag', '2026-10-30');
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);
});

test('on the neighbour a drag does nothing, and a click only ends the selection or else opens it', async ({ page }) => {
  await openSeeded(page, DAY, { device: 'Firmen-PC', files: { [TAG]: tagSeite } });
  await expect.poll(() => strokeIds(page)).toEqual(['a', 'b']);
  await expect.poll(() => neighbors(page)).toEqual({ above: 0, below: 0 });
  await ziehen(page, ...UM_A);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a']);
  // Das Rad holt den Anfang des 30.10. unten ins Bild, die Mitte bleibt auf dem 29.10.
  const box = (await page.getByTestId('surface').boundingBox())!;
  const v = await viewOf(page);
  const mitte = (box.y + box.height / 2 - v.y) / v.scale;
  await wheel(page, [600, 800], { dy: (PAGE_H - 400 - mitte) * v.scale });
  await radRuhe(page);
  expect(await hash(page)).toBe(DAY);
  const naechster: Ort = [600, PAGE_H + PAGE_GAP + 150];
  const ansicht = await viewOf(page);
  // Ziehen auf dem 30.10. tut nichts.
  await ziehen(page, naechster, [500, PAGE_H + PAGE_GAP + 70]);
  expect(await viewOf(page)).toEqual(ansicht);
  expect((await auswahl(page))?.ids).toEqual(['a']);
  expect(await hash(page)).toBe(DAY);
  // Mit Auswahl beendet ein Klick dort nur sie, ohne Auswahl öffnet er den 30.10.
  await klick(page, naechster);
  expect(await auswahl(page)).toBeNull();
  expect(await hash(page)).toBe(DAY);
  await klick(page, naechster);
  await waitForPageOf(page, 'tag', '2026-10-30');
});

test('while the mouse holds a frame, the wheel opens the next day only after it is let go', async ({ page }) => {
  await openSeeded(page, DAY, { device: 'Firmen-PC', files: { [TAG]: tagSeite } });
  await expect.poll(() => neighbors(page)).toEqual({ above: 0, below: 0 });
  const a = await aufSchirm(page, LEER);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + 40, { steps: 4 });
  // Das Rad bringt die Mitte auf den 30.10. Solange die Maus hält, bleibt der 29.10. offen.
  const box = (await page.getByTestId('surface').boundingBox())!;
  const v = await viewOf(page);
  const mitte = (box.y + box.height / 2 - v.y) / v.scale;
  await wheel(page, [600, 800], { dy: (PAGE_H + PAGE_GAP / 2 + 8 - mitte) * v.scale });
  await radRuhe(page);
  expect(await hash(page)).toBe(DAY);
  await page.mouse.up();
  await waitForPageOf(page, 'tag', '2026-10-30');
});

test('a frame whose release never arrived disappears and selects nothing', async ({ page }) => {
  await openSeeded(page, DAY, { device: 'Firmen-PC', files: { [TAG]: tagSeite } });
  await expect.poll(() => strokeIds(page)).toEqual(['a', 'b']);
  // Die Maus zieht einen Rahmen um a, ihr Loslassen geht verloren (etwa außerhalb des Fensters): Die nächste Bewegung kommt ohne
  // gedrückte Taste. Der Rahmen verschwindet und wählt nichts aus, auch nicht, wenn das Loslassen doch noch ankommt.
  const maus = mouse(page);
  await maus.down(...UM_A[0]);
  await maus.move(...UM_A[1]);
  expect(await lassoDeckend(page)).toBeGreaterThan(0);
  await maus.hover(300, 900);
  expect(await lassoDeckend(page)).toBe(0);
  await maus.up(300, 900);
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);
  // Eine Auswahl von vorher bleibt, wie sie war: Ein Klick daneben, dessen Loslassen verloren geht, beendet sie nicht.
  await ziehen(page, ...UM_A);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a']);
  await maus.down(...LEER);
  await maus.hover(...LEER);
  await maus.up(...LEER);
  expect((await auswahl(page))?.ids).toEqual(['a']);
  await expect(menue(page)).toBeVisible();
});

test('over the page the mouse shows a crosshair on the company PC', async ({ page }) => {
  await openSeeded(page, DAY, { device: 'Firmen-PC', files: { [TAG]: tagSeite } });
  await expect.poll(() => strokeIds(page)).toEqual(['a', 'b']);
  expect(await zeigerUeber(page, LEER)).toBe('crosshair');
  expect(await zeigerUeber(page, AUF_A)).toBe('crosshair');
});

test('the iPad keeps moving the page with the mouse', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: tagSeite } });
  await expect.poll(() => strokeIds(page)).toEqual(['a', 'b']);
  // Der Mauszeiger bleibt die Hand zum Verschieben.
  expect(await zeigerUeber(page, LEER)).toBe('grab');
  const vorher = await viewOf(page);
  await ziehen(page, ...UM_A);
  const nachher = await viewOf(page);
  expect(nachher.y - vorher.y).toBeCloseTo(50 * vorher.scale, 0);
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);
});

test('a drag from the gap between pages does nothing on the company PC', async ({ page }) => {
  await openSeeded(page, DAY, { device: 'Firmen-PC', files: { [TAG]: tagSeite } });
  await expect.poll(() => strokeIds(page)).toEqual(['a', 'b']);
  await expect.poll(() => neighbors(page)).toEqual({ above: 0, below: 0 });
  // Die Lücke zwischen dem 29. und dem 30.10. liegt im Bild (die Seite ist 1590 Einheiten hoch).
  const luecke: Ort = [600, PAGE_H + PAGE_GAP / 2];
  const box = (await page.getByTestId('surface').boundingBox())!;
  const lc = await aufSchirm(page, luecke);
  expect(lc.y).toBeLessThan(box.y + box.height);
  const ansicht = await viewOf(page);
  const bis = await aufSchirm(page, [100, 700]); // der Rahmen von hier bis in die Lücke fasste a und b ein
  await page.mouse.move(lc.x, lc.y);
  await page.mouse.down();
  await page.mouse.move(bis.x, bis.y, { steps: 8 });
  // Kein Rahmen steht, und die Seite hat sich nicht bewegt.
  expect(await lassoDeckend(page)).toBe(0);
  expect(await viewOf(page)).toEqual(ansicht);
  await page.mouse.up();
  expect(await auswahl(page)).toBeNull();
  await expect(menue(page)).toHaveCount(0);
  expect(await viewOf(page)).toEqual(ansicht);
  expect(await hash(page)).toBe(DAY);
  expect(await strokeIds(page)).toEqual(['a', 'b']);
});

test("the iPad's second window still moves the page with the mouse", async ({ context, page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: tagSeite } });
  await expect.poll(() => strokeIds(page)).toEqual(['a', 'b']);
  // Das zweite Fenster des Geräts darf nicht schreiben, es zeigt nur. Die Maus ist dort trotzdem die Hand: Der Rahmen gehört dem Firmen-PC.
  const zweites = await context.newPage();
  await shareRepos(page, zweites);
  await zweites.goto(`/notizbuch/${DAY}`);
  await expect(zweites.getByText('Das Notizbuch ist schon in einem anderen Fenster offen.', { exact: true })).toBeVisible();
  await expect.poll(() => strokeIds(zweites)).toEqual(['a', 'b']);
  expect(await zeigerUeber(zweites, LEER)).toBe('grab');
  const vorher = await viewOf(zweites);
  await ziehen(zweites, ...UM_A);
  const nachher = await viewOf(zweites);
  expect(nachher.y - vorher.y).toBeCloseTo(50 * vorher.scale, 0);
  expect(await auswahl(zweites)).toBeNull();
  await expect(menue(zweites)).toHaveCount(0);
});
