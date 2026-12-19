import { expect, test as base, type Page } from '@playwright/test';
import { openSeeded, shareRepos } from './helpers/app';
import { SPERREN_GEOMETRIE, SPERREN_KOPF } from '../../src/pages/sperren';
import { colorAt, pen, touch, viewOf, wheel } from './helpers/pointer';

/**
 * Jeder Test achtet auf Fehler, die im Browser unbehandelt bleiben, und darauf, dass die App nie einen Dialog des
 * Browsers öffnet. Heute ist in allen Tests der 29.10.2026 (Wiener Zeit).
 */
const test = base.extend<{ browserErrors: void; noBrowserDialogs: void; fixedToday: void }>({
  browserErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      const watch = (page: Page) => page.on('pageerror', (error) => errors.push(error.message));
      for (const page of context.pages()) watch(page);
      context.on('page', watch);
      await use();
      expect(errors, 'unbehandelte Fehler im Browser').toEqual([]);
    },
    { auto: true },
  ],
  noBrowserDialogs: [
    async ({ context }, use) => {
      const dialogs: string[] = [];
      const watch = (page: Page) =>
        page.on('dialog', (dialog) => {
          dialogs.push(`${dialog.type()}: ${dialog.message()}`);
          void dialog.dismiss();
        });
      for (const page of context.pages()) watch(page);
      context.on('page', watch);
      await use();
      expect(dialogs, 'Dialoge des Browsers').toEqual([]);
    },
    { auto: true },
  ],
  fixedToday: [
    async ({ context }, use) => {
      await context.clock.setFixedTime(new Date('2026-10-29T12:00:00+01:00'));
      await use();
    },
    { auto: true },
  ],
});

// Die Anfragen an GitHub laufen über page.route. Ein Service Worker würde sie am Test vorbei beantworten.
// Die Fläche ist niedrig genug, dass die Sperrenseite scrollt.
test.use({ serviceWorkers: 'block', viewport: { width: 1180, height: 820 } });

const SEITE = '#/sperren/IB-2027-03';
const opened = (page: Page) => page.waitForFunction(() => 'currentPage' in (window.__notizbuch ?? {}));
const koepfe = (page: Page) => page.locator('.monatskopf');
const strokeCount = (page: Page) => page.evaluate(() => window.__notizbuch.currentPage().strokes.length);

/** Oberkante der Seiteneinheit, die gerade am oberen Rand der Bühne liegt. */
async function obenSeite(page: Page): Promise<number> {
  const stage = (await page.locator('.buehne').boundingBox())!;
  const v = await viewOf(page);
  return (stage.y - v.y) / v.scale;
}

/** Scrollt, bis die Bühne mindestens `ziel` Seiteneinheiten tiefer beginnt. */
async function scrolleBis(page: Page, ziel: number): Promise<void> {
  for (let i = 0; i < 40 && (await obenSeite(page)) < ziel; i++) {
    await wheel(page, [600, 400], { dy: 120 });
  }
  expect(await obenSeite(page)).toBeGreaterThanOrEqual(ziel);
}

/** Prüft Text, Oberkante, linke Kanten und Breite der zwei stehenden Kästchen. */
async function pruefeKoepfe(page: Page): Promise<void> {
  await expect(koepfe(page)).toHaveCount(2);
  await expect(koepfe(page)).toHaveText(['März 2027', 'April 2027']);
  const stage = (await page.locator('.buehne').boundingBox())!;
  const v = await viewOf(page);
  const boxes = await koepfe(page).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
  const links = [v.x + 40 * v.scale, v.x + 608 * v.scale];
  boxes.forEach((b, i) => {
    expect(Math.abs(b.left - links[i]), `linke Kante ${i}`).toBeLessThanOrEqual(1);
    expect(Math.abs(b.width - 544 * v.scale), `Breite ${i}`).toBeLessThanOrEqual(1);
    expect(Math.abs(b.top - stage.y), `Oberkante ${i}`).toBeLessThanOrEqual(1);
  });
}

/** Das Kästchen nimmt nichts an: keine Eingabe, nicht vorgelesen, und echtes Treffen am Mittelpunkt geht hindurch. */
async function pruefeDurchlaessig(page: Page): Promise<void> {
  const kopf = koepfe(page).first();
  await expect(kopf).toHaveCSS('pointer-events', 'none');
  await expect(kopf).toHaveAttribute('aria-hidden', 'true');
  const b = (await kopf.boundingBox())!;
  const getroffen = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('.monatskopf') !== null,
    { x: b.x + b.width / 2, y: b.y + b.height / 2 },
  );
  expect(getroffen, 'ein Treffer am Mittelpunkt liegt auf dem Kästchen').toBe(false);
}

test('the month boxes stand at the top while the days scroll beneath', async ({ page }) => {
  await openSeeded(page, SEITE);
  await opened(page);
  await expect(koepfe(page)).toHaveCount(0);
  await scrolleBis(page, 700);
  await pruefeKoepfe(page);
});

test('zoomed and moved sideways the boxes stay over their columns', async ({ page }) => {
  await openSeeded(page, SEITE);
  await opened(page);
  const vorher = (await viewOf(page)).scale;
  await wheel(page, [600, 400], { ctrl: true, dy: -300 });
  expect((await viewOf(page)).scale).toBeGreaterThan(vorher);
  await scrolleBis(page, 700);
  // Das seitliche Schieben bewegt die Ansicht wirklich, in beide Richtungen: Sonst prüften die Kästchen nichts Neues.
  const vorSchieben = await viewOf(page);
  await wheel(page, [600, 400], { dx: 150 });
  const rechts = await viewOf(page);
  expect(rechts.x).not.toBe(vorSchieben.x);
  await pruefeKoepfe(page);
  await wheel(page, [600, 400], { dx: -400 });
  expect((await viewOf(page)).x).not.toBe(rechts.x);
  await pruefeKoepfe(page);
});

test('at the very top the boxes appear only once', async ({ page }) => {
  await openSeeded(page, SEITE);
  await opened(page);
  await scrolleBis(page, 700);
  await expect(koepfe(page)).toHaveCount(2);
  await wheel(page, [600, 400], { dy: -5000 });
  await expect(koepfe(page)).toHaveCount(0);
  // Der Schwung nach oben führt über den Anfang des Blatts hinaus. Zurück, bis die Bühne am Blatt beginnt: Dort stehen oben die Kästchen
  // des Blatts selbst im Bild, die stehenden bleiben weg, und das Blatt malt sie grau auf Papier.
  for (let i = 0; i < 40 && (await obenSeite(page)) < 0; i++) await wheel(page, [600, 400], { dy: 60 });
  const oben = await obenSeite(page);
  expect(oben).toBeGreaterThanOrEqual(0);
  expect(oben).toBeLessThanOrEqual(SPERREN_KOPF.oben);
  await expect(koepfe(page)).toHaveCount(0);
  const x = SPERREN_GEOMETRIE.spalten[0] + 4;
  // Das Blatt malt sich erst, wenn sein Bild gelesen ist: darauf warten.
  await expect
    .poll(async () => {
      const kasten = await colorAt(page, [x, SPERREN_KOPF.oben + SPERREN_KOPF.hoehe / 2]);
      const papier = await colorAt(page, [x, SPERREN_KOPF.oben - 12]);
      return papier.some((v) => v > 200) && kasten.join() !== papier.join();
    })
    .toBe(true);
});

test('a pen stroke over a month box still writes', async ({ page }) => {
  await openSeeded(page, SEITE);
  await opened(page);
  await scrolleBis(page, 700);
  await expect(koepfe(page)).toHaveCount(2);
  await pruefeDurchlaessig(page);
  const box = (await koepfe(page).first().boundingBox())!;
  const y = box.y + box.height / 2;
  const before = await strokeCount(page);
  const p = pen(page);
  await p.downOn('.flaeche', box.x + 40, y);
  await p.moveOn('.flaeche', box.x + 120, y + 4);
  await p.moveOn('.flaeche', box.x + 200, y);
  await p.upOn('.flaeche', box.x + 200, y);
  await expect.poll(() => strokeCount(page)).toBe(before + 1);
});

test('a finger drag that starts on a month box scrolls the page', async ({ page }) => {
  await openSeeded(page, SEITE);
  await opened(page);
  await scrolleBis(page, 700);
  await expect(koepfe(page)).toHaveCount(2);
  await pruefeDurchlaessig(page);
  const v = await viewOf(page);
  const top = await obenSeite(page);
  const x = 300;
  const y0 = top + 16;
  const before = v.y;
  await touch(page).stroke([
    [x, y0],
    [x, y0 + 60],
    [x, y0 + 120],
  ]);
  await expect.poll(async () => (await viewOf(page)).y).not.toBe(before);
});

test('the second window shows the boxes too', async ({ context, page }) => {
  await openSeeded(page, '#/tag/2026-10-29');
  const second = await context.newPage();
  await shareRepos(page, second);
  await second.goto('/notizbuch/#/sperren/IB-2027-03');
  await opened(second);
  await expect(second.getByText('Das Notizbuch ist schon in einem anderen Fenster offen.', { exact: true })).toBeVisible();
  await scrolleBis(second, 700);
  await pruefeKoepfe(second);
});
