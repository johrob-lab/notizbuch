import { expect, test as base, type Page } from '@playwright/test';
import { serializePage } from '../../src/ink/svg';
import type { Stroke } from '../../src/ink/types';
import { besprechungLayout, meetingLayout } from '../../src/pages/layouts';
import { openSeeded } from './helpers/app';
import { centerOf, inkNear, pen, viewOf } from './helpers/pointer';

// Ein Strich des Stifts, der von der Seite unter eine Karte läuft, endet an ihrem Rand, als hätte der Stift abgehoben, und bis
// zum Abheben schreibt der Stift nichts mehr. Der Radierer hört dort ebenso auf. Die Zeigerereignisse gehen wie beim eingefangenen
// Stift am iPad an die Schreibfläche, auch über einer Karte (tests/e2e/helpers/pointer.ts). Die Handschrift der vorbereiteten Punkte
// auf Notizseiten zählt nicht als Karte: Dort schreibt man weiter. Alles hier ist erfunden. Heute ist der 29.10.2026 (Wiener Zeit).

const test = base.extend<{ fixedToday: void; browserErrors: void }>({
  fixedToday: [
    async ({ page }, use) => {
      await page.clock.setFixedTime(new Date('2026-10-29T12:00:00+01:00'));
      await use();
    },
    { auto: true },
  ],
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

type At = [x: number, y: number];

const TODAY = '2026-10-29';
const DAY = `#/tag/${TODAY}`;
const TAG = `07 Anhänge/Notizbuch/2026/${TODAY} Tag.svg`;
const BASE = `${TODAY} 0800 Abstimmung Beispiel 2027`;
const PAGE1 = `07 Anhänge/Notizbuch/2026/${BASE} S1.svg`;
const NOTE = `05 Daily Notes/${TODAY}.md`;
const NOTE_TEXT = [
  '---',
  `date: ${TODAY}`,
  '---',
  `# ${TODAY}`,
  '',
  '## Besprechungen (vorbereitet)',
  '',
  '### 08:00 Abstimmung Beispiel 2027',
  'Quelle: Einladung',
  '**Vorbereitung**',
  '- [ ] Muster für die Liste anlegen',
  '- [ ] Beispiel nachtragen',
  '- [x] Termin fixiert',
  '- Hinweis ohne Kästchen',
  '',
].join('\n');

const KALENDER = 'section[aria-label="Kalender"]';
const OPEN_CARD = 'section.vorbereitet-karte';
const HANDSCHRIFT = 'section.karte.vorbereitet';
const BOX = '[role="checkbox"][aria-label="Muster für die Liste anlegen"]';

const hashOf = (n: number) => `#/besprechung/${encodeURIComponent(BASE)}/${n}`;
const knopf = (page: Page) => page.getByRole('button', { name: /^Vorbereitet/ });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const strokeCount = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes.length);
const strokeIds = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes.map((s) => s.id));

/** Ob an diesem Ort der Seite (Seiteneinheiten) zuoberst etwas aus `selector` liegt, so wie ein Zeiger es dort träfe. */
const onTopAt = (page: Page, selector: string, at: At) =>
  page.evaluate(
    ({ sel, at: [x, y] }) => {
      const c = window.__notizbuch.toClient(x, y);
      return document.elementFromPoint(c.x, c.y)?.closest(sel) != null;
    },
    { sel: selector, at },
  );

/** Die Punkte der Striche der offenen Seite, gerundet auf ganze Seiteneinheiten. */
const punkte = (page: Page) =>
  page.evaluate(() => window.__notizbuch.currentPage().strokes.map((s) => s.pts.map((p) => [Math.round(p.x), Math.round(p.y)])));

/**
 * Ein Strich des Stifts, bei dem ein `pointermove` mehrere zusammengefasste Punkte trägt (`getCoalescedEvents`), wie Safari sie bei
 * schnellem Schreiben schickt: aufsetzen bei `down`, ein Ereignis mit den Punkten `gruppe`, abheben beim letzten. Die Ereignisse
 * sind gebaut wie in tests/e2e/helpers/pointer.ts.
 */
async function zusammengefasst(page: Page, down: At, gruppe: At[]): Promise<void> {
  await page.evaluate(
    ({ down: start, gruppe: weg }) => {
      const flaeche = document.querySelector('canvas[data-layer="live"]')!;
      const ereignis = (type: string, [x, y]: [number, number]) => {
        const c = window.__notizbuch.toClient(x, y);
        return new PointerEvent(type, {
          pointerId: 11,
          pointerType: 'pen',
          isPrimary: true,
          pressure: 0.5,
          width: 1,
          height: 1,
          clientX: c.x,
          clientY: c.y,
          button: type === 'pointermove' ? -1 : 0,
          buttons: type === 'pointerup' ? 0 : 1,
          bubbles: true,
          cancelable: true,
          composed: true,
        });
      };
      flaeche.dispatchEvent(ereignis('pointerdown', start));
      const einzeln = weg.map((p) => ereignis('pointermove', p));
      const bewegung = ereignis('pointermove', weg[weg.length - 1]);
      Object.defineProperty(bewegung, 'getCoalescedEvents', { value: () => einzeln });
      flaeche.dispatchEvent(bewegung);
      flaeche.dispatchEvent(ereignis('pointerup', weg[weg.length - 1]));
    },
    { down, gruppe },
  );
}

/** Ein Ort des Bildschirms (Punkte) in Seiteneinheiten. */
async function onPage(page: Page, at: { x: number; y: number }): Promise<At> {
  const v = await viewOf(page);
  return [(at.x - v.x) / v.scale, (at.y - v.y) / v.scale];
}

/** Eine Seite der Besprechung: Notizseite, mit `tabelle` die Tabellenseite. */
function meetingPageText(n: number, art?: 'tabelle'): string {
  const meta: Record<string, string> = { thema: 'Abstimmung Beispiel 2027', datum: TODAY, zeit: '08:00', ort: '', projekt: '', seitennr: String(n) };
  if (art) meta.art = art;
  const layout = art ? meetingLayout(meta) : besprechungLayout(meta);
  return serializePage({ kind: 'besprechung', key: BASE, meta, strokes: [] }, layout.fields, layout.background());
}

/** Ein gerader Strich des Kugelschreibers von `from` nach `to` (Seiteneinheiten). */
function line(id: string, from: At, to: At): Stroke {
  return {
    id,
    tool: 'kugel',
    color: 'schwarz',
    widthMm: 0.2,
    t: 1000,
    w: 1.2,
    pts: [
      { x: from[0], y: from[1], w: 1.2 },
      { x: to[0], y: to[1], w: 1.2 },
    ],
  };
}

// ---------- Karte „Vorbereitet“ auf einer Tabellenseite ----------

/** Zeile 1 der Tabelle (zwischen den Linien bei 248 und 296): Dort ist das Papier leer. */
const ZEILE_1 = 272;
/** Vor dem linken Rand der offenen Karte (sie beginnt bei 1200 Punkten Breite etwa bei x = 682) und in ihr. */
const VOR_DEM_RAND: At = [620, ZEILE_1];
const IN_DER_KARTE: At = [780, ZEILE_1];

test('ein Strich von der Seite in die offene Karte Vorbereitet endet an ihrem Rand', async ({ page }) => {
  await openSeeded(page, hashOf(1), { files: { [PAGE1]: meetingPageText(1, 'tabelle'), [NOTE]: NOTE_TEXT } });
  await knopf(page).click();
  await expect(page.locator(OPEN_CARD)).toBeVisible();
  expect(await onTopAt(page, OPEN_CARD, IN_DER_KARTE)).toBe(true);
  expect(await onTopAt(page, OPEN_CARD, [650, ZEILE_1])).toBe(false);

  // Schnell und mit wenigen Punkten: Der letzte springt vom Papier weit in die Karte hinein.
  await pen(page, { speed: 3 }).stroke([
    [400, ZEILE_1],
    [650, ZEILE_1],
    [900, ZEILE_1],
  ]);
  expect(await strokeCount(page)).toBe(1);
  expect(await inkNear(page, VOR_DEM_RAND)).toBeGreaterThan(0);
  expect(await inkNear(page, IN_DER_KARTE)).toBe(0);
  await expect(page.locator(OPEN_CARD)).toBeVisible();
});

// ---------- Karten der Tagesseite ----------

// Die Karte „Kalender“ liegt bei x 700 bis 1088 und y 144 bis 400. Darüber steht der Kopf der Seite, rechts vom Titel ist das
// Papier dort leer.
/** Hinein: vom Kopf senkrecht nach unten in die Karte. */
const HINEIN: At[] = [
  [780, 30],
  [780, 120],
  [780, 260],
];
/** Ohne Abheben weiter in der Karte und wieder hinaus in den Kopf. */
const HINAUS: At[] = [
  [950, 300],
  [950, 120],
  [1040, 30],
];

test('ein Strich in eine Karte der Tagesseite endet an ihrem Rand, zurück auf der Seite schreibt er erst nach dem Abheben', async ({ page }) => {
  await openSeeded(page, DAY);
  await expect(page.locator(KALENDER)).toBeVisible();
  expect(await onTopAt(page, KALENDER, [780, 260])).toBe(true);
  expect(await onTopAt(page, KALENDER, [780, 120])).toBe(false);
  expect(await onTopAt(page, KALENDER, [950, 120])).toBe(false);

  await pen(page).stroke([...HINEIN, ...HINAUS]);
  expect(await strokeCount(page)).toBe(1);
  expect(await inkNear(page, [780, 80])).toBeGreaterThan(0); // vor dem Rand
  expect(await inkNear(page, [780, 250])).toBe(0); // in der Karte
  expect(await inkNear(page, [950, 280])).toBe(0);
  expect(await inkNear(page, [995, 75])).toBe(0); // zurück auf der Seite, ohne abzuheben

  // Nach dem Abheben schreibt derselbe Weg auf der Seite wie sonst.
  await pen(page).stroke(HINAUS.slice(1));
  expect(await strokeCount(page)).toBe(2);
  expect(await inkNear(page, [995, 75])).toBeGreaterThan(0);
});

test('ein Strich, der unter einer Karte aufsetzt, schreibt erst nach dem Verlassen und endet beim Wiedereintritt', async ({ page }) => {
  await openSeeded(page, DAY);
  await expect(page.locator(KALENDER)).toBeVisible();
  expect(await onTopAt(page, KALENDER, [1000, 300])).toBe(true);
  expect(await onTopAt(page, KALENDER, [850, 260])).toBe(true);
  expect(await onTopAt(page, KALENDER, [1000, 120])).toBe(false);
  // Das Aufsetzen kommt hier bei der Fläche an, obwohl die Karte dort liegt (am Gerät nähme die Karte es an).
  await pen(page).stroke([
    [1000, 300],
    [1000, 280],
    [1000, 120],
    [850, 60],
    [850, 260],
    [760, 60],
  ]);
  const striche = await punkte(page);
  expect(striche).toHaveLength(1);
  expect(striche[0][0]).toEqual([1000, 120]); // beginnt beim Verlassen der Karte
  expect(Math.max(...striche[0].map(([, y]) => y))).toBeLessThan(144); // unter der Karte keine Tinte
  expect(Math.min(...striche[0].map(([x]) => x))).toBeGreaterThanOrEqual(840); // nach dem Wiedereintritt nichts mehr
});

test('endet ein Strich mitten in zusammengefassten Stiftpunkten, zählt kein Punkt danach', async ({ page }) => {
  await openSeeded(page, DAY);
  await expect(page.locator(KALENDER)).toBeVisible();
  await zusammengefasst(page, [780, 30], [
    [780, 80],
    [780, 120],
    [780, 260],
    [700, 120],
    [650, 100],
  ]);
  const striche = await punkte(page);
  expect(striche).toHaveLength(1);
  expect(Math.max(...striche[0].map(([, y]) => y))).toBeLessThan(144);
  expect(Math.min(...striche[0].map(([x]) => x))).toBe(780); // die Punkte nach dem Rand (bei 700 und 650) zählen nicht
  // Danach schreibt der Stift wie sonst.
  await pen(page).stroke([
    [650, 60],
    [650, 100],
  ]);
  expect(await strokeCount(page)).toBe(2);
});

test('der Radierer hört am Rand einer Karte auf', async ({ page }) => {
  // Ein Strich liegt unter der Karte „Kalender“ (aus der Datei, etwa von einem anderen Gerät), einer im Kopf darüber.
  const unter = line('unter', [850, 300], [1000, 300]);
  const aussen = line('aussen', [880, 60], [960, 60]);
  await openSeeded(page, DAY, { files: { [TAG]: serializePage({ kind: 'tag', key: TODAY, meta: {}, strokes: [unter, aussen] }, [], '') } });
  await expect(page.locator(KALENDER)).toBeVisible();
  expect(await strokeIds(page)).toEqual(['unter', 'aussen']);
  expect(await onTopAt(page, KALENDER, [920, 300])).toBe(true);
  await button(page, 'Radierer').click();
  await expect(button(page, 'Radierer')).toHaveAttribute('aria-pressed', 'true');

  // Von oben über den Strich im Kopf und weiter in die Karte bis über den Strich darunter.
  await pen(page).stroke([
    [920, 20],
    [920, 130],
    [920, 250],
    [920, 330],
  ]);
  expect(await strokeIds(page)).toEqual(['unter']);
  await expect.poll(() => inkNear(page, [900, 60])).toBe(0); // das Bild folgt im nächsten Bildwechsel
  expect(await inkNear(page, [900, 300])).toBeGreaterThan(0);
});

// ---------- Handschrift der vorbereiteten Punkte ----------

test('über der Handschrift der vorbereiteten Punkte auf einer Notizseite schreibt der Stift weiter', async ({ page }) => {
  await openSeeded(page, hashOf(1), { files: { [PAGE1]: meetingPageText(1), [NOTE]: NOTE_TEXT } });
  await expect(page.locator(HANDSCHRIFT)).toBeVisible();
  await expect(page.locator(BOX)).toBeVisible();
  // Quer über ein Kästchen: Es nimmt Zeiger an (zum Abhaken), die Handschrift um es herum nicht.
  const [x, y] = await onPage(page, await centerOf(page, BOX));
  expect(await onTopAt(page, BOX, [x, y])).toBe(true);
  expect(await onTopAt(page, HANDSCHRIFT, [x + 200, y])).toBe(false);

  await pen(page).stroke([
    [x - 80, y],
    [x, y],
    [x + 120, y],
    [x + 240, y],
  ]);
  expect(await strokeCount(page)).toBe(1);
  expect(await inkNear(page, [x + 220, y])).toBeGreaterThan(0);
});
