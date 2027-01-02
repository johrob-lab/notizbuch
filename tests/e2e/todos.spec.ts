import { expect, test as base, type Page } from '@playwright/test';
import { setzePunkt } from '../../src/lib/punkte';
import { bringToForeground, networkBack, openSeeded, queueChange, queued, sendToBackground, type RepoMock } from './helpers/app';
import { mockClaude } from './helpers/claude';
import { pen } from './helpers/pointer';
import { doppeltipp, nachDemWechsel } from './helpers/touch';

// Die Liste der offenen Punkte am iPad (`#/todos`): der Knopf „To-Dos“ in der Leiste, die Themenknöpfe im Morgenbriefing und der
// Haken, der in Liste und Briefing zugleich gilt. Liste und Notiz sind erfunden und haben die Form, in der die Routinen sie schreiben.

/**
 * Jeder Test achtet auf Fehler, die im Browser unbehandelt bleiben, und darauf, dass die App nie einen Dialog des
 * Browsers öffnet. Heute ist in allen Tests Montag, der 04.01.2027, 12:00 Uhr (Wiener Zeit).
 */
const test = base.extend<{ browserErrors: void; noBrowserDialogs: void; fixedToday: void }>({
  browserErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await use();
      expect(errors, 'unbehandelte Fehler im Browser').toEqual([]);
    },
    { auto: true },
  ],
  noBrowserDialogs: [
    async ({ page }, use) => {
      const dialogs: string[] = [];
      page.on('dialog', (dialog) => {
        dialogs.push(`${dialog.type()}: ${dialog.message()}`);
        void dialog.dismiss();
      });
      await use();
      expect(dialogs, 'Dialoge des Browsers').toEqual([]);
    },
    { auto: true },
  ],
  fixedToday: [
    async ({ page }, use) => {
      await page.clock.setFixedTime(new Date('2027-01-04T12:00:00+01:00'));
      await use();
    },
    { auto: true },
  ],
});

const HOCH = { width: 820, height: 1180 };
const QUER = { width: 1194, height: 834 };

// Die Anfragen an GitHub laufen über page.route. Ein Service Worker würde sie am Test vorbei beantworten. Die Ansicht ist ein iPad hochkant.
test.use({ serviceWorkers: 'block', viewport: HOCH, hasTouch: true });

const DAY = '#/tag/2027-01-04';
const TODOS = '#/todos';
const LISTE_PFAD = '07 Anhänge/Notizbuch/_Offene Punkte.md';
const NOTIZ_PFAD = '05 Daily Notes/2027-01-04.md';

const PLANUNG = 'Musterplanung 2027';
/** Ein Thema mit allem, was in einer Adresse kodiert sein muss: Leerzeichen, Schrägstrich, `&` und Umlaut. */
const GARTEN = 'Beispielhaus / Hof & Gärten';
const GARTEN_ADRESSE = '#/todos/Beispielhaus%20%2F%20Hof%20%26%20G%C3%A4rten';

/** So viele Punkte eines Themas, dass die Liste nicht auf den Bildschirm passt: `Muster 1`, `Muster 2` … */
const viele = (name: string, kennung: string): string =>
  Array.from({ length: 30 }, (_, i) => `- [ ] ${name} ${i + 1} (22.12.) %%punkt:${kennung}${String(i + 1).padStart(6, '0')} quelle:[[2026-12-22]] seit:2026-12-22%%\n`).join('');

const LISTE = `---
tags: [notizbuch]
---
# Offene Punkte

Stand 04.01.2027, 07:15. Diese Liste schreibt die Routine morgens und abends neu. %%stand:2027-01-04T07:15 briefing:2027-01-04%%

## Vermutlich erledigt
- [ ] Muster am Mo 14.12. zusagen (25.11., Mails) %%punkt:1a2b3c4d quelle:[[2026-11-25]] seit:2026-11-25 frist:2026-12-14%%
  - Grund: Der Termin am 14.12. ist vorbei.

## ${PLANUNG}
- [ ] Liste A einspielen (22.12.) %%punkt:5e6f7a8b quelle:[[2026-12-22]] seit:2026-12-16 frist:2027-01-08%%
  - Antwort (23.12.): mache ich im Jänner
- [ ] Plan B ablegen (23.12.) %%punkt:3a4b5c6d quelle:[[2026-12-23]] seit:2026-12-23%%
${viele('Muster', 'aa')}
## ${GARTEN}
- [ ] Dach messen (03.01.) %%punkt:3c4d5e6f quelle:[[2027-01-03]] seit:2027-01-03%%
${viele('Beet', 'bb')}
## Zuletzt abgehakt
- [x] Ofen bestellen (22.12., ${GARTEN}) %%punkt:9c0d1e2f quelle:[[2026-12-22]] am:2027-01-03%%
`;

const NOTIZ = `---
date: 2027-01-04
tags: [daily]
---
# 2027-01-04

## Morgenbriefing (automatisch)

### Offene Punkte

**Fällig**
- [ ] Liste A einspielen (22.12., ${PLANUNG}, fällig 08.01.) %%quelle:[[2026-12-22]] punkt:5e6f7a8b%%
  - Antwort (23.12.): mache ich im Jänner

**Neu seit dem letzten Briefing**
- [ ] Dach messen (03.01., ${GARTEN}) %%quelle:[[2027-01-03]] punkt:3c4d5e6f%%
- und 9 weitere zu ${GARTEN} in der Liste

**Alle Punkte nach Thema**
[[_Offene Punkte#Vermutlich erledigt|Vermutlich erledigt 1]] · [[_Offene Punkte#${PLANUNG}|${PLANUNG} 32]] · [[_Offene Punkte#${GARTEN}|${GARTEN} 31]]
`;

const FILES = { [LISTE_PFAD]: LISTE, [NOTIZ_PFAD]: NOTIZ };

const hash = (page: Page) => page.evaluate(() => window.location.hash);
const go = (page: Page, next: string) => page.evaluate((h) => void (window.location.hash = h), next);
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const checkbox = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });
const leiste = (page: Page) => page.locator('header.topbar');
const status = (page: Page) => page.getByTestId('status');
const waitForDay = (page: Page, day: string) => page.waitForFunction((d) => window.__notizbuch?.currentPage?.().key === d, day);

const liste = (page: Page) => page.getByRole('region', { name: 'Offene Punkte', exact: true });
/** Der Knopf in der Überschrift eines Themas. */
const kopf = (page: Page, thema: string) => liste(page).getByRole('heading', { level: 2 }).filter({ hasText: thema }).getByRole('button');
/** Die Themen, die offen sind, in ihrer Reihenfolge. */
const offeneThemen = (page: Page) => liste(page).locator('h2 button[aria-expanded="true"] span:nth-child(2)').allTextContents();
const zeile = (page: Page, text: string) => liste(page).getByRole('listitem').filter({ has: checkbox(page, text) });
const stelle = (page: Page) => liste(page).evaluate((el) => el.scrollTop);

/** Die Liste von der Tagesseite aus über den Knopf in der Leiste. */
async function zurListe(page: Page): Promise<void> {
  await link(page, 'To-Dos').click();
  await expect(liste(page).getByRole('heading', { level: 1, name: 'Offene Punkte' })).toBeVisible();
}

/** Öffnet die Tagesseite von heute und wartet auf das Briefing: Dann liegt die Notiz auf dem Gerät. */
async function opened(page: Page, files: Record<string, string> = FILES): Promise<RepoMock> {
  const repo = await openSeeded(page, DAY, { files });
  await expect(page.getByRole('region', { name: 'Morgenbriefing' })).toHaveAttribute('aria-busy', 'false');
  return repo;
}

/** Wartet, bis der Browser zwei Bilder gezeichnet hat: Dann ist gemeldet, was gescrollt ist, und er hat die Stelle selbst nachgerückt. */
const zweiBilder = (page: Page) => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

/** Scrollt die Liste, bis dieser Punkt in der Mitte steht, und wartet, bis sie sich die Stelle gemerkt hat (ein Bild später). */
async function scrolleZu(page: Page, text: string): Promise<number> {
  await zeile(page, text).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await zweiBilder(page);
  return stelle(page);
}

/** Das Thema ist offen, und seine Überschrift steht ganz oben in der Liste. */
async function stehtOben(page: Page, thema: string): Promise<void> {
  await expect(kopf(page, thema)).toHaveAttribute('aria-expanded', 'true');
  const abstand = await kopf(page, thema).evaluate((el) => el.getBoundingClientRect().top - el.closest('.punkte-liste')!.getBoundingClientRect().top);
  expect(Math.abs(abstand), `${thema} steht oben`).toBeLessThanOrEqual(1);
}

/** Lädt hoch, was wartet, und gibt die Schreibzugriffe zurück, sobald `count` angekommen sind. */
async function upload(page: Page, repo: RepoMock, count: number) {
  await sendToBackground(page);
  await expect.poll(() => repo.puts.length).toBe(count);
  return repo.puts;
}

/** Derselbe Text mit Haken an diesen Punkten. */
const abgehakt = (md: string, ...kennungen: string[]) => kennungen.reduce((text, id) => setzePunkt(text, id, { erledigt: true })!, md);

// ---------- Knopf und Seite ----------

test('the button opens the list in portrait and landscape', async ({ page }) => {
  await opened(page);
  for (const size of [HOCH, QUER]) {
    await page.setViewportSize(size);
    await go(page, DAY);
    await waitForDay(page, '2027-01-04');
    await expect(link(page, 'To-Dos')).not.toHaveAttribute('aria-current', 'page');
    await zurListe(page);
    expect(await hash(page)).toBe(TODOS);
    await expect(liste(page).getByText('Stand 04.01., 07:15 · 64 offen', { exact: true })).toBeVisible();
    await expect(link(page, 'To-Dos')).toHaveAttribute('aria-current', 'page');
    await expect(leiste(page).locator('[aria-current]')).toHaveCount(1);

    // Die Leiste bleibt eine Zeile. Der Stand ist ein kurzer Text in ihrer Mitte, darum zählen die Knöpfe und Blöcke daneben.
    const bar = await leiste(page).evaluate((el) => ({
      tops: [...el.children].filter((child) => !child.classList.contains('status')).map((child) => (child as HTMLElement).offsetTop),
      hoehe: el.getBoundingClientRect().height,
      breit: el.scrollWidth - el.clientWidth,
    }));
    expect(new Set(bar.tops).size, `Oberkanten ${bar.tops}`).toBe(1);
    expect(bar.hoehe, 'eine Zeile').toBeLessThan(70);
    expect(bar.breit, 'nichts ragt über den Rand').toBe(0);

    // Der Inhalt ist höchstens 760 Punkte breit, auch wenn die Liste das ganze Fenster füllt.
    const breiten = await liste(page).evaluate((el) => [...el.children].map((child) => child.getBoundingClientRect().width));
    expect(Math.max(...breiten)).toBeLessThanOrEqual(760);
  }
});

test('the list is no page to write on: nothing to step to, no month tabs, no full screen and no Frag Claude', async ({ page }) => {
  await mockClaude(page);
  await openSeeded(page, DAY, { files: FILES, settings: { kiKey: 'sk-ant-test-0000', pruefen: false } });
  await expect(button(page, 'Vollbild')).toBeVisible();
  await button(page, 'Frag Claude').click();
  const fenster = page.locator('.frag-fenster');
  await expect(fenster).toBeVisible();

  await zurListe(page);
  for (const name of ['Vorige Seite', 'Nächste Seite']) await expect(button(page, name)).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('navigation', { name: 'Monate' })).toHaveCount(0);
  await expect(page.getByTestId('surface')).toHaveCount(0);
  await expect(button(page, 'Vollbild')).toHaveCount(0);
  await expect(button(page, 'Frag Claude')).toHaveCount(0);
  await expect(fenster).toBeHidden();

  // Zurück auf der Tagesseite gilt wieder, was vorher galt. Im Vollbild zeigt die Liste trotzdem die ganze Leiste.
  await link(page, 'Heute').click();
  await waitForDay(page, '2027-01-04');
  await expect(fenster).toBeVisible();
  await button(page, 'Vollbild').click();
  await expect(link(page, 'To-Dos')).toHaveCount(0);
  await go(page, TODOS);
  await expect(liste(page)).toBeVisible();
  await expect(page.locator('#app')).not.toHaveClass(/vollbild/);
  await expect(link(page, 'To-Dos')).toHaveAttribute('aria-current', 'page');
});

test('without the file the page says when it comes', async ({ page }) => {
  const repo = await opened(page, { [NOTIZ_PFAD]: NOTIZ });
  await zurListe(page);
  await expect(liste(page).getByText('Die Liste kommt mit dem nächsten Lauf der Routine.', { exact: true })).toBeVisible();
  await expect(liste(page).getByRole('checkbox')).toHaveCount(0);
  // Auch ein Haken im Briefing legt sie nicht an.
  await go(page, DAY);
  await checkbox(page, `Dach messen (03.01., ${GARTEN})`).check();
  const puts = await upload(page, repo, 1);
  expect(puts.map((put) => put.path)).toEqual([NOTIZ_PFAD]);
  expect(repo.read(LISTE_PFAD)).toBeUndefined();
});

test('a long word and a long topic stay inside', async ({ page }) => {
  const thema = `Thema ${'L'.repeat(140)} mit ${'vielen Wörtern '.repeat(12).trim()}`;
  const wort = 'W'.repeat(160);
  const punkt = `- [ ] ${wort} (22.12., ${thema}) %%punkt:cc000001 quelle:[[2026-12-22]] seit:2026-12-22 frist:2027-01-08%%\n  - Hinweis (28.12.): ${wort}\n`;
  await opened(page, {
    [LISTE_PFAD]: LISTE.replace('## Vermutlich erledigt\n', `## Vermutlich erledigt\n${punkt}`).replaceAll(`## ${GARTEN}`, `## ${thema}`),
    [NOTIZ_PFAD]: NOTIZ.replace(`[[_Offene Punkte#${GARTEN}|${GARTEN} 31]]`, `[[_Offene Punkte#${thema}|${thema} 31]]`),
  });
  // Im Briefing bleibt der Knopf in der Karte, sein Name bricht darin um.
  const knopf = link(page, `${thema} 31`);
  await knopf.scrollIntoViewIfNeeded();
  const inhalt = (await page.locator('.karte.briefing .karten-inhalt').boundingBox())!;
  const box = (await knopf.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(inhalt.x);
  expect(box.x + box.width).toBeLessThanOrEqual(inhalt.x + inhalt.width + 0.5);
  expect(await knopf.evaluate((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]), 'der Name bleibt im Knopf').toEqual([0, 0]);
  await knopf.click();
  await expect(kopf(page, thema)).toHaveAttribute('aria-expanded', 'true');

  for (const width of [820, 744, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const quer = await liste(page).evaluate((el) => ({ liste: el.scrollWidth - el.clientWidth, seite: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    expect(quer, `bei ${width} Punkten`).toEqual({ liste: 0, seite: 0 });
  }
});

test('the frame of the tab key lies outside a box, and a due date stays in one line', async ({ page }) => {
  await opened(page);
  await zurListe(page);
  const box = checkbox(page, 'Muster am Mo 14.12. zusagen');
  await box.check();
  await kopf(page, 'Vermutlich erledigt').focus();
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
  // Abgehakt ist das Kästchen so grün wie der Rahmen: Innen wäre er nicht zu sehen.
  await expect(box).toHaveCSS('outline-style', 'solid');
  await expect(box).toHaveCSS('outline-offset', '2px');

  // In einem immer schmaleren Fenster bricht die Zeile „Mails · war fällig 14.12.“ irgendwann um: vor der Frist, nie mitten in ihr.
  const frist = zeile(page, 'Muster am Mo 14.12. zusagen').getByText('war fällig 14.12.', { exact: true });
  for (let width = 400; width >= 250; width -= 10) {
    await page.setViewportSize({ width, height: 800 });
    const zeilen = await frist.evaluate((el) => new Set([...el.getClientRects()].map((r) => Math.round(r.top))).size);
    expect(zeilen, `Zeilen der Frist bei ${width} Punkten`).toBe(1);
  }
});

// ---------- Abhaken ----------

test('a tick goes up once, in the list and in the latest briefing', async ({ page }) => {
  const repo = await opened(page);
  await zurListe(page);
  await kopf(page, PLANUNG).click();
  await checkbox(page, 'Liste A einspielen').check();
  await expect(kopf(page, PLANUNG)).toContainText('31');
  await expect.poll(async () => Object.keys(await queued(page)).sort()).toEqual([NOTIZ_PFAD, LISTE_PFAD].sort());
  await upload(page, repo, 2);
  // Je Datei ist genau ein Kästchen anders, alles andere bleibt Byte für Byte.
  expect(Object.fromEntries(repo.puts.map((put) => [put.path, put.text]))).toEqual({
    [LISTE_PFAD]: LISTE.replace('- [ ] Liste A', '- [x] Liste A'),
    [NOTIZ_PFAD]: NOTIZ.replace('- [ ] Liste A', '- [x] Liste A'),
  });
  await expect(status(page)).toHaveText('Gesichert');
  expect(repo.puts).toHaveLength(2);
  await expect(checkbox(page, 'Liste A einspielen')).toBeChecked();
});

test('Bleibt offen writes its word and can be taken back', async ({ page }) => {
  const repo = await opened(page);
  await zurListe(page);
  const punkt = zeile(page, 'Muster am Mo 14.12. zusagen');
  const bleibt = punkt.getByRole('button', { name: 'Bleibt offen', exact: true });
  await bleibt.click();
  await expect(bleibt).toHaveAttribute('aria-pressed', 'true');
  await expect(punkt.getByText('Steht ab dem nächsten Lauf wieder unter Mails.', { exact: true })).toBeVisible();
  const mitWort = LISTE.replace('frist:2026-12-14%%', 'frist:2026-12-14 bleibt%%');
  await expect.poll(async () => (await queued(page))[LISTE_PFAD]).toBe(mitWort);
  await upload(page, repo, 1);
  expect(repo.read(LISTE_PFAD)).toBe(mitWort);

  await bringToForeground(page);
  await bleibt.click();
  await expect(bleibt).toHaveAttribute('aria-pressed', 'false');
  await expect(punkt.getByText(/Steht ab dem nächsten Lauf/)).toHaveCount(0);
  await expect.poll(async () => (await queued(page))[LISTE_PFAD]).toBe(LISTE);
  await upload(page, repo, 2);
  expect(repo.read(LISTE_PFAD)).toBe(LISTE);
  expect(repo.puts.map((put) => put.path)).toEqual([LISTE_PFAD, LISTE_PFAD]); // das Briefing geht das nichts an
});

test('a tick in the briefing shows in the list, and one in the list on the day page', async ({ page }) => {
  await opened(page);
  const imBriefing = checkbox(page, `Dach messen (03.01., ${GARTEN})`);
  await imBriefing.check();
  await zurListe(page);
  await kopf(page, GARTEN).click();
  await expect(checkbox(page, 'Dach messen')).toBeChecked();

  await checkbox(page, 'Dach messen').uncheck();
  await kopf(page, PLANUNG).click();
  await checkbox(page, 'Liste A einspielen').check();
  await link(page, 'Tag').click();
  await expect(checkbox(page, `Liste A einspielen (22.12., ${PLANUNG}, fällig 08.01.)`)).toBeChecked();
  await expect(imBriefing).not.toBeChecked();
});

test('ticks made offline survive a rewritten list', async ({ page }) => {
  const repo = await opened(page);
  await zurListe(page);
  await kopf(page, PLANUNG).click();
  repo.offline = true;
  await checkbox(page, 'Liste A einspielen').check();
  await checkbox(page, 'Plan B ablegen').check();
  await expect.poll(async () => (await queued(page))[LISTE_PFAD]).toBe(abgehakt(LISTE, '5e6f7a8b', '3a4b5c6d'));
  await sendToBackground(page);
  await expect(status(page)).toHaveText('Wartet auf Netz · 2 Änderungen');
  await bringToForeground(page);

  // Inzwischen schreibt die Routine die Liste neu: neuer Stand, andere Reihenfolge, ein neuer Punkt, und der vermutete ist weg.
  const neu = LISTE.replace('2027-01-04T07:15', '2027-01-04T19:00')
    .replace(/## Vermutlich erledigt\n(.+\n)+\n/, '')
    .replace(/(- \[ \] Liste A .+\n.+\n)(- \[ \] Plan B .+\n)/, '- [ ] Angebot für Max Beispiel schreiben (04.01.) %%punkt:7e8f9a0b quelle:[[2027-01-04]] seit:2027-01-04%%\n$2$1');
  expect(neu.indexOf('Plan B')).toBeLessThan(neu.indexOf('Liste A'));
  repo.commit(LISTE_PFAD, neu);
  repo.offline = false;
  await networkBack(page);

  await expect.poll(() => repo.puts.map((put) => put.path).sort()).toEqual([NOTIZ_PFAD, LISTE_PFAD].sort());
  expect(repo.read(LISTE_PFAD)).toBe(abgehakt(neu, '5e6f7a8b', '3a4b5c6d'));
  expect(repo.read(NOTIZ_PFAD)).toBe(abgehakt(NOTIZ, '5e6f7a8b'));
  expect([...repo.files.keys()].filter((path) => path.includes('(Konflikt'))).toEqual([]);
  // Auch die offene Liste zeigt die neue Fassung mit beiden Haken, sonst mit keinem.
  await expect(checkbox(page, 'Angebot für Max Beispiel schreiben')).not.toBeChecked();
  await expect(liste(page).getByText('Stand 04.01., 19:00 · 62 offen', { exact: true })).toBeVisible();
  await expect(liste(page).getByRole('checkbox', { checked: true })).toHaveCount(2);
  await expect(checkbox(page, 'Liste A einspielen')).toBeChecked();
  await expect(checkbox(page, 'Plan B ablegen')).toBeChecked();
});

test('when the routine rewrites the open list, a tap right then ticks nothing, and one’s own tick holds up no other', async ({ page }) => {
  const repo = await opened(page);
  await zurListe(page);
  await kopf(page, PLANUNG).click();
  const mitte = async (text: string) => {
    const box = (await checkbox(page, text).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  // Der eigene Haken steht in der Datei und ist neu gelesen: Gleich der nächste Tipp zählt auch.
  await page.touchscreen.tap(...(await mitte('Muster 1')));
  await expect.poll(async () => (await queued(page))[LISTE_PFAD]).toBe(abgehakt(LISTE, 'aa000001'));
  await page.touchscreen.tap(...(await mitte('Muster 2')));
  await expect(checkbox(page, 'Muster 2')).toBeChecked();
  await upload(page, repo, 1);

  // Die Routine schreibt neu, darum stehen danach andere Punkte an denselben Stellen.
  const neu = abgehakt(LISTE, 'aa000001', 'aa000002')
    .replace('2027-01-04T07:15', '2027-01-04T19:00')
    .replace(/## Vermutlich erledigt\n(.+\n)+\n/, '');
  repo.commit(LISTE_PFAD, neu);
  const [x, y] = await mitte('Muster 5');
  await bringToForeground(page);
  // Der Tipp kommt gleich nach dem Tausch: `expect` sähe nur alle paar hundert Millisekunden nach.
  await page.waitForFunction(() => document.querySelector('.punkte-liste')?.textContent?.includes('Stand 04.01., 19:00'));
  await page.touchscreen.tap(x, y);
  await nachDemWechsel(page);
  await expect(liste(page).getByRole('checkbox', { checked: true })).toHaveCount(2);
  await page.touchscreen.tap(x, y);
  await expect(liste(page).getByRole('checkbox', { checked: true })).toHaveCount(3);
});

// ---------- Themen aus dem Briefing ----------

test('a topic in the briefing opens the list there', async ({ page }) => {
  await opened(page);
  const zeileThemen = page.locator('.karte.briefing .themen');
  await expect(zeileThemen.getByRole('link')).toHaveText(['Vermutlich erledigt 1', `${PLANUNG} 32`, `${GARTEN} 31`]);
  await expect(zeileThemen).not.toContainText('·');
  await zeileThemen.scrollIntoViewIfNeeded();
  const ueberschrift = (await page.getByText('Alle Punkte nach Thema', { exact: true }).boundingBox())!;
  for (const thema of await zeileThemen.getByRole('link').all()) {
    const box = (await thema.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.y, 'unter der Überschrift').toBeGreaterThanOrEqual(ueberschrift.y + ueberschrift.height);
  }

  await link(page, `${GARTEN} 31`).tap();
  await expect.poll(() => hash(page)).toBe(GARTEN_ADRESSE);
  await expect(link(page, 'To-Dos')).toHaveAttribute('aria-current', 'page');
  await stehtOben(page, GARTEN);
  await expect(checkbox(page, 'Dach messen')).toBeInViewport();
  expect(await offeneThemen(page)).toEqual(['Vermutlich erledigt', GARTEN]);

  // Woanders hin scrollen, zurück ins Briefing und noch einmal auf dasselbe Thema: wieder dorthin. Einmal über die Leiste, einmal
  // mit „zurück“, und auch, wenn es inzwischen zu ist.
  await scrolleZu(page, 'Muster am Mo 14.12. zusagen');
  await link(page, 'Tag').click();
  await nachDemWechsel(page);
  await link(page, `${GARTEN} 31`).tap();
  await stehtOben(page, GARTEN);

  await nachDemWechsel(page);
  await kopf(page, GARTEN).click();
  await expect(kopf(page, GARTEN)).toHaveAttribute('aria-expanded', 'false');
  await page.goBack();
  await link(page, `${GARTEN} 31`).tap();
  await stehtOben(page, GARTEN);
});

// In der großen Karte beginnen die Themenknöpfe dort, wo in der Liste die Kästchen stehen.
for (const [lage, size] of [['in portrait', HOCH], ['in landscape', QUER]] as const) {
  test(`a double tap on a topic in the big briefing ticks no point of the list, ${lage}`, async ({ page }) => {
    await page.setViewportSize(size);
    await opened(page, { ...FILES, [NOTIZ_PFAD]: NOTIZ.replace('[[_Offene Punkte#Vermutlich erledigt|Vermutlich erledigt 1]] · ', '') });
    await button(page, 'Briefing durchgehen').click();
    const knopf = (await link(page, `${PLANUNG} 32`).boundingBox())!;
    const [x, y] = [knopf.x + 22, knopf.y + knopf.height / 2];
    await doppeltipp(page, x, y);
    await expect(kopf(page, PLANUNG)).toHaveAttribute('aria-expanded', 'true');
    await nachDemWechsel(page);
    await expect(liste(page).getByRole('checkbox', { checked: true })).toHaveCount(0);
    expect(await queued(page)).toEqual({});
    // Danach zählt ein Tipp an derselben Stelle: Dort steht wirklich ein Kästchen.
    await page.touchscreen.tap(x, y);
    await expect(liste(page).getByRole('checkbox', { checked: true })).toHaveCount(1);
  });
}

test('a double tap on a day in the list does not go on to another day', async ({ page }) => {
  await page.setViewportSize(QUER);
  await opened(page);
  await zurListe(page);
  await kopf(page, GARTEN).click();
  await scrolleZu(page, 'Beet 12');
  const tag = (await zeile(page, 'Beet 12').getByRole('link').boundingBox())!;
  const [x, y] = [tag.x + tag.width / 2, tag.y + tag.height / 2];
  await doppeltipp(page, x, y);
  await waitForDay(page, '2026-12-22');
  await nachDemWechsel(page);
  expect(await hash(page)).toBe('#/tag/2026-12-22');
  // An derselben Stelle steht jetzt der kleine Kalender. Ein Tipp danach öffnet den Tag, der dort steht.
  await page.touchscreen.tap(x, y);
  await expect.poll(() => hash(page)).toMatch(/^#\/tag\/2026-12-(?!22)/);
});

test('a double tap of the pen on a day in the list leaves no dot on that day, writing elsewhere counts at once', async ({ page }) => {
  await opened(page);
  await zurListe(page);
  await kopf(page, GARTEN).click();
  await scrolleZu(page, 'Beet 12');
  const tag = (await zeile(page, 'Beet 12').getByRole('link').boundingBox())!;
  const [x, y] = [tag.x + tag.width / 2, tag.y + tag.height / 2];
  const cdp = await page.context().newCDPSession(page);
  const stiftTipp = async () => {
    for (const type of ['mousePressed', 'mouseReleased'] as const) {
      await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, pointerType: 'pen', force: 0.5 });
    }
  };
  const striche = () => page.evaluate(() => window.__notizbuch.currentPage().strokes.length);
  await stiftTipp();
  await page.waitForTimeout(120);
  await stiftTipp();
  await waitForDay(page, '2026-12-22');
  await pen(page).stroke([[400, 900], [500, 900]]);
  expect(await striche()).toBe(1);
  // Danach schreibt der Stift auch dort, wo in der Liste der Tag stand.
  await nachDemWechsel(page);
  await stiftTipp();
  await expect.poll(striche).toBe(2);
});

test('a topic that the list does not have any more leads to the list as it was', async ({ page }) => {
  await opened(page, { ...FILES, [LISTE_PFAD]: LISTE.replace(`## ${GARTEN}`, '## Anderes Thema') });
  await link(page, `${GARTEN} 31`).click();
  await expect.poll(() => hash(page)).toBe(GARTEN_ADRESSE);
  await expect(kopf(page, 'Anderes Thema')).toHaveAttribute('aria-expanded', 'false');
  expect(await offeneThemen(page)).toEqual(['Vermutlich erledigt']);
  expect(await stelle(page)).toBe(0);
});

// Ein ganz normaler Morgen: Die Liste war gestern offen, die App blieb im Speicher, und die Routine hat Liste und Briefing neu geschrieben.
// Die Liste beginnt dann mit dem Text von gestern, der neue kommt einen Augenblick später. Was darüber dazukommt, gleicht Chromium beim
// Scrollen selbst aus, Safari erst ab Version 27: Davor ist es wie mit `overflow-anchor: none`.
const GESTERN = LISTE.replace('2027-01-04T07:15 briefing:2027-01-04', '2027-01-03T19:00 briefing:2027-01-03')
  .replace(/## Vermutlich erledigt\n(.+\n)+\n/, '')
  .replace(/## Beispielhaus.+\n(.+\n)+\n/, '');
for (const [lage, thema, knopf] of [
  ['new', GARTEN, `${GARTEN} 31`],
  ['back again above all others', 'Vermutlich erledigt', 'Vermutlich erledigt 1'],
  ['further down than before', PLANUNG, `${PLANUNG} 32`],
]) {
  for (const gleichtAus of [true, false]) {
    test(`in the morning the first tap leads to a topic that is ${lage}${gleichtAus ? '' : ', without scroll anchoring too'}`, async ({ page }) => {
      const repo = await opened(page, { [LISTE_PFAD]: GESTERN, [NOTIZ_PFAD]: NOTIZ.replace(/\*\*Alle Punkte nach Thema[^]*/, '') });
      if (!gleichtAus) await page.addStyleTag({ content: '.punkte-liste { overflow-anchor: none; }' });
      await zurListe(page);
      await expect(liste(page).getByRole('heading', { level: 2 })).toHaveText([/Musterplanung 2027/, /Zuletzt abgehakt/]);
      await kopf(page, PLANUNG).click();
      await scrolleZu(page, 'Muster 25');
      await link(page, 'Tag').click();

      await sendToBackground(page);
      repo.commit(LISTE_PFAD, LISTE);
      repo.commit(NOTIZ_PFAD, NOTIZ);
      await bringToForeground(page);
      await link(page, knopf).tap();
      await expect(liste(page).getByText('Stand 04.01., 07:15 · 64 offen', { exact: true })).toBeVisible();
      await zweiBilder(page);
      await stehtOben(page, thema);
    });
  }
}

// ---------- Zurückkommen ----------

test('a day opens, and the list comes back as it was', async ({ page }) => {
  await opened(page);
  await zurListe(page);
  await kopf(page, 'Vermutlich erledigt').click();
  await kopf(page, PLANUNG).click();
  await kopf(page, GARTEN).click();
  const vorher = await scrolleZu(page, 'Beet 12');
  expect(vorher).toBeGreaterThan(1000);

  // Mit „zurück“ des Browsers (am iPad: vom Rand wischen) und über den Knopf in der Leiste.
  for (const zurueck of [() => page.goBack(), () => link(page, 'To-Dos').click()]) {
    await zeile(page, 'Beet 12').getByRole('link', { name: '22.12.', exact: true }).click();
    await waitForDay(page, '2026-12-22');
    await zurueck();
    await expect(liste(page)).toBeVisible();
    expect(await hash(page)).toBe(TODOS);
    expect(await offeneThemen(page)).toEqual([PLANUNG, GARTEN]);
    expect(await stelle(page)).toBe(vorher);
    await nachDemWechsel(page);
  }

  // Auch der Filter bleibt, mit dem, was darin zu ist.
  await liste(page).getByRole('button', { name: 'Mit Frist', exact: true }).click();
  await kopf(page, 'Vermutlich erledigt').click();
  await zeile(page, 'Liste A einspielen').getByRole('link', { name: '22.12.', exact: true }).click();
  await waitForDay(page, '2026-12-22');
  await page.goBack();
  await expect(liste(page).getByRole('button', { name: 'Mit Frist', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await offeneThemen(page)).toEqual([PLANUNG]);
  await expect(liste(page).getByRole('checkbox')).toHaveCount(1);
});

test('back on the address of a topic the list stands where it was, only a new tap and a fresh start go to the topic', async ({ page }) => {
  await opened(page);
  await link(page, `${GARTEN} 31`).tap();
  await stehtOben(page, GARTEN);
  const amThema = await stelle(page);
  const vorher = await scrolleZu(page, 'Beet 20');
  expect(vorher).toBeGreaterThan(amThema + 300);
  await nachDemWechsel(page);

  await zeile(page, 'Beet 20').getByRole('link', { name: '22.12.', exact: true }).click();
  await waitForDay(page, '2026-12-22');
  await page.goBack();
  await expect(liste(page)).toBeVisible();
  expect(await hash(page)).toBe(GARTEN_ADRESSE);
  expect(await stelle(page)).toBe(vorher);
  // Ebenso weiter zurück ins Briefing und wieder vor.
  await page.goBack();
  await waitForDay(page, '2027-01-04');
  await page.goForward();
  await expect(liste(page)).toBeVisible();
  expect(await stelle(page)).toBe(vorher);

  // Derselbe Eintrag im Verlauf, aber die App beginnt neu: Was sie sich gemerkt hat, ist weg, und das Thema gilt.
  await page.reload();
  await stehtOben(page, GARTEN);
  // Ebenso in einem leeren Fenster. Eine andere Adresse auf der offenen Seite gilt wie ein neuer Tipp, in derselben Liste.
  await page.goto('about:blank');
  await page.goto(`/notizbuch/${GARTEN_ADRESSE}`);
  await stehtOben(page, GARTEN);
  await liste(page).evaluate((el) => el.setAttribute('data-probe', 'dieselbe'));
  await go(page, `#/todos/${encodeURIComponent(PLANUNG)}`);
  await stehtOben(page, PLANUNG);
  await expect(liste(page)).toHaveAttribute('data-probe', 'dieselbe');
});

// ---------- Die Leiste in schmalen Fenstern ----------

type Rahmen = { name: string; links: number; rechts: number; oben: number; unten: number };

/**
 * Die Leiste bei dieser Breite: ihre Höhe, die Rahmen ihrer Knöpfe und des Stands von links nach rechts, und die Knöpfe, aus denen ihr
 * Name ragt. Beim Stand zählt auch sein Text: Ein Wort, das nicht in seinen Rahmen passt, ragt daraus hervor.
 */
async function messeLeiste(page: Page, width: number): Promise<{ hoehe: number; rahmen: Rahmen[]; zuEng: string[] }> {
  await page.setViewportSize({ width, height: 1000 });
  return leiste(page).evaluate((el) => {
    const inhalt = (von: Element) => {
      const text = document.createRange();
      text.selectNodeContents(von);
      return [...text.getClientRects()];
    };
    const rahmen = (name: string, boxen: DOMRect[]) => ({
      name,
      links: Math.min(...boxen.map((b) => b.left)),
      rechts: Math.max(...boxen.map((b) => b.right)),
      oben: Math.min(...boxen.map((b) => b.top)),
      unten: Math.max(...boxen.map((b) => b.bottom)),
    });
    const knoepfe = [...el.querySelectorAll<HTMLElement>('a.pill, button.pill')]
      .filter((knopf) => knopf.offsetParent !== null)
      .map((knopf) => ({ name: knopf.getAttribute('aria-label') ?? knopf.textContent ?? '', box: knopf.getBoundingClientRect(), inhalt: inhalt(knopf) }));
    const stand = el.querySelector('.status')!;
    return {
      hoehe: el.getBoundingClientRect().height,
      rahmen: [...knoepfe.map((k) => rahmen(k.name, [k.box])), rahmen('Stand', [stand.getBoundingClientRect(), ...inhalt(stand)])].sort((a, b) => a.links - b.links),
      zuEng: knoepfe.filter((k) => k.inhalt.some((t) => t.left < k.box.left || t.right > k.box.right)).map((k) => k.name),
    };
  });
}

/** Misst die Leiste und prüft, was bei jeder Breite gilt: Nichts überdeckt sich, nichts ragt aus dem Fenster und kein Name aus seinem Knopf. */
async function pruefeLeiste(page: Page, width: number): Promise<{ hoehe: number; namen: string[] }> {
  const { hoehe, rahmen, zuEng } = await messeLeiste(page, width);
  const ueberdeckt = rahmen.flatMap((a, i) =>
    rahmen
      .slice(i + 1)
      .filter((b) => a.links < b.rechts && b.links < a.rechts && a.oben < b.unten && b.oben < a.unten)
      .map((b) => `${a.name} und ${b.name}`),
  );
  expect(ueberdeckt, `überdeckt sich bei ${width} Punkten`).toEqual([]);
  expect(zuEng, `Name ragt aus dem Knopf bei ${width} Punkten`).toEqual([]);
  expect(Math.max(...rahmen.map((r) => r.rechts)), `im Fenster bei ${width} Punkten`).toBeLessThanOrEqual(width);
  return { hoehe, namen: rahmen.map((r) => r.name) };
}

test('the status with 12 changes touches nothing', async ({ page }) => {
  const repo = await opened(page);
  // Die iPads im Hochformat, dazu die Grenzen, an denen die Leiste zusammenrückt: „To-Dos“ kam auf allen diesen Breiten dazu.
  const breiten = [1100, 1024, 981, 980, 901, 900, 834, 820, 810, 801, 800, 768, 744, 730];
  const inEinerZeile = ['Voriger Tag', 'Nächster Tag', 'Heute', 'Monat', 'Woche', 'Tag', 'To-Dos', 'Besprechungen', 'Sperren', 'Stand', 'Vollbild', 'Einstellungen'];
  await expect(status(page)).toHaveText('Gesichert');
  const hoehen = new Map<number, number>();
  for (const width of breiten) {
    const { hoehe, namen } = await pruefeLeiste(page, width);
    expect(namen, `bei ${width} Punkten`).toEqual(inEinerZeile);
    expect(hoehe, `eine Zeile bei ${width} Punkten`).toBeLessThan(70);
    hoehen.set(width, hoehe);
  }

  repo.offline = true;
  for (let i = 1; i <= 12; i++) await queueChange(page, `07 Anhänge/Notizbuch/2027/Probe ${i}.md`, 'Probe');
  await sendToBackground(page);
  await expect(status(page)).toHaveText('Wartet auf Netz · 12 Änderungen');
  for (const width of breiten) {
    const { hoehe, namen } = await pruefeLeiste(page, width);
    expect(namen, `bei ${width} Punkten`).toEqual(inEinerZeile);
    expect(hoehe, `so hoch wie mit „Gesichert“ bei ${width} Punkten`).toBe(hoehen.get(width));
  }
});

test('in a narrow window the bar wraps, To-Dos is there too, and 12 changes make it no higher than Gesichert', async ({ page }) => {
  const repo = await opened(page);
  /** Die Höhe der Leiste je Seite und Breite. In der Liste fehlt „Vollbild“, darum bricht die Leiste dort erst bei weniger Breite um. */
  const hoehen = async () => {
    const gemessen: Record<string, number> = {};
    for (const seite of [TODOS, DAY]) {
      await go(page, seite);
      await expect(page.locator('.topbar [aria-current="page"]')).toHaveText(seite === TODOS ? 'To-Dos' : 'Tag');
      for (const width of [729, 720, 700, 678, 650, 590, 507, 375, 320]) {
        const { hoehe, namen } = await pruefeLeiste(page, width);
        expect(namen, `${seite} bei ${width} Punkten`).toContain('To-Dos');
        gemessen[`${seite} ${width}`] = hoehe;
      }
    }
    return gemessen;
  };
  await expect(status(page)).toHaveText('Gesichert');
  const gesichert = await hoehen();

  repo.offline = true;
  for (let i = 1; i <= 12; i++) await queueChange(page, `07 Anhänge/Notizbuch/2027/Probe ${i}.md`, 'Probe');
  await sendToBackground(page);
  await expect(status(page)).toHaveText('Wartet auf Netz · 12 Änderungen');
  expect(await hoehen()).toEqual(gesichert);

  // In der letzten Zeile der Leiste ist neben dem Stand viel frei: Das nützt er und bricht dort nicht um.
  await page.setViewportSize({ width: 375, height: 1000 });
  const zeilen = await status(page).evaluate((el) => {
    const text = document.createRange();
    text.selectNodeContents(el);
    return text.getClientRects().length;
  });
  expect(zeilen, 'Zeilen des Stands bei 375 Punkten').toBe(1);
});
