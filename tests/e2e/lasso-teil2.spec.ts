import { expect, test as base, type Page } from '@playwright/test';
import { serializePage } from '../../src/ink/svg';
import type { Stroke } from '../../src/ink/types';
import { ablageEinrichten, ablageGelesen } from './helpers/ablage';
import { auswahlSvg } from '../../src/lib/auswahlBild';
import { FAILURE_TEXT } from '../../src/ki/claude';
import { openSeeded } from './helpers/app';
import { mockClaude, pngSize } from './helpers/claude';
import { pen, type PathPoint } from './helpers/pointer';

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

// Lasso Teil 2: zweite Reihe im Menü der Auswahl, Als Bild kopieren.
const DAY = '#/tag/2026-10-29';
const TAG = '07 Anhänge/Notizbuch/2026/2026-10-29 Tag.svg';
const SCHLINGE: PathPoint[] = [[80, 705], [190, 705], [190, 805], [80, 805], [80, 705]]; // um a und b, nicht um c
const SCHLINGE_RAND: PathPoint[] = [[640, 705], [738, 705], [738, 805], [640, 805], [640, 705]]; // um d am rechten Rand

function strich(id: string, x: number, y: number): Stroke {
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
  };
}
const A = strich('a', 100, 720), B = strich('b', 100, 770), C = strich('c', 400, 720), D = strich('d', 660, 720);
const seite = (strokes: Stroke[]) => serializePage({ kind: 'tag', key: '2026-10-29', meta: {}, strokes }, [], '');

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const menue = (page: Page) => page.getByRole('toolbar', { name: 'Auswahl' });
const strokes = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes);
const auswahl = (page: Page) => page.evaluate(() => window.__notizbuch.auswahl());
/** Tippt mit dem Stift auf einen Knopf des Menüs der Auswahl, wie am iPad. */
const stiftAuf = async (page: Page, name: string) => {
  await expect(menue(page)).toBeVisible();
  await pen(page).tapOn(`[role="toolbar"][aria-label="Auswahl"] [aria-label="${name}"]`);
};

test('copy as image puts a png of the selection on the clipboard', async ({ page }) => {
  await ablageEinrichten(page);
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await button(page, 'Lasso').click();
  await pen(page).stroke(SCHLINGE);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a', 'b']);
  const vorher = await strokes(page);
  await stiftAuf(page, 'Als Bild kopieren');
  await expect(page.getByRole('status').filter({ hasText: 'Bild kopiert' })).toBeVisible();
  const eintraege = await ablageGelesen(page);
  expect(eintraege).toHaveLength(1);
  const e = eintraege[0];
  expect(e.art).toBe('bild');
  if (e.art === 'bild') {
    expect(e.typen).toEqual(['image/png']);
    expect(e.pngBytes).toBeGreaterThan(0);
  }
  expect((await auswahl(page))?.ids).toEqual(['a', 'b']);
  expect(await strokes(page)).toEqual(vorher);
});

test('copy as image tells when the clipboard refuses', async ({ page }) => {
  await ablageEinrichten(page, { verweigern: true });
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await button(page, 'Lasso').click();
  await pen(page).stroke(SCHLINGE);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a', 'b']);
  const vorher = await strokes(page);
  await stiftAuf(page, 'Als Bild kopieren');
  await expect(page.getByRole('status').filter({ hasText: 'Das Bild ließ sich nicht kopieren.' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Bild kopiert' })).toHaveCount(0);
  expect(await ablageGelesen(page)).toEqual([]);
  // Die Auswahl und die Seite bleiben, wie sie waren.
  expect((await auswahl(page))?.ids).toEqual(['a', 'b']);
  expect(await strokes(page)).toEqual(vorher);
});

/**
 * Am iPad mini (744 × 1133 Punkte): Für eine Auswahl links und eine am rechten Rand hat das Menü `anzahl` Knöpfe, jeder mindestens
 * 44 × 44 Punkte und ganz auf dem Bildschirm. Gibt die Namen der zweiten Reihe zurück, nachdem sie für jede der beiden Auswahlen
 * dieselben waren.
 */
async function menuePasstAufsIpadMini(page: Page, anzahl: number): Promise<string[]> {
  await button(page, 'Lasso').click();
  const reihen: string[][] = [];
  for (const schlinge of [SCHLINGE, SCHLINGE_RAND]) {
    await pen(page).stroke(schlinge);
    await expect(menue(page)).toBeVisible();
    const knoepfe = await menue(page).getByRole('button').all();
    expect(knoepfe.length).toBe(anzahl);
    for (const k of knoepfe) {
      const b = (await k.boundingBox())!;
      expect(b.width, (await k.getAttribute('aria-label')) ?? '').toBeGreaterThanOrEqual(44);
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(744);
      expect(b.y + b.height).toBeLessThanOrEqual(1133);
    }
    reihen.push(await menue(page).locator('.lasso-reihe').last().getByRole('button').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? '')));
  }
  expect(reihen[1], 'zweite Reihe der Auswahl am Rand').toEqual(reihen[0]);
  return reihen[0];
}

test('the menu fits on an iPad mini', async ({ page }) => {
  await page.setViewportSize({ width: 744, height: 1133 });
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C, D]) } });
  expect(await menuePasstAufsIpadMini(page, 8)).toEqual(['Als Bild kopieren']);
});

// Als Text kopieren: Claude liest das Bild der Auswahl, das Fenster lässt den Text ausbessern.
const KI_KEY = 'sk-ant-test-0000';
const MIT_KEY = { settings: { kiKey: KI_KEY, pruefen: false } };
const SCHLINGE_A: PathPoint[] = [[80, 705], [190, 705], [190, 750], [80, 750], [80, 705]]; // nur um a, nicht um b
const fenster = (page: Page) => page.getByRole('dialog', { name: 'Als Text' });
const lesungen = (mock: Awaited<ReturnType<typeof mockClaude>>) => mock.requests.filter((r) => r.url.endsWith('/v1/messages'));
const tipp = (page: Page, selector: string) => pen(page).tapOn(`[role="dialog"][aria-label="Als Text"] ${selector}`);

test('copy as text reads the selection and copies the corrected text', async ({ page }) => {
  const mock = await mockClaude(page);
  mock.next = { tools: [{ name: 'auswahl_text', input: { text: 'Probe eins\nProbe zwei', unsicher: ['zwei'] } }] };
  await ablageEinrichten(page);
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) }, ...MIT_KEY });
  await button(page, 'Lasso').click();
  await pen(page).stroke(SCHLINGE_A);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a']);
  const vorher = await strokes(page);
  await stiftAuf(page, 'Als Text kopieren');
  const feld = fenster(page).getByRole('textbox', { name: 'Text' });
  await expect(feld).toHaveValue('Probe eins\nProbe zwei');
  await expect(fenster(page)).toContainText('Bitte prüfen: zwei');
  await expect(fenster(page).locator('.frag-kosten')).toContainText('Cent');
  // Genau ein Bild, in der Größe von auswahlSvg für den einen Strich.
  const anfragen = lesungen(mock);
  expect(anfragen).toHaveLength(1);
  const inhalt = anfragen[0].body.messages[0].content;
  expect(inhalt).toHaveLength(1);
  expect(inhalt[0].type).toBe('image');
  const a = vorher.find((st) => st.id === 'a')!;
  const { w, h } = auswahlSvg([a]);
  expect(pngSize(inhalt[0].source.data)).toEqual({ w, h });
  await feld.fill('Probe eins\nProbe zwei, ausgebessert');
  await tipp(page, '.knopf.primaer');
  await expect(page.getByRole('status').filter({ hasText: 'Text kopiert' })).toBeVisible();
  await expect(fenster(page)).toHaveCount(0);
  expect(await ablageGelesen(page)).toEqual([{ art: 'text', text: 'Probe eins\nProbe zwei, ausgebessert' }]);
  expect(await strokes(page)).toEqual(vorher);
});

test('a failed reading shows the reason and copies nothing', async ({ page }) => {
  const mock = await mockClaude(page);
  mock.next = 'offline';
  await ablageEinrichten(page);
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) }, ...MIT_KEY });
  await button(page, 'Lasso').click();
  await pen(page).stroke(SCHLINGE_A);
  await stiftAuf(page, 'Als Text kopieren');
  await expect(fenster(page)).toContainText(FAILURE_TEXT.offline);
  await expect(fenster(page).getByRole('textbox')).toHaveCount(0);
  await button(page, 'Schließen').click();
  await expect(fenster(page)).toHaveCount(0);
  expect(await ablageGelesen(page)).toEqual([]);
});

test('without a key there is no copy as text', async ({ page }) => {
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) } });
  await button(page, 'Lasso').click();
  await pen(page).stroke(SCHLINGE_A);
  await expect(menue(page)).toBeVisible();
  await expect(button(page, 'Als Bild kopieren')).toBeVisible();
  await expect(button(page, 'Als Text kopieren')).toHaveCount(0);
  await expect(button(page, 'Claude fragen')).toHaveCount(0);
});

// Claude fragen: Das Fenster „Frag Claude“ bekommt das Bild der Auswahl statt der Seite, Nachfragen schicken kein Bild.
type Block = { type: string; text?: string; source?: { data: string } };
type Nachricht = { role: string; content: string | Block[] };
const fragFenster = (page: Page) => page.locator('.frag-fenster');
const fragFeld = (page: Page) => page.locator('#frag-feld');
/** Alle Bilder einer Anfrage, über alle Nachrichten. */
const bilderIn = (messages: Nachricht[]) => messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === 'image');
/** Der Text der Nachricht (ihr letzter Block). */
const textIn = (m: Nachricht) => (m.content as Block[]).at(-1)!.text;

test('ask Claude about a selection sends only the selection', async ({ page }) => {
  const mock = await mockClaude(page);
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) }, ...MIT_KEY });
  await button(page, 'Lasso').click();
  await pen(page).stroke(SCHLINGE_A);
  await expect.poll(async () => (await auswahl(page))?.ids).toEqual(['a']);
  const vorher = await strokes(page);
  await stiftAuf(page, 'Claude fragen');
  // Das Fenster ist offen, der Fokus im Feld (am iPad geht die Tastatur auf), die Seite geht nicht mit.
  await expect(fragFenster(page)).toBeVisible();
  await expect(fragFeld(page)).toBeFocused();
  await expect(page.locator('.frag-seite')).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.type('Was steht da?');
  await pen(page).tapOn('.frag-fenster .knopf.primaer');
  await expect(fragFenster(page).locator('.frag-kosten')).toHaveCount(1);
  await expect(fragFenster(page).locator('.frag-wann')).toHaveText([/ · Auswahl auf Do 29\.10\.2026$/]);

  // Genau ein Bild, in der Größe von auswahlSvg für den einen Strich, dazu nur der Name der Seite.
  expect(lesungen(mock)).toHaveLength(1);
  const erste: Nachricht[] = lesungen(mock)[0].body.messages;
  expect(erste).toHaveLength(1);
  const bilder = bilderIn(erste);
  expect(bilder).toHaveLength(1);
  const a = vorher.find((st) => st.id === 'a')!;
  const { w, h } = auswahlSvg([a]);
  expect(pngSize(bilder[0].source!.data)).toEqual({ w, h });
  expect(textIn(erste[0])).toBe('Auswahl auf Do 29.10.2026\n\nFrage: Was steht da?');

  // Die Nachfrage schickt kein Bild, weder die Auswahl noch die Seite.
  await fragFeld(page).click();
  await page.keyboard.type('Und weiter?');
  await page.keyboard.press('Enter');
  await expect(fragFenster(page).locator('.frag-kosten')).toHaveCount(2);
  expect(lesungen(mock)).toHaveLength(2);
  const zweite: Nachricht[] = lesungen(mock)[1].body.messages;
  expect(zweite.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  expect(bilderIn(zweite)).toEqual([]);
  expect(textIn(zweite[0])).toBe('Auswahl auf Do 29.10.2026\n\n(Zu dieser Frage ging ein Bild der Auswahl mit.)\n\nFrage: Was steht da?');
  expect(textIn(zweite[2])).toBe('Frage: Und weiter?');
  expect(await strokes(page)).toEqual(vorher);
});

test('the menu with all buttons fits on an iPad mini', async ({ page }) => {
  await mockClaude(page);
  await page.setViewportSize({ width: 744, height: 1133 });
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C, D]) }, ...MIT_KEY });
  expect(await menuePasstAufsIpadMini(page, 10)).toEqual(['Als Bild kopieren', 'Als Text kopieren', 'Claude fragen']);
});

test('a pen stroke over the text window changes nothing', async ({ page }) => {
  const mock = await mockClaude(page);
  mock.next = { tools: [{ name: 'auswahl_text', input: { text: 'Probe eins', unsicher: [] } }] };
  await ablageEinrichten(page);
  await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) }, ...MIT_KEY });
  await button(page, 'Lasso').click();
  await pen(page).stroke(SCHLINGE_A);
  await stiftAuf(page, 'Als Text kopieren');
  await expect(fenster(page).getByRole('textbox', { name: 'Text' })).toBeVisible();
  // Mit dem Kugelschreiber würde der Stift auf der Seite schreiben.
  await button(page, 'Kugelschreiber').click();
  const vorher = await strokes(page);
  const box = (await fenster(page).boundingBox())!;
  const weg: [number, number][] = [
    [box.x + box.width * 0.3, box.y + box.height * 0.5],
    [box.x + box.width * 0.5, box.y + box.height * 0.6],
    [box.x + box.width * 0.7, box.y + box.height * 0.5],
  ];
  // Der Stift trifft hier das Fenster, nie die Seite darunter: Dort oben liegt das Fenster.
  for (const [x, y] of weg) {
    expect(await page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest('[role="dialog"][aria-label="Als Text"]'), [x, y])).toBe(true);
  }
  const selektor = '[role="dialog"][aria-label="Als Text"]';
  await pen(page).downOn(selektor, ...weg[0]);
  await pen(page).moveOn(selektor, ...weg[1]);
  await pen(page).moveOn(selektor, ...weg[2]);
  await pen(page).upOn(selektor, ...weg[2]);
  expect(await strokes(page)).toEqual(vorher);
  await expect(fenster(page)).toBeVisible();
});

test.describe('narrow screen', () => {
  test.use({ viewport: { width: 700, height: 1000 } });

  test('the text window sits below a wrapped toolbar', async ({ page }) => {
    const mock = await mockClaude(page);
    mock.next = { tools: [{ name: 'auswahl_text', input: { text: 'Probe eins', unsicher: [] } }] };
    await ablageEinrichten(page);
    await openSeeded(page, DAY, { files: { [TAG]: seite([A, B, C]) }, ...MIT_KEY });
    await button(page, 'Lasso').click();
    await pen(page).stroke(SCHLINGE_A);
    await stiftAuf(page, 'Als Text kopieren');
    await expect(fenster(page)).toBeVisible();
    // Mit dem Stift statt dem Lasso hat die Leiste mehr Knöpfe und bricht unter 744 Punkten um. Das Fenster steht schon offen: Es rückt mit.
    await button(page, 'Kugelschreiber').click();
    await expect.poll(async () => (await page.locator('.leiste').boundingBox())!.height).toBeGreaterThan(61);
    const leiste = await page.locator('.leiste').boundingBox();
    const oben = (await fenster(page).boundingBox())!.y;
    expect(leiste!.height).toBeGreaterThan(61); // die Leiste ist wirklich umgebrochen
    expect(oben).toBeGreaterThanOrEqual(leiste!.y + leiste!.height);
  });
});
