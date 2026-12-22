import { expect, test as base, type Page } from '@playwright/test';
import { serializePage } from '../../src/ink/svg';
import type { Stroke } from '../../src/ink/types';
import { HANDSCHRIFT_PFAD } from '../../src/lib/filenames';
import { VORSCHAU_SATZ, grundlinieY, kaestchen } from '../../src/pages/handschrift';
import { handschriftLayout } from '../../src/pages/layouts';
import { networkBack, openSeeded, queued } from './helpers/app';
import { mockClaude } from './helpers/claude';
import { pen, type PathPoint } from './helpers/pointer';

// Das Alphabet-Blatt „Eigene Handschrift“: Aus den Strichen in seinen Kästchen baut die App eine Schrift. Die Vorschau unten auf
// dem Blatt zeigt den Probesatz darin, die Einstellungen zählen die Zeichen und öffnen das Blatt. Das Blatt geht nie an Claude.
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

/** So breit wird ein Zeichen aus einem einzigen Strich: der Strich mit seiner Breite, links und rechts je 3 Einheiten Rand. */
function breiteAus(s: Stroke): number {
  const xs = s.pts.map((p) => p.x);
  return Math.max(...xs) - Math.min(...xs) + s.w + 6;
}

/** Das „a“ in der eigenen Schrift ist so breit wie das Zeichen aus dem einen Strich auf dem Blatt, auf 0,5 genau. */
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

test('nothing on the sheet goes to Claude', async ({ page }) => {
  await mockClaude(page);
  await openSeeded(page, DAY, { settings: { kiKey: KI_KEY, pruefen: true } });
  const leiste = page.locator('.leiste');
  await expect(leiste.getByRole('button', { name: 'Frag Claude', exact: true })).toHaveCount(1);
  await expect(leiste.getByRole('button', { name: 'Prüfen', exact: true })).toHaveCount(1);

  await go(page, BLATT);
  await amBlatt(page);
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
