import { expect, test as base, type Page } from '@playwright/test';
import { SCHRIFT } from '../../src/handschrift/glyphen';
import { serializePage } from '../../src/ink/svg';
import type { Stroke } from '../../src/ink/types';
import { HANDSCHRIFT_PFAD } from '../../src/lib/filenames';
import { VORSCHAU_RAHMEN, VORSCHAU_SATZ, VORSCHAU_TEXT, ZEICHEN, grundlinieY, kaestchen } from '../../src/pages/handschrift';
import { MEETING_LINE, besprechungLayout, handschriftLayout, vorbereitetRect } from '../../src/pages/layouts';
import { bringToForeground, changeStoredSettings, networkBack, openSeeded, queued, sendToBackground } from './helpers/app';
import { mockClaude } from './helpers/claude';
import { pen, topOfColor, viewOf, type PathPoint } from './helpers/pointer';

// Das Alphabet-Blatt „Eigene Handschrift“: Aus den Strichen in seinen Kästchen baut die App eine Schrift. Die Vorschau unten auf
// dem Blatt zeigt den Probesatz darin, die Einstellungen zählen die Zeichen und öffnen das Blatt, und die vorbereiteten Punkte der
// Besprechungen stehen in ihr. Das Blatt geht nie an Claude.
// GitHub antwortet aus einem Repo im Speicher (tests/e2e/helpers/app.ts), Claude aus tests/e2e/helpers/claude.ts: Es geht keine
// Anfrage ins Netz. Alles hier ist erfunden. Heute ist in allen Tests der 29.10.2026 (Wiener Zeit).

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

test.use({ serviceWorkers: 'block', viewport: { width: 1200, height: 1700 } });

const DAY = '#/tag/2026-10-29';
const BLATT = '#/handschrift';
const KI_KEY = 'sk-ant-test-0000';
/** So heißt jede Schrift, die die App aus dem Blatt baut, in CSS mit Anführungszeichen. */
const EIGENE = /^"Eigene Handschrift \d+"/;
/** Die Farbe der vorbereiteten Punkte und der Vorschau, `#1f4fa3`. */
const TINTE: [number, number, number] = [0x1f, 0x4f, 0xa3];

/** Ein Ort in Kästchen `i` (Seiteneinheiten): `dx` rechts vom linken Rand, `dy` über der Grundlinie. */
const imKaestchen = (i: number, dx: number, dy: number): PathPoint => [kaestchen(i)[0] + dx, grundlinieY(i) - dy];
/** Ein „a“ als senkrechter Strich in Kästchen 0, von 26 bis 2 Einheiten über der Grundlinie. */
const SENKRECHT: PathPoint[] = [imKaestchen(0, 42, 26), imKaestchen(0, 42, 14), imKaestchen(0, 42, 2)];
/** Ein „a“ als waagrechter Strich in Kästchen 0, 30 Einheiten lang, 8 über der Grundlinie. */
const WAAGRECHT: PathPoint[] = [imKaestchen(0, 27, 8), imKaestchen(0, 42, 8), imKaestchen(0, 57, 8)];
/** Der Radierer quer über `SENKRECHT`. */
const QUER: PathPoint[] = [imKaestchen(0, 20, 14), imKaestchen(0, 64, 14)];
/** Eine Schlinge des Lassos um `SENKRECHT`, ganz in Kästchen 0. */
const SCHLINGE: PathPoint[] = [imKaestchen(0, 18, 44), imKaestchen(0, 68, 44), imKaestchen(0, 68, -12), imKaestchen(0, 18, -12), imKaestchen(0, 18, 44)];

/** Ein Strich mit dem Kugelschreiber in Kästchen `i`: senkrecht, 20 Einheiten hoch, auf der Grundlinie. */
function senkrecht(id: string, i: number): Stroke {
  const [x] = kaestchen(i);
  const y = grundlinieY(i);
  return {
    id,
    tool: 'kugel',
    color: 'schwarz',
    widthMm: 0.2,
    t: 1000,
    w: 1.2,
    pts: [
      { x: x + 40, y: y - 20, w: 1.2 },
      { x: x + 40, y, w: 1.2 },
    ],
  };
}

/** Ein Strich durch diese Punkte (Seiteneinheiten), mit dem Kugelschreiber, wenn `stift` nichts anderes sagt. */
function strich(id: string, punkte: PathPoint[], stift: Partial<Stroke> = {}): Stroke {
  const w = stift.w ?? 1.2;
  return { id, tool: 'kugel', color: 'schwarz', widthMm: 0.2, t: 1000, w, ...stift, pts: punkte.map(([x, y]) => ({ x, y, w })) };
}

/** Die Datei des Blatts mit diesen Strichen, wie die App sie schreibt. */
function blattText(striche: Stroke[]): string {
  const layout = handschriftLayout();
  return serializePage({ kind: 'handschrift', key: 'blatt', meta: {}, strokes: striche }, layout.fields, layout.background());
}

const go = (page: Page, hash: string) => page.evaluate((h) => void (window.location.hash = h), hash);
const amBlatt = (page: Page) => page.waitForFunction(() => window.__notizbuch?.currentPage?.().kind === 'handschrift');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const striche = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes);
const abschnitt = (page: Page) => page.getByRole('region', { name: 'Eigene Handschrift', exact: true });
const zaehlt = (page: Page, text: string) => expect(abschnitt(page).getByText(text, { exact: true })).toBeVisible();
const schalter = (page: Page) => page.getByRole('group', { name: 'Vorbereitete Punkte in eigener Handschrift' });
const vorschau = (page: Page) => page.getByRole('region', { name: 'Vorschau eigene Handschrift', exact: true });
/** Die Familie, die die Vorschau selbst setzt (`style.fontFamily`): leer ohne eigene Schrift. */
const familieDerVorschau = (page: Page) => vorschau(page).evaluate((el) => (el as HTMLElement).style.fontFamily);
/** Die eigenen Schriften, die der Browser gerade kennt (`document.fonts`), ohne Anführungszeichen. */
const eigeneSchriften = (page: Page) =>
  page.evaluate(() => [...document.fonts].map((f) => f.family.replace(/"/g, '')).filter((f) => f.startsWith('Eigene Handschrift')));

/** Wartet, bis die Vorschau eine eigene Familie hat, und gibt sie zurück, wie CSS sie schreibt (`"Eigene Handschrift 1"`). */
async function eigeneFamilie(page: Page): Promise<string> {
  await expect.poll(() => familieDerVorschau(page)).toMatch(EIGENE);
  return EIGENE.exec(await familieDerVorschau(page))![0];
}

/** Wie breit `zeichen` in `familie` ist, mit Stärke und Größe der vorbereiteten Punkte (500, 32 Einheiten). */
const breite = (page: Page, familie: string, zeichen: string) =>
  page.evaluate(
    ({ f, z }) => {
      const context = document.createElement('canvas').getContext('2d')!;
      context.font = `500 32px ${f}`;
      return context.measureText(z).width;
    },
    { f: familie, z: zeichen },
  );

/** So viel größer als auf dem Blatt stehen die Zeichen in den Karten: 1 em ist dort 32 Einheiten groß. */
const MASSSTAB = 32 / SCHRIFT.groesse;

/** So breit wird ein Zeichen aus einem einzigen Strich in den Karten: der Strich mit seiner Breite, dazu links und rechts der Rand. */
function breiteAus(s: Stroke): number {
  const xs = s.pts.map((p) => p.x);
  return (Math.max(...xs) - Math.min(...xs) + s.w + 2 * SCHRIFT.rand) * MASSSTAB;
}

/** Das „a“ in der eigenen Schrift ist so breit, wie es aus dem einen Strich auf dem Blatt werden soll, auf 0,5 genau. */
async function aFolgtDemStrich(page: Page): Promise<void> {
  const familie = await eigeneFamilie(page);
  const [strich] = await striche(page);
  expect(Math.abs((await breite(page, familie, 'a')) - breiteAus(strich))).toBeLessThanOrEqual(0.5);
}

const zuDenEinstellungen = async (page: Page) => {
  await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
  await expect(abschnitt(page)).toBeVisible();
};
const zumBlatt = async (page: Page) => {
  await abschnitt(page).getByRole('link', { name: 'Blatt öffnen', exact: true }).click();
  await amBlatt(page);
};

test('the settings open the sheet and count the characters', async ({ page }) => {
  await openSeeded(page, DAY);
  await go(page, '#/einstellungen');
  await zaehlt(page, '0 von 89 Zeichen geschrieben.');
  await expect(schalter(page).getByRole('radio', { name: 'an', exact: true })).toBeChecked();
  await expect(schalter(page)).toHaveAccessibleDescription('Noch keine Zeichen auf dem Blatt: Die Punkte stehen in der fertigen Schrift.');

  await zumBlatt(page);
  expect(await page.evaluate(() => window.location.hash)).toBe(BLATT);
  expect(await page.evaluate(() => window.__notizbuch.currentPage().kind)).toBe('handschrift');
  await expect(vorschau(page)).toHaveText(VORSCHAU_SATZ);
  expect(await familieDerVorschau(page)).toBe('');
  // Das Blatt ist keine Seite des Kalenders: Es hat keine Monatsreiter.
  await expect(page.getByRole('navigation', { name: 'Monate' })).toHaveCount(0);
});

test('until the sheet is read the settings say so', async ({ page }) => {
  // Ohne Netz und ohne Kopie lässt sich das Blatt nicht lesen: Die App fragt wieder, sobald das Netz zurück ist.
  const repo = await openSeeded(page, DAY, { offline: true });
  await go(page, '#/einstellungen');
  await zaehlt(page, 'Das Blatt wird gelesen.');
  await expect(schalter(page)).toHaveAccessibleDescription('');
  repo.offline = false;
  await networkBack(page);
  await zaehlt(page, '0 von 89 Zeichen geschrieben.');
});

test('a character on the sheet turns into the own font', async ({ page }) => {
  await openSeeded(page, BLATT);
  await pen(page).stroke(SENKRECHT);
  await aFolgtDemStrich(page);
  await expect.poll(async () => (await queued(page))[HANDSCHRIFT_PFAD] ?? '').toContain(' data-seite="handschrift"');
  expect((await queued(page))[HANDSCHRIFT_PFAD]).toContain('data-feld="zeichen-0"');

  await zuDenEinstellungen(page);
  await zaehlt(page, '1 von 89 Zeichen geschrieben.');
});

test('with the switch off the sheet still shows the own font, and leaving it takes the font away', async ({ page }) => {
  // Der Schalter gilt nur für die vorbereiteten Punkte: Auf dem Blatt zeigt die Vorschau die eigene Schrift trotzdem.
  await openSeeded(page, BLATT, { settings: { handschrift: false } });
  await pen(page).stroke(SENKRECHT);
  await aFolgtDemStrich(page);
  // Wer das Blatt verlässt, hat wieder nur die fertige Schrift.
  await go(page, DAY);
  await page.waitForFunction(() => window.__notizbuch?.currentPage?.().kind === 'tag');
  await expect.poll(() => eigeneSchriften(page)).toEqual([]);
});

test('undo and the eraser take a character out again', async ({ page }) => {
  await openSeeded(page, BLATT);
  await pen(page).stroke(SENKRECHT);
  await eigeneFamilie(page);

  // Rückgängig nimmt das Zeichen aus der Schrift, die Vorschau steht in der fertigen. Wiederholen bringt es zurück.
  await button(page, 'Rückgängig').click();
  await expect.poll(() => familieDerVorschau(page)).toBe('');
  await button(page, 'Wiederholen').click();
  await eigeneFamilie(page);
  // Noch einmal zurück, dann zählen die Einstellungen kein Zeichen mehr. (Erst jetzt: Wer die Seite verlässt, beendet ihren Verlauf.)
  await button(page, 'Rückgängig').click();
  await expect.poll(() => familieDerVorschau(page)).toBe('');
  await zuDenEinstellungen(page);
  await zaehlt(page, '0 von 89 Zeichen geschrieben.');
  await zumBlatt(page);
  expect(await striche(page)).toEqual([]);

  // Neu geschrieben gilt es wieder. Der Radierer nimmt es heraus, und ein neues „a“ gilt danach.
  await pen(page).stroke(SENKRECHT);
  await eigeneFamilie(page);
  await button(page, 'Radierer').click();
  await button(page, 'Ganzer Strich').click();
  await expect(button(page, 'Ganzer Strich')).toHaveAttribute('aria-pressed', 'true');
  await pen(page).stroke(QUER);
  await expect.poll(async () => (await striche(page)).length).toBe(0);
  await expect.poll(() => familieDerVorschau(page)).toBe('');
  await button(page, 'Kugelschreiber').click();
  await pen(page).stroke(WAAGRECHT);
  await aFolgtDemStrich(page);
});

test('opening the sheet does not build the font again', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [HANDSCHRIFT_PFAD]: blattText([senkrecht('blatt-a', 0)]) } });
  // Die App baut die Schrift beim Start aus dem Blatt.
  await expect.poll(() => eigeneSchriften(page)).toEqual(['Eigene Handschrift 1']);
  await go(page, BLATT);
  await amBlatt(page);
  expect(await familieDerVorschau(page)).toMatch(/^"Eigene Handschrift 1"/);
  // Das Blatt hat sich nicht geändert: Nach der Pause (500 ms) und dem Bau gibt es noch immer nur die erste Schrift.
  await page.waitForTimeout(1500);
  expect(await eigeneSchriften(page)).toEqual(['Eigene Handschrift 1']);
  expect(await familieDerVorschau(page)).toMatch(/^"Eigene Handschrift 1"/);
});

test('erasing every stroke of a sheet read from the file takes the font away', async ({ page }) => {
  // Beim Öffnen meldet die Seite die leere Seite, bevor die Datei gelesen ist: Die zählt nicht. Ist danach alles radiert, zählt sie.
  await openSeeded(page, BLATT, { files: { [HANDSCHRIFT_PFAD]: blattText([senkrecht('blatt-a', 0)]) } });
  await eigeneFamilie(page);
  await expect.poll(async () => (await striche(page)).length).toBe(1);

  await button(page, 'Radierer').click();
  await button(page, 'Ganzer Strich').click();
  await expect(button(page, 'Ganzer Strich')).toHaveAttribute('aria-pressed', 'true');
  await pen(page).stroke(QUER);
  await expect.poll(async () => (await striche(page)).length).toBe(0);
  await expect.poll(() => familieDerVorschau(page)).toBe('');
  await expect.poll(() => eigeneSchriften(page)).toEqual([]);

  await zuDenEinstellungen(page);
  await zaehlt(page, '0 von 89 Zeichen geschrieben.');
  await expect(schalter(page)).toHaveAccessibleDescription('Noch keine Zeichen auf dem Blatt: Die Punkte stehen in der fertigen Schrift.');
});

test('the preview shows a tall letter whole and nothing above its frame', async ({ page }) => {
  // Der Probesatz beginnt mit „Üb“. Das „Ü“ reicht auf dem Blatt bis zur oberen Linie (42 über der Grundlinie, mit dem runden Ende), in
  // der Vorschau also knapp 52. Das „b“ ist viel zu hoch geraten, 82: Es endet im Rahmen der Vorschau, darüber stehen die Kästchen.
  const UE = ZEICHEN.indexOf('Ü');
  const B = ZEICHEN.indexOf('b');
  const blatt = blattText([
    strich('blatt-hoch', [imKaestchen(UE, 42, 40), imKaestchen(UE, 42, 0)], { w: 4 }),
    strich('blatt-zu-hoch', [imKaestchen(B, 42, 80), imKaestchen(B, 42, 0)], { w: 4 }),
  ]);
  await openSeeded(page, BLATT, { files: { [HANDSCHRIFT_PFAD]: blatt } });
  await eigeneFamilie(page);

  // Die Grundlinie der ersten Zeile liegt knapp 32 Einheiten unter dem oberen Rand des Texts, beide Zeichen sind gleich breit.
  const [x, y] = VORSCHAU_TEXT;
  const grundlinie = y + 31.6;
  const breit = (4 + 2 * SCHRIFT.rand) * MASSSTAB;
  /** Wo das Zeichen `n` der Vorschau oben endet (Seiteneinheiten), gesucht bis 120 Einheiten über der Grundlinie. */
  const spitze = async (n: number): Promise<number> => {
    const { x: links, y: oben, scale } = await viewOf(page);
    const clip = { x: links + (x + n * breit) * scale, y: oben + (grundlinie - 120) * scale, width: breit * scale, height: 120 * scale };
    return grundlinie - 120 + 120 * ((await topOfColor(page, clip, TINTE)) ?? 1);
  };
  const linieDarueber = grundlinie - 42 * MASSSTAB;
  await expect.poll(async () => Math.abs((await spitze(0)) - linieDarueber)).toBeLessThanOrEqual(1);
  const zuHoch = await spitze(1);
  expect(zuHoch).toBeLessThan(linieDarueber - 10);
  expect(zuHoch).toBeGreaterThanOrEqual(VORSCHAU_RAHMEN[1]);
});

test('nothing on the sheet goes to Claude', async ({ page }) => {
  await mockClaude(page);
  await openSeeded(page, DAY, { settings: { kiKey: KI_KEY, pruefen: true } });
  const leiste = page.locator('.leiste');
  await expect(leiste.getByRole('button', { name: 'Frag Claude', exact: true })).toHaveCount(1);
  await expect(leiste.getByRole('button', { name: 'Prüfen', exact: true })).toHaveCount(1);
  // Ein offenes Fenster „Frag Claude“ ist auf dem Blatt weg, wie in den Einstellungen.
  const fenster = page.locator('.frag-fenster');
  await leiste.getByRole('button', { name: 'Frag Claude', exact: true }).click();
  await expect(fenster).toBeVisible();

  await go(page, BLATT);
  await amBlatt(page);
  await expect(fenster).toBeHidden();
  await expect(page.getByRole('toolbar', { name: 'Werkzeuge' })).toBeVisible();
  await expect(button(page, 'Frag Claude')).toHaveCount(0);
  await expect(button(page, 'Prüfen')).toHaveCount(0);

  await pen(page).stroke(SENKRECHT);
  await button(page, 'Lasso').click();
  await pen(page).stroke(SCHLINGE);
  await expect.poll(async () => (await page.evaluate(() => window.__notizbuch.auswahl()))?.ids.length).toBe(1);
  const menue = page.getByRole('toolbar', { name: 'Auswahl' });
  await expect(menue.getByRole('button', { name: 'Als Bild kopieren', exact: true })).toBeVisible();
  await expect(menue.getByRole('button', { name: 'Als Text kopieren', exact: true })).toHaveCount(0);
  await expect(menue.getByRole('button', { name: 'Claude fragen', exact: true })).toHaveCount(0);
});

// ---------- Vorbereitete Punkte ----------

test.describe('vorbereitete Punkte', () => {
  // Besprechung, Seiten und Tagesnotiz wie in vorbereitet.spec.ts. Die Karte „Vorbereitete Punkte“ steht in der eigenen Schrift,
  // wenn das Blatt Zeichen hat und der Schalter an ist, sonst in der fertigen.
  const TODAY = '2026-10-29';
  const BASE = `${TODAY} 0800 Abstimmung Beispiel 2027`;
  const PAGE1 = `07 Anhänge/Notizbuch/2026/${BASE} S1.svg`;
  const PAGE2 = `07 Anhänge/Notizbuch/2026/${BASE} S2.svg`;
  const NOTE = `05 Daily Notes/${TODAY}.md`;
  const TASK = '- [ ] Liste der Sperren prüfen';
  /** Die Tagesnotiz mit diesen Zeilen im Block der Besprechung. */
  const notiz = (zeilen: string[]) =>
    ['---', `date: ${TODAY}`, '---', `# ${TODAY}`, '', '## Besprechungen (vorbereitet)', '', '### 08:00 Abstimmung Beispiel 2027', ...zeilen, ''].join('\n');
  const NOTE_TEXT = notiz(['Quelle: Einladung', '**Sperren 2027**', TASK, '- [x] Termin fixiert', '- Hinweis ohne Kästchen']);

  function pageText(n: number): string {
    const meta = { thema: 'Abstimmung Beispiel 2027', datum: TODAY, zeit: '08:00', ort: '', projekt: '', seitennr: String(n) };
    const layout = besprechungLayout(meta);
    return serializePage({ kind: 'besprechung', key: BASE, meta, strokes: [] }, layout.fields, layout.background());
  }

  const files = { [PAGE1]: pageText(1), [PAGE2]: pageText(2), [NOTE]: NOTE_TEXT };

  /** Ein volles Blatt: in jedem Kästchen ein senkrechter Strich, jedes Zeichen gleich schmal. */
  const VOLL = blattText(ZEICHEN.map((_, i) => senkrecht(`blatt-${i}`, i)));
  /** Ein breites „a“: ein waagrechter Strich, 70 Einheiten lang, auf der Grundlinie von Kästchen 0. */
  const BREITES_A = strich('blatt-breit', [imKaestchen(0, 7, 0), imKaestchen(0, 77, 0)]);
  /** Ein hohes „l“: ein senkrechter Strich in Kästchen 11, 4 Einheiten breit, von der Grundlinie bis 40 Einheiten darüber. */
  const HOHES_L = strich('blatt-hoch', [imKaestchen(11, 42, 40), imKaestchen(11, 42, 0)], { w: 4 });
  /** Knapp unter der letzten Reihe der Kästchen, über der Vorschau. */
  const UNTER_DEM_RASTER = kaestchen(ZEICHEN.length - 1)[1] + kaestchen(ZEICHEN.length - 1)[3] + 12;
  /** Ein Blatt ohne Zeichen: Ein Textmarker zählt nie, und ein Strich unter dem Raster liegt in keinem Kästchen. */
  const OHNE_ZEICHEN = blattText([
    strich('blatt-marker', [imKaestchen(0, 10, 10), imKaestchen(0, 70, 10)], { tool: 'textmarker', color: 'gelb', widthMm: 4.5, w: 27 }),
    strich('blatt-unten', [
      [300, UNTER_DEM_RASTER],
      [360, UNTER_DEM_RASTER],
    ]),
  ]);

  const hashOf = (n: number) => `#/besprechung/${encodeURIComponent(BASE)}/${n}`;
  const checkbox = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });
  const karte = (page: Page) => page.getByRole('region', { name: 'Vorbereitete Punkte' });
  const weiterAufSeite2 = (page: Page) => karte(page).getByText('weiter auf Seite 2');
  /** Die Familie, die die Karte selbst setzt (`style.fontFamily`): leer ohne eigene Schrift. */
  const familieDerKarte = (page: Page) => karte(page).evaluate((el) => (el as HTMLElement).style.fontFamily);
  /** Die eigene Familie der Karte, wie CSS sie schreibt (`"Eigene Handschrift 1"`), `null` ohne eigene Schrift. */
  const eigeneDerKarte = async (page: Page) => EIGENE.exec(await familieDerKarte(page))?.[0] ?? null;

  /** Oberkante (vom oberen Rand der Karte), Höhe und Breite des Texts `text` in der Karte in Bildschirmpunkten, an einem `Range` um ihn. */
  const rahmen = (page: Page, text: string) =>
    karte(page).evaluate((el, t) => {
      const span = [...el.querySelectorAll('li > span')].find((s) => s.textContent === t)!;
      const range = document.createRange();
      range.selectNodeContents(span);
      const r = range.getBoundingClientRect();
      return { top: r.top - el.getBoundingClientRect().top, height: r.height, width: r.width };
    }, text);

  /**
   * Wie weit die Schrift oben über die erste Zeile der Karte auf dieser Seite hinausragt, in Einheiten, 0 ohne. Gesucht wird in einem
   * Streifen direkt über der Zeile, 30 Einheiten hoch und so breit wie ihr Text.
   */
  async function ueberDerErstenZeile(page: Page): Promise<number> {
    const HOEHE = 30;
    const streifen = await karte(page).evaluate((el, hoehe) => {
      const rahmen = el.getBoundingClientRect();
      const s = rahmen.height / (el as HTMLElement).offsetHeight;
      // Die erste Zeile dieser Seite. Auf einer Folgeseite stehen die Zeilen davor, nach oben geschoben, über der Karte.
      const zeile = [...el.querySelectorAll('li')].find((li) => li.getBoundingClientRect().bottom > rahmen.top + 1)!;
      const text = zeile.lastElementChild!.getBoundingClientRect();
      return { x: text.left, y: zeile.getBoundingClientRect().top - hoehe * s, width: text.width, height: hoehe * s };
    }, HOEHE);
    const oben = await topOfColor(page, streifen, TINTE);
    return oben === null ? 0 : (1 - oben) * HOEHE;
  }

  /**
   * Wie weit die Grundlinien dieser Texte der Karte über der nächsten gedruckten Linie darunter liegen, in Einheiten. Die Linien stehen
   * im Hintergrund, den die Seite gerade zeigt. Die Grundlinie zeigt ein leeres Element am Ende des Texts: Seine Unterkante liegt
   * darauf, auf eine halbe Einheit genau.
   */
  const ueberDerLinie = (page: Page, texte: string[]) =>
    karte(page).evaluate((el, gesucht) => {
      const seite = window.__notizbuch;
      const linien = [...seite.screenBackground().matchAll(/M0 ([\d.]+)h/g)].map((m) => seite.toClient(0, Number(m[1])).y);
      const s = seite.toClient(0, 1).y - seite.toClient(0, 0).y;
      return gesucht.map((t) => {
        const text = [...el.querySelectorAll('li > span, .mehr')].find((x) => x.textContent === t)!;
        const marke = document.createElement('i');
        marke.style.display = 'inline-block';
        text.append(marke);
        const grundlinie = marke.getBoundingClientRect().bottom;
        marke.remove();
        return (Math.min(...linien.filter((y) => y >= grundlinie)) - grundlinie) / s;
      });
    }, texte);

  const zurBesprechung = async (page: Page, n: number) => {
    await go(page, hashOf(n));
    await page.waitForFunction((nr) => window.__notizbuch?.currentPage?.().meta.seitennr === nr, String(n));
  };
  const schalteAuf = (page: Page, wahl: 'an' | 'aus') => schalter(page).getByRole('radio', { name: wahl, exact: true }).check();

  /**
   * Wie ein neues Gerät: Die App vergisst alles, was sie auf dieser Seite gespeichert hat (Einstellungen, Kopien der Dateien,
   * Warteschlange). Sonst läse sie das Blatt beim nächsten Start aus ihrer Kopie statt aus dem Repo.
   */
  async function vergessen(page: Page): Promise<void> {
    // Eine Datei des Preview-Servers, auf der keine App läuft (wie in `openSeeded`).
    await page.goto('/notizbuch/icons/icon-192.png');
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const request = indexedDB.deleteDatabase('notizbuch');
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
        }),
    );
  }

  test('prepared points use the own font on the same baseline', async ({ page }) => {
    await openSeeded(page, hashOf(1), { files: { ...files, [HANDSCHRIFT_PFAD]: VOLL } });
    await expect.poll(() => eigeneDerKarte(page)).not.toBeNull();
    const eigen = await rahmen(page, 'Liste der Sperren prüfen');

    // Schalter aus: Die Punkte stehen in der fertigen Schrift, breiter als die schmalen eigenen Zeichen, aber auf derselben Linie.
    await zuDenEinstellungen(page);
    await schalteAuf(page, 'aus');
    await zurBesprechung(page, 1);
    await expect(karte(page)).toBeVisible();
    await expect.poll(() => familieDerKarte(page)).toBe('');
    // Gemessen wird erst, wenn die fertige Schrift sicher geladen ist.
    await page.evaluate(() => document.fonts.load('500 32px Caveat'));
    const fertig = await rahmen(page, 'Liste der Sperren prüfen');
    expect(fertig.width).toBeGreaterThan(eigen.width + 20);
    expect(Math.abs(fertig.top - eigen.top)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(fertig.height - eigen.height)).toBeLessThanOrEqual(0.5);

    // Wieder an: die eigene Schrift, und ein Kästchen hakt ab wie sonst.
    await zuDenEinstellungen(page);
    await schalteAuf(page, 'an');
    await zurBesprechung(page, 1);
    await expect.poll(() => eigeneDerKarte(page)).not.toBeNull();
    await checkbox(page, 'Liste der Sperren prüfen').click();
    await expect(checkbox(page, 'Liste der Sperren prüfen')).toBeChecked();
    await expect.poll(async () => (await queued(page))[NOTE]).toBe(NOTE_TEXT.replace(TASK, '- [x] Liste der Sperren prüfen'));
  });

  test('the points stand on the printed lines in both fonts', async ({ page }) => {
    // 40 Aufgaben: Seite 1 fasst 31, auf der letzten Linie steht der Hinweis, Seite 2 beginnt mit Punkt 32. Jede Grundlinie liegt 3
    // über ihrer Linie, die des Hinweises mit seiner kleineren Schrift 4, je auf 0,6 genau. Läge sie darunter, wäre die nächste Linie
    // fast einen ganzen Abstand weit weg.
    const repoFiles = { ...files, [NOTE]: notiz(Array.from({ length: 40 }, (_, i) => `- [ ] Punkt ${i + 1}`)), [HANDSCHRIFT_PFAD]: VOLL };
    await openSeeded(page, hashOf(1), { files: repoFiles });
    const aufDenLinien = async () => {
      await expect(weiterAufSeite2(page)).toBeAttached();
      const [hinweis, ...seite1] = await ueberDerLinie(page, ['weiter auf Seite 2', 'Punkt 1', 'Punkt 12', 'Punkt 31']);
      await zurBesprechung(page, 2);
      await expect(karte(page)).toBeVisible();
      const seite2 = await ueberDerLinie(page, ['Punkt 32', 'Punkt 40']);
      for (const abstand of [...seite1, ...seite2]) expect(Math.abs(abstand - 3)).toBeLessThanOrEqual(0.6);
      expect(Math.abs(hinweis - 4)).toBeLessThanOrEqual(0.6);
    };
    await expect.poll(() => eigeneDerKarte(page)).not.toBeNull();
    await aufDenLinien();

    // Dasselbe in der fertigen Schrift.
    await zuDenEinstellungen(page);
    await schalteAuf(page, 'aus');
    await zurBesprechung(page, 1);
    await expect.poll(() => familieDerKarte(page)).toBe('');
    await page.evaluate(() => document.fonts.load('500 32px Caveat'));
    await aufDenLinien();
  });

  test('switched off, empty or broken sheet: the ready-made font', async ({ page }) => {
    // Geprüft wird erst nach der Pause (500 ms) und einem Bau: So lange hätte die App Zeit, eine Schrift zu laden, die sie nicht soll.
    const fertigeSchrift = async () => {
      await expect(karte(page)).toBeVisible();
      await page.waitForTimeout(1500);
      expect(await familieDerKarte(page)).toBe('');
      expect(await eigeneSchriften(page)).toEqual([]);
    };

    // (a) Schalter aus: Das volle Blatt ist gelesen, eine Schrift entsteht nicht. Die Besprechung geht direkt auf, nicht über das
    // Blatt (dort entstünde sie für die Vorschau).
    await openSeeded(page, hashOf(1), { files: { ...files, [HANDSCHRIFT_PFAD]: VOLL }, settings: { handschrift: false } });
    await fertigeSchrift();
    await zuDenEinstellungen(page);
    await zaehlt(page, '89 von 89 Zeichen geschrieben.');
    expect(await eigeneSchriften(page)).toEqual([]);

    // (b) Nur ein Textmarker und ein Strich unter dem Raster: kein Zeichen.
    await vergessen(page);
    await openSeeded(page, hashOf(1), { files: { ...files, [HANDSCHRIFT_PFAD]: OHNE_ZEICHEN } });
    await fertigeSchrift();
    await zuDenEinstellungen(page);
    await zaehlt(page, '0 von 89 Zeichen geschrieben.');
    await expect(schalter(page)).toHaveAccessibleDescription('Noch keine Zeichen auf dem Blatt: Die Punkte stehen in der fertigen Schrift.');

    // (c) Eine Datei, die kein Blatt ist.
    await vergessen(page);
    await openSeeded(page, hashOf(1), { files: { ...files, [HANDSCHRIFT_PFAD]: 'kaputt' } });
    await fertigeSchrift();
    await zuDenEinstellungen(page);
    await expect(schalter(page)).toHaveAccessibleDescription('Die eigene Schrift geht gerade nicht. Die Punkte stehen in der fertigen Schrift.');
  });

  test('the card measures again when the font arrives', async ({ page }) => {
    // Seite 1 fasst 31 Zeilen. In der fertigen Schrift ist jede der 30 Aufgaben eine Zeile, mit dem breiten „a“ sind es zwei.
    const AUFGABE = 'aaaaaaaaaaaaaaaa';
    const viele = notiz(Array.from({ length: 30 }, () => `- [ ] ${AUFGABE}`));
    const repoFiles = { ...files, [NOTE]: viele, [HANDSCHRIFT_PFAD]: blattText([BREITES_A]) };
    await openSeeded(page, hashOf(1), { files: repoFiles, settings: { handschrift: false } });
    await expect(checkbox(page, AUFGABE)).toHaveCount(30);
    await expect(weiterAufSeite2(page)).toHaveCount(0);

    // Schalter an und neu laden: Die Karte steht und hat in der fertigen Schrift gemessen, die eigene kommt erst nach der Pause.
    await changeStoredSettings(page, { handschrift: true });
    await page.reload();
    await expect(karte(page)).toBeVisible();
    expect(await familieDerKarte(page)).toBe('');
    await expect(weiterAufSeite2(page)).toHaveCount(0);
    await expect.poll(() => eigeneDerKarte(page)).not.toBeNull();
    await expect(weiterAufSeite2(page)).toBeAttached();

    // Seite 2 zeigt die Karte (stünde dort nichts mehr, wäre sie unsichtbar).
    await zurBesprechung(page, 2);
    await expect(karte(page)).toBeVisible();
  });

  test('a word wider than the line wraps instead of being cut off', async ({ page }) => {
    // 16 breite „a“ ohne Lücke (je 90,6 Einheiten, zusammen 1449) sind breiter als die ganze Karte (954). Das Wort bricht um und
    // bleibt ganz in der Karte, statt rechts abgeschnitten zu werden.
    const WORT = 'a'.repeat(16);
    const repoFiles = { ...files, [NOTE]: notiz([`- [ ] ${WORT}`]), [HANDSCHRIFT_PFAD]: blattText([BREITES_A]) };
    await openSeeded(page, hashOf(1), { files: repoFiles });
    await expect.poll(() => eigeneDerKarte(page)).not.toBeNull();
    const lage = await karte(page).evaluate((el, t) => {
      const text = [...el.querySelectorAll<HTMLElement>('li > span')].find((s) => s.textContent === t)!;
      return { rechts: text.getBoundingClientRect().right, karteRechts: el.getBoundingClientRect().right, hoehe: text.parentElement!.offsetHeight };
    }, WORT);
    expect(lage.rechts).toBeLessThanOrEqual(lage.karteRechts + 0.5);
    expect(lage.hoehe).toBeGreaterThanOrEqual(2 * MEETING_LINE);
  });

  test('a tall letter in the first line keeps its top on page 1', async ({ page }) => {
    // Die Grundlinie der ersten Zeile liegt knapp 25 Einheiten unter dem oberen Rand der Karte und knapp 32 unter dem der Zeile. Das
    // hohe „l“ reicht auf dem Blatt 42 darüber (mit dem runden Ende), hier also knapp 52. Auf Seite 1 steht es ganz da, bis zur
    // Spitze. Auf Seite 2 bleibt über der ersten Zeile nichts zu sehen: Dort stünde sonst der Anfang eines Punkts, der auf Seite 1
    // beginnt. 40 Aufgaben, Seite 1 fasst 31.
    const ueberDerZeile = 42 * MASSSTAB - 31.6;
    const repoFiles = { ...files, [NOTE]: notiz(Array.from({ length: 40 }, () => '- [ ] lll')), [HANDSCHRIFT_PFAD]: blattText([HOHES_L]) };
    await openSeeded(page, hashOf(1), { files: repoFiles });
    await expect.poll(() => eigeneDerKarte(page)).not.toBeNull();
    await expect(weiterAufSeite2(page)).toBeAttached();
    await expect.poll(async () => Math.abs((await ueberDerErstenZeile(page)) - ueberDerZeile)).toBeLessThanOrEqual(1);

    await zurBesprechung(page, 2);
    await expect(karte(page)).toBeVisible();
    expect(await eigeneDerKarte(page)).not.toBeNull();
    expect(await ueberDerErstenZeile(page)).toBe(0);
  });

  test('nothing of the next page shows below the last line', async ({ page }) => {
    // Hochkant wie das iPad, so passt die ganze Seite ins Fenster. Das hohe „l“ der Zeile 32 reichte bis über die letzte Zeile von
    // Seite 1. Gesucht wird unter deren Linie, bis zum Ende des Ausschnitts: Dort stehen nur die Spitzen der nächsten Zeile.
    await page.setViewportSize({ width: 820, height: 1420 });
    const repoFiles = { ...files, [NOTE]: notiz(Array.from({ length: 40 }, () => '- [ ] lll')), [HANDSCHRIFT_PFAD]: blattText([HOHES_L]) };
    await openSeeded(page, hashOf(1), { files: repoFiles });
    await expect.poll(() => eigeneDerKarte(page)).not.toBeNull();
    await expect(weiterAufSeite2(page)).toBeAttached();
    const { x, y, scale } = await viewOf(page);
    const [links] = vorbereitetRect();
    const linie = 200 + 31 * MEETING_LINE;
    const unterDerLinie = { x: x + (links + 36) * scale, y: y + (linie + 2) * scale, width: 60 * scale, height: 12 * scale };
    expect(await topOfColor(page, unterDerLinie, TINTE)).toBeNull();
  });

  test('a change from another device reaches the open meeting', async ({ page }) => {
    const a = senkrecht('blatt-a', 0);
    const repo = await openSeeded(page, hashOf(1), { files: { ...files, [HANDSCHRIFT_PFAD]: blattText([a]) } });
    await expect.poll(() => eigeneDerKarte(page)).not.toBeNull();
    const vorher = await eigeneDerKarte(page);

    // Ein anderes Gerät schreibt ein „b“ dazu. Die App holt es, sobald sie wieder im Vordergrund ist, ohne Neustart.
    const b = senkrecht('blatt-b', 1);
    repo.commit(HANDSCHRIFT_PFAD, blattText([a, b]));
    await sendToBackground(page);
    await bringToForeground(page);
    // Die Karte bekommt eine neue eigene Schrift, und darin ist das „b“ so breit, wie es aus seinem Strich werden soll.
    await expect.poll(async () => [null, vorher].includes(await eigeneDerKarte(page))).toBe(false);
    const neu = (await eigeneDerKarte(page))!;
    expect(Math.abs((await breite(page, neu, 'b')) - breiteAus(b))).toBeLessThanOrEqual(0.5);
  });
});
