import { expect, test as base, type Page } from '@playwright/test';
import { openSeeded } from './helpers/app';
import { centerOf, pen } from './helpers/pointer';

// Die Knöpfe der Werkzeugleiste mit dem Stift: Er löst beim Abheben aus, auch knapp neben dem Knopf (auf dem Rand der Leiste oder an
// einer Trennlinie). Den Klick, den Safari nach dem Stift noch schickt, ahmt der Test mit `detail` 1 nach: Er löst nichts ein zweites
// Mal aus. Maus und Tastatur gehen wie bisher.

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

test('the click Safari sends after the pen does not act twice', async ({ page }) => {
  await openSeeded(page, DAY);
  const fueller = tool(page, 'Füllfeder');
  // Der erste Tipp wählt die Füllfeder. Löste der Klick danach noch einmal aus, ginge ihr Fenster auf.
  await pen(page).tapOn(toolAt('Füllfeder'));
  await expect(fueller).toHaveAttribute('aria-pressed', 'true');
  await fueller.dispatchEvent('click', { detail: 1 });
  await expect(fueller).toHaveAttribute('aria-expanded', 'false');
  // Der zweite öffnet es. Löste der Klick danach noch einmal aus, ginge es gleich wieder zu.
  await pen(page).tapOn(toolAt('Füllfeder'));
  await expect(fueller).toHaveAttribute('aria-expanded', 'true');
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
  await expect(fueller).toHaveAttribute('aria-expanded', 'true');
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
