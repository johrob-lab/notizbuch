import { expect, test as base, type Page } from '@playwright/test';
import { serializePage } from '../../src/ink/svg';
import { MEETING_LINE, besprechungLayout, meetingLayout, vorbereitetRect } from '../../src/pages/layouts';
import { openSeeded, queued } from './helpers/app';
import { centerOf, palm, pen, topOfColor, viewOf } from './helpers/pointer';

// Vorbereitete Punkte auf Seite 1 einer Besprechung: Sie kommen aus der Tagesnotiz (Abschnitt „Besprechungen (vorbereitet)“),
// stehen nur auf dem Bildschirm, lassen sich abhaken und lassen den Stift durch. Auf Tabellenseiten stehen sie nicht über der
// Tabelle, sondern hinter dem Knopf „Vorbereitet (n)“ im Kopf.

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

const TODAY = '2026-10-29';
const BASE = `${TODAY} 0800 Abstimmung Beispiel 2027`;
const PAGE1 = `07 Anhänge/Notizbuch/2026/${BASE} S1.svg`;
const PAGE2 = `07 Anhänge/Notizbuch/2026/${BASE} S2.svg`;
const NOTE = `05 Daily Notes/${TODAY}.md`;
const TASK = '- [ ] Liste der Sperren prüfen';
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
  '**Sperren 2027**',
  TASK,
  '- [x] Termin fixiert',
  '- Hinweis ohne Kästchen',
  '',
].join('\n');

const hashOf = (n: number) => `#/besprechung/${encodeURIComponent(BASE)}/${n}`;
const checkbox = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });
const card = (page: Page) => page.getByRole('region', { name: 'Vorbereitete Punkte' });

function pageText(n: number): string {
  const meta = { thema: 'Abstimmung Beispiel 2027', datum: TODAY, zeit: '08:00', ort: '', projekt: '', seitennr: String(n) };
  const layout = besprechungLayout(meta);
  return serializePage({ kind: 'besprechung', key: BASE, meta, strokes: [] }, layout.fields, layout.background());
}

const files = { [PAGE1]: pageText(1), [PAGE2]: pageText(2), [NOTE]: NOTE_TEXT };

/** Eine Tabellenseite der Besprechung, wie `tablePageText` in tabelle.spec.ts. */
function tablePageText(n: number): string {
  const meta = { thema: 'Abstimmung Beispiel 2027', datum: TODAY, zeit: '08:00', ort: '', projekt: '', seitennr: String(n), art: 'tabelle' };
  const layout = meetingLayout(meta);
  return serializePage({ kind: 'besprechung', key: BASE, meta, strokes: [] }, layout.fields, layout.background());
}

/** Für die Tabellenseiten: zwei offene Aufgaben, eine erledigte, ein Zwischentitel und ein Hinweis. */
const TABLE_NOTE = NOTE_TEXT.replace(TASK, `${TASK}\n- [ ] Muster für die Tabelle anlegen`);
const OPEN_CARD = 'section.vorbereitet-karte';
const BOX = '[role="checkbox"][aria-label="Liste der Sperren prüfen"]';
/** Ein Strich in Zeile 3 der Tabelle, links, weit weg von der Karte. */
const ROW_3: [number, number][] = [
  [300, 360],
  [420, 370],
];

/** Ein Ort der Seite (Seiteneinheiten) in Punkten des Fensters. */
const imFenster = async (page: Page, [x, y]: [number, number]): Promise<[number, number]> => {
  const v = await viewOf(page);
  return [v.x + x * v.scale, v.y + y * v.scale];
};

/**
 * Ein echter Strich des Stifts über das DevTools-Protokoll, durch diese Orte der Seite. Anders als `pen` trifft er, was dort zuoberst
 * liegt: Beginnt er auf einem Kästchen, kommt nichts auf die Seite.
 */
async function echterStrich(page: Page, orte: [number, number][]): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const wege = await Promise.all(orte.map((ort) => imFenster(page, ort)));
  const schicke = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', [x, y]: [number, number]) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, force: 0.5, pointerType: 'pen' });
  await schicke('mousePressed', wege[0]);
  for (const weg of wege.slice(1)) await schicke('mouseMoved', weg);
  await schicke('mouseReleased', wege[wege.length - 1]);
  await cdp.detach();
}

const knopf = (page: Page) => page.getByRole('button', { name: /^Vorbereitet/ });
const strokeCount = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes.length);

test('shows the prepared points on page 1 and ticks one in the daily note', async ({ page }) => {
  await openSeeded(page, hashOf(1), { files });
  await expect(card(page)).toBeVisible();
  await expect(card(page).getByText('Sperren 2027')).toBeVisible();
  await expect(card(page).getByText('Hinweis ohne Kästchen')).toBeVisible();
  await expect(checkbox(page, 'Termin fixiert')).toBeChecked();
  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });

  await checkbox(page, 'Liste der Sperren prüfen').click();
  await expect(checkbox(page, 'Liste der Sperren prüfen')).toBeChecked();
  const ticked = NOTE_TEXT.replace(TASK, '- [x] Liste der Sperren prüfen');
  await expect.poll(async () => (await queued(page))[NOTE]).toBe(ticked);
});

test('a point without a box has one dot, in the ink of the points', async ({ page }) => {
  await openSeeded(page, hashOf(1), { files });
  await expect(card(page).getByText('Hinweis ohne Kästchen')).toBeVisible();
  const punkt = (await card(page).locator('.punkt').boundingBox())!;
  expect(await topOfColor(page, punkt, [0x1f, 0x4f, 0xa3])).not.toBeNull();
  // Der graue Punkt (#7d877f) steht vor den Notizen in den Karten der Tagesseite, hier nicht.
  expect(await topOfColor(page, punkt, [0x7d, 0x87, 0x7f])).toBeNull();
});

test('a pen stroke over the prepared points lands on the page', async ({ page }) => {
  await openSeeded(page, hashOf(1), { files });
  await expect(card(page)).toBeVisible();
  // Mitten durch die Zeile „Sperren 2027“ (oberste Linie des Schreibfelds), weit weg von den Kästchen.
  await pen(page).stroke([
    [500, 230],
    [600, 240],
    [700, 230],
  ]);
  await expect.poll(() => page.evaluate(() => window.__notizbuch.currentPage().strokes.length)).toBe(1);
  // Die Seite selbst bekommt nichts von den Punkten.
  await expect.poll(async () => (await queued(page))[PAGE1] ?? '').toContain('<path data-id=');
  expect((await queued(page))[PAGE1]).not.toContain('Sperren 2027');
});

test('a pen stroke that begins just below the line under a box lands on the page', async ({ page }) => {
  await openSeeded(page, hashOf(1), { files });
  await expect(checkbox(page, 'Liste der Sperren prüfen')).toBeVisible();
  // „Liste der Sperren prüfen“ steht auf der zweiten Linie. Der Strich beginnt 4 Einheiten darunter, mitten unter dem Kästchen.
  const v = await viewOf(page);
  const x = ((await centerOf(page, BOX)).x - v.x) / v.scale;
  const linie = 200 + 2 * MEETING_LINE;
  await echterStrich(page, [
    [x, linie + 4],
    [x + 40, linie + 8],
    [x + 80, linie + 4],
  ]);
  await expect.poll(() => strokeCount(page)).toBe(1);
  const [anfang] = await page.evaluate(() => window.__notizbuch.currentPage().strokes[0].pts);
  expect(Math.abs(anfang.y - (linie + 4))).toBeLessThanOrEqual(1);
  await expect(checkbox(page, 'Liste der Sperren prüfen')).not.toBeChecked();
});

test('page 2 and meetings without prepared points show nothing', async ({ page }) => {
  await openSeeded(page, hashOf(2), { files });
  await page.waitForFunction(() => window.__notizbuch?.currentPage?.().meta.seitennr === '2');
  await expect(card(page)).toHaveCount(0);
});

test('a long list goes on on page 2', async ({ page }) => {
  const many = Array.from({ length: 40 }, (_, i) => `- [ ] Punkt ${i + 1}`);
  const note = NOTE_TEXT.replace(TASK, many.join('\n'));
  await openSeeded(page, hashOf(1), { files: { ...files, [NOTE]: note } });
  await expect(card(page).getByText('weiter auf Seite 2')).toBeAttached();
  await expect(checkbox(page, 'Punkt 1')).toBeVisible();

  await page.evaluate((h) => void (window.location.hash = h), hashOf(2));
  await page.waitForFunction(() => window.__notizbuch?.currentPage?.().meta.seitennr === '2');
  await expect(checkbox(page, 'Punkt 40')).toBeVisible();
  await expect(card(page).getByText('weiter auf Seite 3')).toHaveCount(0);
});

test('each page shows and ticks only its own points', async ({ page }) => {
  // Hochkant wie das iPad, so passt die ganze Seite ins Fenster. Seite 1 fasst 31 Linien, Punkt 32 beginnt auf Seite 2.
  await page.setViewportSize({ width: 820, height: 1420 });
  const note = NOTE_TEXT.slice(0, NOTE_TEXT.indexOf('Quelle:')) + Array.from({ length: 40 }, (_, i) => `- [ ] Punkt ${i + 1}\n`).join('');
  await openSeeded(page, hashOf(1), { files: { ...files, [NOTE]: note } });
  const kaestchen = card(page).getByRole('checkbox');
  await expect(kaestchen).toHaveCount(31);
  await expect(checkbox(page, 'Punkt 31')).toBeVisible();

  // Gleich unter der letzten Zeile beginnt in der Karte schon die nächste: Ein Tipp dorthin hakt nichts ab.
  const [, oben, , hoehe] = vorbereitetRect();
  const v = await viewOf(page);
  const x = ((await centerOf(page, '[role="checkbox"][aria-label="Punkt 31"]')).x - v.x) / v.scale;
  const [fx, fy] = await imFenster(page, [x, oben + hoehe - MEETING_LINE - 3.5]);
  await page.mouse.click(fx, fy);
  await page.waitForTimeout(300);
  expect((await queued(page))[NOTE]).toBeUndefined();

  // Seite 2 zeigt den Rest, und nur den: Die Punkte von Seite 1 sind dort weder zu sehen noch anzutippen.
  await page.evaluate((h) => void (window.location.hash = h), hashOf(2));
  await page.waitForFunction(() => window.__notizbuch?.currentPage?.().meta.seitennr === '2');
  await expect(kaestchen).toHaveCount(9);
  await expect(checkbox(page, 'Punkt 40')).toBeVisible();
  await checkbox(page, 'Punkt 32').click();
  await expect.poll(async () => (await queued(page))[NOTE]).toBe(note.replace('- [ ] Punkt 32', '- [x] Punkt 32'));
});

test('a point across the page break shows on both pages', async ({ page }) => {
  // Punkt 31 braucht zwei Linien: Die erste steht als letzte auf Seite 1, die zweite oben auf Seite 2.
  const LANG = 'Musterplanung 2027 mit allen Abschnitten durchgehen, die Liste der Sperren prüfen und danach an Max Beispiel schicken';
  const punkte = Array.from({ length: 33 }, (_, i) => `- [ ] ${i === 30 ? LANG : `Punkt ${i + 1}`}\n`).join('');
  await openSeeded(page, hashOf(1), { files: { ...files, [NOTE]: NOTE_TEXT.slice(0, NOTE_TEXT.indexOf('Quelle:')) + punkte } });
  await expect(card(page).getByText(LANG)).toBeVisible();
  await expect(card(page).getByText('Punkt 32', { exact: true })).toBeHidden();

  await page.evaluate((h) => void (window.location.hash = h), hashOf(2));
  await page.waitForFunction(() => window.__notizbuch?.currentPage?.().meta.seitennr === '2');
  await expect(card(page).getByText('Punkt 32', { exact: true })).toBeVisible();
  await expect(card(page).getByText(LANG)).toBeVisible();
  await expect(card(page).getByText('Punkt 30', { exact: true })).toBeHidden();
});

test('the card measures again when the ready-made font arrives late', async ({ page }) => {
  // Beim ersten Gebrauch kommt die fertige Schrift erst nach der Karte. In der Ersatzschrift braucht jeder der 31 Punkte zwei Linien,
  // die hintere Hälfte stünde auf Seite 2. In der fertigen ist jeder eine Zeile: Dann stehen alle auf Seite 1.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/*.woff2', async (route) => {
    await gate;
    await route.continue();
  });
  const note = NOTE_TEXT.slice(0, NOTE_TEXT.indexOf('Quelle:')) + '- [ ] Muster für das Beispielhaus anlegen und am Montag an Max Beispiel schicken\n'.repeat(31);
  await openSeeded(page, hashOf(1), { files: { ...files, [NOTE]: note } });
  const kaestchen = card(page).getByRole('checkbox');
  await expect(card(page).getByText('weiter auf Seite 2')).toBeAttached();
  await expect(kaestchen).toHaveCount(16);
  release();
  await expect(kaestchen).toHaveCount(31);
  await expect(card(page).getByText('weiter auf Seite 2')).toHaveCount(0);
});

test('answers and hints under a prepared point do not show on the meeting page', async ({ page }) => {
  const withAnswer = NOTE_TEXT.replace(`${TASK}\n`, `${TASK}\n  - Antwort (29.10.): Muster folgt %%antwort%%\n  - Hinweis (29.10.): Beispiel\n`);
  await openSeeded(page, hashOf(1), { files: { ...files, [NOTE]: withAnswer } });
  await expect(checkbox(page, 'Liste der Sperren prüfen')).toBeVisible();
  await expect(card(page).getByText('Muster folgt')).toHaveCount(0);
  await expect(card(page).getByText('Beispiel', { exact: true })).toHaveCount(0);
  await checkbox(page, 'Liste der Sperren prüfen').click();
  await expect.poll(async () => (await queued(page))[NOTE]).toBe(withAnswer.replace(TASK, '- [x] Liste der Sperren prüfen'));
});

test('a table page shows no prepared points over the table but a button in its head', async ({ page }) => {
  await openSeeded(page, hashOf(1), { files: { [PAGE1]: tablePageText(1), [NOTE]: TABLE_NOTE } });
  // Erst wenn der Knopf steht, ist die Seite als Tabelle gelesen und die Tagesnotiz auch.
  await expect(knopf(page)).toHaveText('Vorbereitet (2)');
  await expect(knopf(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('section.karte.vorbereitet')).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
  // Im Kopf gleich nach „Für Excel herunterladen“.
  const buttons = await page.locator('.kopf .seitenleiste > button').evaluateAll((els) => els.map((el) => el.textContent));
  expect(buttons.slice(-2)).toEqual(['Für Excel herunterladen', 'Vorbereitet (2)']);
});

test('the card on a table page ticks a point and the notes page shows it ticked', async ({ page }) => {
  await openSeeded(page, hashOf(2), { files: { [PAGE1]: pageText(1), [PAGE2]: tablePageText(2), [NOTE]: TABLE_NOTE } });
  await knopf(page).click();
  await expect(knopf(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(card(page).getByText('Sperren 2027')).toBeVisible();
  await expect(card(page).getByText('Hinweis ohne Kästchen')).toBeVisible();
  await expect(checkbox(page, 'Termin fixiert')).toBeChecked();
  // Die Karte hängt unter dem Kopf, über der Tabelle.
  const kopf = (await page.locator('.kopf').boundingBox())!;
  expect((await card(page).boundingBox())!.y).toBeGreaterThanOrEqual(kopf.y + kopf.height);
  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });

  await checkbox(page, 'Liste der Sperren prüfen').click();
  await expect(checkbox(page, 'Liste der Sperren prüfen')).toBeChecked();
  const ticked = TABLE_NOTE.replace(TASK, '- [x] Liste der Sperren prüfen');
  await expect.poll(async () => (await queued(page))[NOTE]).toBe(ticked);
  await expect(knopf(page)).toHaveText('Vorbereitet (1)');

  await card(page).getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(card(page)).toHaveCount(0);
  await expect(knopf(page)).toBeFocused();

  await page.evaluate((h) => void (window.location.hash = h), hashOf(1));
  await page.waitForFunction(() => window.__notizbuch?.currentPage?.().meta.seitennr === '1');
  await expect(page.locator('section.karte.vorbereitet')).toBeVisible();
  await expect(checkbox(page, 'Liste der Sperren prüfen')).toBeChecked();
  await expect(checkbox(page, 'Muster für die Tabelle anlegen')).not.toBeChecked();
  await expect(knopf(page)).toHaveCount(0);
});

test('changing the Art with the card open removes the button and the card, the points show as handwriting, and back to the table brings the button with the card closed', async ({ page }) => {
  await openSeeded(page, hashOf(1), { files: { [PAGE1]: tablePageText(1), [NOTE]: TABLE_NOTE } });
  await knopf(page).click();
  await expect(knopf(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator(OPEN_CARD)).toBeVisible();

  const art = page.getByLabel('Art', { exact: true });
  await art.selectOption({ label: 'Notizen' });
  await expect(knopf(page)).toHaveCount(0);
  // Die Handschrift der Notizseite trägt denselben Namen: Die offene Karte erkennt man an ihrer Klasse.
  await expect(page.locator(OPEN_CARD)).toHaveCount(0);
  await expect(page.locator('section.karte.vorbereitet')).toBeVisible();
  await expect(checkbox(page, 'Liste der Sperren prüfen')).toBeVisible();

  await art.selectOption({ label: 'Tabelle Arbeitsvorbereitung' });
  await expect(knopf(page)).toHaveText('Vorbereitet (2)');
  await expect(knopf(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator(OPEN_CARD)).toHaveCount(0);
  await expect(page.locator('section.karte.vorbereitet')).toHaveCount(0);
});

test('the pen draws nothing on the open card', async ({ page }) => {
  await openSeeded(page, hashOf(1), { files: { [PAGE1]: tablePageText(1), [NOTE]: TABLE_NOTE } });
  await knopf(page).click();
  await expect(card(page)).toBeVisible();
  // In der Mitte der Karte trifft ein Zeiger die Karte, nicht die Schreibfläche darunter.
  const c = await centerOf(page, OPEN_CARD);
  expect(await page.evaluate(({ x, y }) => document.querySelector('section.vorbereitet-karte')!.contains(document.elementFromPoint(x, y)), c)).toBe(true);
  await pen(page).dragOn(OPEN_CARD, -160, 60);
  await page.waitForTimeout(200);
  expect(await strokeCount(page)).toBe(0);
  expect((await queued(page))[PAGE1]).toBeUndefined();
  await expect(card(page)).toBeVisible();
});

test('a hand resting on the open card while the pen writes ticks nothing', async ({ page }) => {
  await openSeeded(page, hashOf(1), { files: { [PAGE1]: tablePageText(1), [NOTE]: TABLE_NOTE } });
  await knopf(page).click();
  await expect(page.locator(BOX)).toBeVisible();
  const c = await centerOf(page, BOX);
  const hand = palm(page);
  await hand.downOn(BOX, c.x, c.y);
  await pen(page).stroke(ROW_3);
  await page.waitForTimeout(300); // Finger gelten erst 250 ms nach dem Abheben des Stifts wieder
  await hand.upOn(BOX, c.x, c.y);
  // Aus dem Tipp der Hand macht der Browser am Ende einen Klick an derselben Stelle. Die künstlichen Zeigerereignisse bringen ihn
  // nicht mit, darum kommt er hier von Hand: Er darf nichts abhaken.
  await page.locator(BOX).dispatchEvent('click', { clientX: c.x, clientY: c.y });
  await expect.poll(() => strokeCount(page)).toBe(1); // der Stift hat geschrieben
  await page.waitForTimeout(300);
  await expect(page.locator(BOX)).toHaveAttribute('aria-checked', 'false');
  expect((await queued(page))[NOTE]).toBeUndefined();
  // Ein Tipp danach hakt ab wie sonst.
  await checkbox(page, 'Liste der Sperren prüfen').click();
  await expect(checkbox(page, 'Liste der Sperren prüfen')).toBeChecked();
});

/** Hält die Antwort auf die Seitendatei `path` zurück, bis `release()` aufgerufen wird. Aufrufen nach `openSeeded`: Spätere Routen gelten zuerst. */
async function holdFile(page: Page, path: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const name = encodeURIComponent(path).replace(/%2F/g, '/');
  await page.route(
    (url) => decodeURIComponent(url.pathname).endsWith(`/contents/${path}`) || url.pathname.endsWith(`/contents/${name}`),
    async (route) => {
      await gate;
      await route.fallback();
    },
  );
  return release;
}

test('a table page shows no handwriting while it is still loading', async ({ page }) => {
  const repo = await openSeeded(page, hashOf(1), { files: { [PAGE1]: pageText(1), [PAGE2]: tablePageText(2), [NOTE]: TABLE_NOTE } });
  const release = await holdFile(page, PAGE2);
  await page.evaluate((h) => void (window.location.hash = h), hashOf(2));
  await expect.poll(() => repo.requests.filter((r) => r.includes('2026-10-29.md')).length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(page.locator('section.karte.vorbereitet')).toHaveCount(0);
  release();
  await expect(knopf(page)).toHaveText('Vorbereitet (2)');
  await expect(page.locator('section.karte.vorbereitet')).toHaveCount(0);
});

test('a notes page shows the handwriting once it has loaded, also a new page without a file', async ({ page, browser }) => {
  const repo = await openSeeded(page, hashOf(2), { files });
  const release = await holdFile(page, PAGE1);
  await page.evaluate((h) => void (window.location.hash = h), hashOf(1));
  await expect.poll(() => repo.requests.filter((r) => r.includes('2026-10-29.md')).length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(page.locator('section.karte.vorbereitet')).toHaveCount(0);
  release();
  await expect(page.locator('section.karte.vorbereitet')).toBeVisible();
  await expect(checkbox(page, 'Liste der Sperren prüfen')).toBeVisible();

  // Eine Besprechung ohne Seitendatei (neue Seite 1) in einem frischen Kontext: Der Speicher der Dateien ist dort leer, Seite 1
  // kommt nicht aus dem Zwischenspeicher des ersten Teils. Die Handschrift erscheint auch dort.
  const context = await browser.newContext({ baseURL: 'http://localhost:4173', serviceWorkers: 'block', viewport: { width: 1200, height: 1700 } });
  try {
    const fresh = await context.newPage();
    await fresh.clock.setFixedTime(new Date('2026-10-29T12:00:00+01:00'));
    await openSeeded(fresh, hashOf(1), { files: { [NOTE]: NOTE_TEXT } });
    await expect(fresh.locator('section.karte.vorbereitet')).toBeVisible();
    await expect(checkbox(fresh, 'Liste der Sperren prüfen')).toBeVisible();
    expect(await fresh.evaluate(() => window.__notizbuch.currentPage().strokes.length)).toBe(0);
  } finally {
    await context.close();
  }
});
