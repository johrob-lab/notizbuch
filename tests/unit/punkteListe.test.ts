import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PUNKTE_PATH } from '../../src/lib/filenames';
import { setzePunkt } from '../../src/lib/punkte';
import type { SyncEngine } from '../../src/sync/engine';
import { PunkteListe } from '../../src/ui/PunkteListe';
import { setzeInListe } from '../../src/ui/punkteSpiegel';
import { FAILED } from '../../src/ui/texts';
import { LISTE, NEU_GESCHRIEBEN } from './punkteHelpers';

// Die Liste der offenen Punkte mit einer erfundenen Engine, die Dateien im Speicher hält. Jeder Test nimmt eine neue Engine, weil die App
// die letzte Antwort und die Ansicht der Liste je Engine merkt. Alles hier ist erfunden.

const HEUTE = '2027-01-04';
const NOTIZ_PFAD = '05 Daily Notes/2027-01-04.md';
const NOTIZ = [
  '## Morgenbriefing (automatisch)',
  '- [ ] Liste A einspielen (22.12., Musterplanung) %%quelle:[[2026-12-22]] punkt:5e6f7a8b%%',
  '- [ ] Muster am Mo 14.12. zusagen (25.11., Mails) %%quelle:[[2026-11-25]] punkt:1a2b3c4d%%',
  '',
].join('\n');

/** Eine Liste mit Fristen, alten und abgehakten Punkten und einer Notiz ohne Tag als Quelle. */
const BUNT = `# Offene Punkte

Stand 04.01.2027, 07:15. %%stand:2027-01-04T07:15 briefing:2027-01-04%%

## Vermutlich erledigt
- [ ] Muster zusagen (25.11., Mails) %%punkt:1a2b3c4d quelle:[[2026-11-25]] seit:2026-11-25 frist:2026-12-21%%
  - Grund: Der Termin am 21.12. ist vorbei.
  - Hinweis (28.12.): noch einmal nachgefragt
- [ ] Ordner anlegen (Skizzen zum Neubau, Beispielhaus) %%punkt:2b3c4d5e quelle:[[Skizzen zum Neubau]] seit:2026-12-30%%

## Musterplanung
- [ ] Plan abgeben (22.12.) %%punkt:aaaaaaa1 quelle:[[2026-12-22]] seit:2026-12-22 frist:2027-01-13%%
- [ ] Raum buchen (28.12.) %%punkt:aaaaaaa2 quelle:[[2026-12-28]] seit:2026-12-28 frist:2027-01-04%%
- [ ] Alte Liste prüfen (01.11.) %%punkt:aaaaaaa3 quelle:[[2026-11-01]] seit:2026-11-01%%
- [x] Muster bestellen (30.12.) %%punkt:aaaaaaa4 quelle:[[2026-12-30]] seit:2026-12-30 frist:2027-01-20%%

## Beispielhaus
- [ ] Dach messen (Skizzen zum Neubau) %%punkt:bbbbbbb1 quelle:[[Skizzen zum Neubau]] seit:2026-12-30%%

## Zuletzt abgehakt
- [x] Liste A einspielen (22.12., Musterplanung) %%punkt:ccccccc1 quelle:[[2026-12-22]] am:2027-01-03%%
- [x] Plan B ablegen (23.12., Musterplanung) %%punkt:ccccccc2 quelle:[[2026-12-23]] am:2027-01-02%%
`;

type Antwort = { text: string | null; unknown: boolean };

/** Ein Takt der Ereignisschleife: So lange dauert jeder Schritt einer langsamen Engine. */
const takt = () => new Promise<void>((resolve) => setTimeout(resolve));

/**
 * Eine Engine mit Dateien im Speicher. `lookup` liest zum Anzeigen, `peek`, `lookupFresh` und `write` braucht der Spiegel. Mit `langsam`
 * dauert jeder Schritt einen Takt, und `fremd` schreibt eine Datei, wie es die Routine oder ein anderes Gerät tut.
 */
function falscheEngine(dateien: Record<string, string> = { [PUNKTE_PATH]: LISTE }, o: { langsam?: boolean; readOnly?: boolean } = {}) {
  const hoerer = new Set<(paths: string[]) => void>();
  const warte = async () => {
    if (o.langsam) await takt();
  };
  const lies = async (path: string): Promise<Antwort> => {
    await warte();
    return { text: dateien[path] ?? null, unknown: false };
  };
  const engine = {
    readOnly: o.readOnly ?? false,
    lookup: vi.fn(lies),
    lookupFresh: vi.fn(lies),
    peek: vi.fn(async (path: string): Promise<string | null> => (await lies(path)).text),
    write: vi.fn(async (path: string, text: string, _kind: 'md' | 'svg'): Promise<void> => {
      await warte();
      dateien[path] = text;
    }),
    addRemoteChangeListener: vi.fn((listener: (paths: string[]) => void) => {
      hoerer.add(listener);
      return () => hoerer.delete(listener);
    }),
  };
  const fremd = (path: string, text: string) => {
    dateien[path] = text;
    for (const listener of hoerer) listener([path]);
  };
  return { engine, dateien, fremd, as: engine as unknown as SyncEngine };
}

/** Ein Versprechen, das der Test selbst erfüllt: So lange bleibt ein Schritt der Engine unterwegs. */
function tor() {
  let auf!: () => void;
  const zu = new Promise<void>((resolve) => (auf = resolve));
  return { zu, auf };
}

type Ziel = { thema: string; nr: number } | null;
const hosts: HTMLElement[] = [];

/** Lässt alles laufen, was fällig ist, und zeichnet es. */
const weiter = () => act(async () => void (await takt()));

function zeichne(host: HTMLElement, engine: SyncEngine, o: { heute?: string; ziel?: Ziel } = {}): void {
  act(() => render(h(PunkteListe, { engine, heute: o.heute ?? HEUTE, ziel: o.ziel }), host));
}

async function mount(engine: SyncEngine, o: { heute?: string; ziel?: Ziel } = {}): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  zeichne(host, engine, o);
  await weiter();
  return host;
}

/** Nimmt die Liste weg, wie ein Wechsel auf eine andere Seite. */
function unmount(host: HTMLElement): void {
  act(() => render(null, host));
  host.remove();
}

const scrollIntoView = vi.fn();
const echtesScrollen = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

beforeEach(() => {
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = function (this: Element, ...o: unknown[]) {
    scrollIntoView(this.textContent, ...o);
  };
});

afterEach(() => {
  for (const host of hosts.splice(0)) unmount(host);
  if (echtesScrollen) Object.defineProperty(Element.prototype, 'scrollIntoView', echtesScrollen);
});

const liste = (host: HTMLElement) => host.querySelector<HTMLElement>('section.punkte-liste')!;
/** Die Überschriften mit Pfeil, Name und Zahl, zum Beispiel `▸ Musterplanung 2`. */
const koepfe = (host: HTMLElement) => [...host.querySelectorAll('h2')].map((kopf) => [...kopf.querySelectorAll('span')].map((span) => span.textContent).join(' '));
const kopf = (host: HTMLElement, name: string) => [...host.querySelectorAll<HTMLButtonElement>('h2 button')].find((b) => b.textContent?.includes(name))!;
const klappe = (host: HTMLElement, name: string) => act(() => kopf(host, name).click());
const knopf = (wo: Element, name: string) => [...wo.querySelectorAll('button')].find((b) => b.textContent === name);
const waehle = (host: HTMLElement, name: string) => act(() => knopf(host, name)!.click());
const gedrueckt = (host: HTMLElement) => [...host.querySelectorAll('[role="group"] button')].map((b) => `${b.textContent}: ${b.getAttribute('aria-pressed')}`);
const texte = (host: HTMLElement) => [...host.querySelectorAll('li .text')].map((text) => text.textContent);
const zeile = (host: HTMLElement, text: string) => [...host.querySelectorAll('li')].find((li) => li.querySelector('.text')?.textContent === text)!;
const kaestchen = (host: HTMLElement, text: string) => zeile(host, text).querySelector<HTMLInputElement>('input[type="checkbox"]')!;
/** Ein Tipp auf das Kästchen: Der Browser dreht es um und meldet es. */
const tippe = (host: HTMLElement, text: string) => act(() => kaestchen(host, text).click());
const kleines = (host: HTMLElement, text: string) => [...zeile(host, text).querySelectorAll('.klein')].map((p) => p.textContent);
const stand = (host: HTMLElement) => host.querySelector('h1 + p')!.textContent;
const meldung = (host: HTMLElement) => host.querySelector('p[role="alert"]')!.textContent;

// ---------- Aufbau ----------

test('header, filters and sections with their numbers, and only what is probably done is open', async () => {
  const host = await mount(falscheEngine().as);
  expect(liste(host).getAttribute('aria-label')).toBe('Offene Punkte');
  expect(liste(host).getAttribute('aria-busy')).toBe('false');
  expect(host.querySelector('h1')!.textContent).toBe('Offene Punkte');
  expect(stand(host)).toBe('Stand 04.01., 07:15 · 3 offen'); // der Punkt unter „Zuletzt abgehakt“ zählt nicht
  expect(host.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Filter');
  expect(gedrueckt(host)).toEqual(['Alle: true', 'Mit Frist: false', 'Älter als 30 Tage: false']);
  expect(koepfe(host)).toEqual(['▾ Vermutlich erledigt 1', '▸ Musterplanung 2', '▸ Zuletzt abgehakt 1']);
  expect([...host.querySelectorAll('h2 button')].map((b) => b.getAttribute('aria-expanded'))).toEqual(['true', 'false', 'false']);
  expect(texte(host)).toEqual(['Muster am Mo 14.12. zusagen']); // was zu ist, ist nicht gezeichnet
});

test('a heading opens its section and closes it again', async () => {
  const host = await mount(falscheEngine().as);
  klappe(host, 'Musterplanung');
  expect(kopf(host, 'Musterplanung').getAttribute('aria-expanded')).toBe('true');
  expect(texte(host)).toEqual(['Muster am Mo 14.12. zusagen', 'Liste A einspielen', 'Plan B ablegen']);
  klappe(host, 'Musterplanung');
  klappe(host, 'Vermutlich erledigt');
  expect(texte(host)).toEqual([]);
});

test('a point has its box, its text and its day, and below in small what there is', async () => {
  const host = await mount(falscheEngine({ [PUNKTE_PATH]: BUNT }).as);
  klappe(host, 'Musterplanung');
  klappe(host, 'Beispielhaus');
  expect(kaestchen(host, 'Muster zusagen').getAttribute('aria-label')).toBe('Muster zusagen');
  const tag = zeile(host, 'Muster zusagen').querySelector('a')!;
  expect([tag.textContent, tag.getAttribute('href')]).toEqual(['25.11.', '#/tag/2026-11-25']);
  expect(kleines(host, 'Muster zusagen')).toEqual(['Mails · war fällig 21.12.', 'Grund: Der Termin am 21.12. ist vorbei.', 'Hinweis (28.12.): noch einmal nachgefragt']);
  // Eine Notiz ohne Tag: Ihr Name steht darunter, einen Link gibt es nicht. Das Thema steht nur in den festen Abschnitten dabei.
  expect(zeile(host, 'Ordner anlegen').querySelector('a')).toBeNull();
  expect(kleines(host, 'Ordner anlegen')).toEqual(['Skizzen zum Neubau · Beispielhaus']);
  expect(kleines(host, 'Dach messen')).toEqual(['Skizzen zum Neubau']);
  expect(kleines(host, 'Alte Liste prüfen')).toEqual([]);
});

test('a due date says whether it is over, and only then it is red', async () => {
  const engine = falscheEngine({ [PUNKTE_PATH]: BUNT }).as;
  const host = await mount(engine);
  klappe(host, 'Musterplanung');
  const frist = (text: string) => [...zeile(host, text).querySelectorAll('.klein span')].map((span) => [span.textContent, span.classList.contains('vorbei')]).at(-1);
  expect(frist('Muster zusagen')).toEqual(['war fällig 21.12.', true]);
  expect(frist('Raum buchen')).toEqual(['heute fällig', false]);
  expect(frist('Plan abgeben')).toEqual(['fällig 13.01.', false]);
  zeichne(host, engine, { heute: '2027-01-14' });
  expect(frist('Plan abgeben')).toEqual(['war fällig 13.01.', true]);
});

test('text from the list stays text, never markup', async () => {
  const md = LISTE.replace('Muster am Mo 14.12. zusagen', 'Muster <b>fett</b> & <img src=x onerror=alert(1)>').replace('Grund: Der', 'Grund: <i>Der</i>').replace('Mails)', '<u>Mails</u>)');
  const host = await mount(falscheEngine({ [PUNKTE_PATH]: md }).as);
  expect(texte(host)).toEqual(['Muster <b>fett</b> & <img src=x onerror=alert(1)>']);
  expect(host.querySelector('b, img, i, u')).toBeNull();
  expect(zeile(host, texte(host)[0]!).textContent).toContain('<u>Mails</u>');
  expect(zeile(host, texte(host)[0]!).textContent).toContain('<i>Der</i>');
});

// ---------- Filter ----------

test('a filter opens everything that fits with its numbers, and back at Alle the same sections are open as before', async () => {
  const host = await mount(falscheEngine({ [PUNKTE_PATH]: BUNT }).as);
  klappe(host, 'Vermutlich erledigt');
  klappe(host, 'Beispielhaus');
  expect(koepfe(host)).toEqual(['▸ Vermutlich erledigt 2', '▸ Musterplanung 3', '▾ Beispielhaus 1', '▸ Zuletzt abgehakt 2']);

  waehle(host, 'Mit Frist');
  expect(gedrueckt(host)).toEqual(['Alle: false', 'Mit Frist: true', 'Älter als 30 Tage: false']);
  // „Muster bestellen“ hat einen Haken: Er steht da, zählt aber nicht.
  expect(koepfe(host)).toEqual(['▾ Vermutlich erledigt 1', '▾ Musterplanung 2']);
  expect(texte(host)).toEqual(['Muster zusagen', 'Plan abgeben', 'Raum buchen', 'Muster bestellen']);
  expect(stand(host)).toBe('Stand 04.01., 07:15 · 6 offen'); // die Zahl oben gilt für die ganze Liste

  waehle(host, 'Älter als 30 Tage');
  expect(koepfe(host)).toEqual(['▾ Vermutlich erledigt 1', '▾ Musterplanung 1']);
  expect(texte(host)).toEqual(['Muster zusagen', 'Alte Liste prüfen']);

  waehle(host, 'Alle');
  expect(koepfe(host)).toEqual(['▸ Vermutlich erledigt 2', '▸ Musterplanung 3', '▾ Beispielhaus 1', '▸ Zuletzt abgehakt 2']);
});

test('a section closed with a filter on does not close it at Alle, and the filter opens it again when it is chosen anew', async () => {
  const host = await mount(falscheEngine({ [PUNKTE_PATH]: BUNT }).as);
  waehle(host, 'Mit Frist');
  klappe(host, 'Vermutlich erledigt');
  expect(koepfe(host)).toEqual(['▸ Vermutlich erledigt 1', '▾ Musterplanung 2']);
  waehle(host, 'Alle');
  expect(koepfe(host)[0]).toBe('▾ Vermutlich erledigt 2');
  waehle(host, 'Mit Frist');
  expect(koepfe(host)).toEqual(['▾ Vermutlich erledigt 1', '▾ Musterplanung 2']);
});

// ---------- Sätze statt der Liste ----------

/** Alles unter der Überschrift, ohne die zwei leeren Meldezeilen. */
const satz = (host: HTMLElement) => [...liste(host).children].filter((el) => el.localName !== 'h1' && el.textContent !== '').map((el) => el.textContent);

test('while the list is read, and when it can not be read, a sentence stands there instead', async () => {
  const { engine, as } = falscheEngine();
  const lesen = tor();
  engine.lookup.mockImplementationOnce(async () => {
    await lesen.zu;
    return { text: null, unknown: false };
  });
  const host = await mount(as);
  expect(satz(host)).toEqual(['Offene Punkte werden geladen …']);
  expect(liste(host).getAttribute('aria-busy')).toBe('true');
  lesen.auf();
  await weiter();
  expect(satz(host)).toEqual(['Die Liste kommt mit dem nächsten Lauf der Routine.']); // es gibt die Datei noch nicht
  expect(liste(host).getAttribute('aria-busy')).toBe('false');
});

test.each<[string, string, () => Promise<Antwort>]>([
  ['there is no network and no copy', 'Offene Punkte: ohne Netz nicht geladen', async () => ({ text: null, unknown: true })],
  ['the file can not be read', 'Die Liste lässt sich nicht lesen.', async () => Promise.reject(new TypeError('kein UTF-8'))],
  ['there are no points in it', 'Keine offenen Punkte', async () => ({ text: '# Offene Punkte\n', unknown: false })],
  ['it is empty', 'Keine offenen Punkte', async () => ({ text: '', unknown: false })],
])('when %s the page says: %s', async (_fall, erwartet, antwort) => {
  const { engine, as } = falscheEngine();
  engine.lookup.mockImplementation(antwort);
  const host = await mount(as);
  expect(satz(host).at(-1)).toBe(erwartet);
  expect(host.querySelector('h1')!.textContent).toBe('Offene Punkte');
  expect(host.querySelector('h2, li, [role="group"]')).toBeNull();
});

test('a filter without hits says so and can be left again', async () => {
  const host = await mount(falscheEngine({ [PUNKTE_PATH]: LISTE.replace(' frist:2026-12-14', '') }).as);
  waehle(host, 'Mit Frist');
  expect(satz(host).at(-1)).toBe('Nichts dabei');
  waehle(host, 'Alle');
  expect(koepfe(host)).toHaveLength(3);
});

test('without a time in the header only the number stands there', async () => {
  const host = await mount(falscheEngine({ [PUNKTE_PATH]: LISTE.replace('stand:2027-01-04T07:15 ', '') }).as);
  expect(stand(host)).toBe('3 offen');
});

// ---------- Abhaken ----------

test('a tick shows at once, stays while it is written and read again, and then the file counts', async () => {
  const { engine, dateien, fremd, as } = falscheEngine();
  const host = await mount(as);
  klappe(host, 'Musterplanung');
  const schreiben = tor();
  const lesen = tor();
  engine.write.mockImplementationOnce(async (path, text) => {
    await schreiben.zu;
    dateien[path] = text;
  });

  tippe(host, 'Liste A einspielen');
  const abgehakt = () => {
    expect(kaestchen(host, 'Liste A einspielen').checked).toBe(true);
    expect(zeile(host, 'Liste A einspielen').classList.contains('erledigt')).toBe(true);
    expect(kopf(host, 'Musterplanung').textContent).toContain('1');
    expect(stand(host)).toBe('Stand 04.01., 07:15 · 2 offen');
    expect(kaestchen(host, 'Plan B ablegen').checked).toBe(false);
  };
  abgehakt();
  await weiter();
  expect(engine.write).toHaveBeenCalledTimes(1);
  expect(dateien[PUNKTE_PATH]).toBe(LISTE); // noch nicht geschrieben
  abgehakt();

  engine.lookup.mockImplementationOnce(async (path) => {
    await lesen.zu;
    return { text: dateien[path], unknown: false };
  });
  schreiben.auf();
  await weiter();
  expect(dateien[PUNKTE_PATH]).toBe(LISTE.replace('- [ ] Liste A', '- [x] Liste A')); // geschrieben, aber noch nicht neu gelesen
  abgehakt();
  lesen.auf();
  await weiter();
  abgehakt();

  act(() => fremd(PUNKTE_PATH, LISTE)); // ein anderes Gerät nimmt den Haken weg
  await weiter();
  expect(kaestchen(host, 'Liste A einspielen').checked).toBe(false);
});

const ZWOELF = Array.from({ length: 12 }, (_, i) => `Punkt ${i + 1}`);
const VIELE = `Stand. %%stand:2027-01-04T07:15%%\n\n## Musterplanung\n${ZWOELF.map((text, i) => `- [ ] ${text} (22.12.) %%punkt:0000000${(i + 1).toString(16)} quelle:[[2026-12-22]]%%\n`).join('')}`;

test('ten quick ticks, one of them taken back: every one shows at once, none jumps back, and the file ends just like that', async () => {
  const { dateien, as } = falscheEngine({ [PUNKTE_PATH]: VIELE }, { langsam: true });
  const host = await mount(as);
  klappe(host, 'Musterplanung');
  const gewollt = new Set<string>();
  /** Jedes Kästchen zeigt, was zuletzt getippt wurde. */
  const sieh = () => expect(ZWOELF.filter((text) => kaestchen(host, text).checked)).toEqual(ZWOELF.filter((text) => gewollt.has(text)));
  for (const text of [...ZWOELF.slice(0, 6), 'Punkt 3', ...ZWOELF.slice(6, 10)]) {
    if (!gewollt.delete(text)) gewollt.add(text);
    tippe(host, text);
    sieh();
    await weiter(); // die Engine schafft dazwischen nur einen Schritt, die Tipps stauen sich
    sieh();
  }
  for (let i = 0; i < 80; i++) {
    await weiter();
    sieh();
  }
  expect(gewollt.size).toBe(9);
  expect(dateien[PUNKTE_PATH]).toBe(VIELE.replace(/- \[ \] (Punkt \d+)/g, (all, text: string) => (gewollt.has(text) ? `- [x] ${text}` : all)));
});

test('a tick taken back before anything is read again leaves nothing behind: what comes later from elsewhere shows', async () => {
  const { dateien, fremd, as } = falscheEngine({ [PUNKTE_PATH]: LISTE }, { langsam: true });
  const host = await mount(as);
  await weiter();
  klappe(host, 'Musterplanung');
  tippe(host, 'Liste A einspielen');
  tippe(host, 'Liste A einspielen');
  for (let i = 0; i < 20; i++) {
    await weiter();
    expect(kaestchen(host, 'Liste A einspielen').checked).toBe(false);
  }
  expect(dateien[PUNKTE_PATH]).toBe(LISTE); // am Ende steht dieselbe Datei da wie am Anfang
  act(() => fremd(PUNKTE_PATH, setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!));
  for (let i = 0; i < 3; i++) await weiter();
  expect(kaestchen(host, 'Liste A einspielen').checked).toBe(true);
});

test('the routine writes the list anew while a tick is on its way: the tick stays at its point', async () => {
  const { engine, dateien, fremd, as } = falscheEngine();
  const host = await mount(as);
  klappe(host, 'Musterplanung');
  const frisch = tor();
  engine.lookupFresh.mockImplementationOnce(async (path) => {
    await frisch.zu;
    return { text: dateien[path], unknown: false };
  });
  tippe(host, 'Liste A einspielen');
  act(() => fremd(PUNKTE_PATH, NEU_GESCHRIEBEN)); // andere Reihenfolge, ein neuer Punkt
  await weiter();
  const abgehakt = () => texte(host).filter((text) => kaestchen(host, text!).checked);
  expect(texte(host)).toEqual(['Angebot für Max Beispiel schreiben', 'Plan B ablegen', 'Liste A einspielen', 'Muster für Januar zusagen']);
  expect(abgehakt()).toEqual(['Liste A einspielen']);
  frisch.auf();
  await weiter();
  expect(dateien[PUNKTE_PATH]).toBe(setzePunkt(NEU_GESCHRIEBEN, '5e6f7a8b', { erledigt: true }));
  expect(abgehakt()).toEqual(['Liste A einspielen']);
});

test('a text read before the tick was written does not take it away, even when both are drawn in one go', async () => {
  const { engine, dateien, fremd, as } = falscheEngine();
  const host = await mount(as);
  klappe(host, 'Musterplanung');
  const schreiben = tor();
  const lesen = tor();
  engine.write.mockImplementationOnce(async (path, text) => {
    await schreiben.zu;
    dateien[path] = text;
  });
  tippe(host, 'Liste A einspielen');
  await weiter();
  await act(async () => {
    fremd(PUNKTE_PATH, LISTE.replace('- [ ] Plan B', '- [x] Plan B')); // das liest die Liste noch ohne den eigenen Haken
    await takt();
    engine.lookup.mockImplementationOnce(async (path) => {
      await lesen.zu;
      return { text: dateien[path], unknown: false };
    });
    schreiben.auf(); // jetzt steht er in der Datei, der Text von danach ist aber noch unterwegs
    await takt();
  });
  expect(kaestchen(host, 'Plan B ablegen').checked).toBe(true);
  expect(kaestchen(host, 'Liste A einspielen').checked).toBe(true);
  lesen.auf();
  await weiter();
  expect(kaestchen(host, 'Liste A einspielen').checked).toBe(true);
  act(() => fremd(PUNKTE_PATH, LISTE));
  await weiter();
  expect(kaestchen(host, 'Liste A einspielen').checked).toBe(false);
});

test('a point that is already ticked in the file is not written again, its tick still goes into the briefing, and what happens to it later shows', async () => {
  const { engine, dateien, fremd, as } = falscheEngine({ [PUNKTE_PATH]: LISTE, [NOTIZ_PFAD]: NOTIZ });
  const host = await mount(as);
  klappe(host, 'Musterplanung');
  dateien[PUNKTE_PATH] = setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!; // die Ansicht weiß noch nichts davon
  tippe(host, 'Liste A einspielen');
  await weiter();
  expect(engine.write.mock.calls.map(([path]) => path)).toEqual([NOTIZ_PFAD]);
  expect(dateien[NOTIZ_PFAD]).toBe(NOTIZ.replace('- [ ] Liste A', '- [x] Liste A'));
  expect(kaestchen(host, 'Liste A einspielen').checked).toBe(true);
  act(() => fremd(PUNKTE_PATH, dateien[PUNKTE_PATH]));
  await weiter();
  expect(kaestchen(host, 'Liste A einspielen').checked).toBe(true);
  act(() => fremd(PUNKTE_PATH, LISTE));
  await weiter();
  expect(kaestchen(host, 'Liste A einspielen').checked).toBe(false);
});

test('when it can not be written, the box shows the file again and the failure stands there for 8 seconds', async () => {
  const { engine, dateien, as } = falscheEngine();
  const host = await mount(as);
  klappe(host, 'Musterplanung');
  const schreiben = tor();
  engine.write.mockRejectedValueOnce(new Error('voll')).mockImplementationOnce(async (path, text) => {
    await schreiben.zu;
    dateien[path] = text;
  });
  tippe(host, 'Liste A einspielen');
  tippe(host, 'Plan B ablegen');
  expect(kaestchen(host, 'Liste A einspielen').checked).toBe(true);
  expect(meldung(host)).toBe('');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(kaestchen(host, 'Liste A einspielen').checked).toBe(false);
    expect(meldung(host)).toBe(FAILED);
    expect(dateien[PUNKTE_PATH]).toBe(LISTE);
    // Der zweite Haken ist ein eigener Vorgang: Er bleibt stehen, solange er unterwegs ist, und kommt in die Datei.
    expect(kaestchen(host, 'Plan B ablegen').checked).toBe(true);
    schreiben.auf();
    await act(async () => void (await vi.advanceTimersByTimeAsync(7_900)));
    expect(kaestchen(host, 'Plan B ablegen').checked).toBe(true);
    expect(dateien[PUNKTE_PATH]).toBe(setzePunkt(LISTE, '3a4b5c6d', { erledigt: true }));
    expect(meldung(host)).toBe(FAILED);
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    expect(meldung(host)).toBe('');
  } finally {
    vi.useRealTimers();
  }
});

test('the failure is gone with the next tap, like in the card, and comes again when that one fails too', async () => {
  const { engine, dateien, as } = falscheEngine();
  const host = await mount(as);
  klappe(host, 'Musterplanung');
  engine.write.mockRejectedValueOnce(new Error('voll'));
  tippe(host, 'Liste A einspielen');
  await weiter();
  expect(meldung(host)).toBe(FAILED);
  tippe(host, 'Liste A einspielen');
  expect(meldung(host)).toBe(''); // gleich mit dem Tipp, nicht erst, wenn er geschrieben ist
  await weiter();
  expect(meldung(host)).toBe('');
  expect(dateien[PUNKTE_PATH]).toBe(setzePunkt(LISTE, '5e6f7a8b', { erledigt: true }));
  engine.write.mockRejectedValueOnce(new Error('voll'));
  act(() => knopf(host, 'Bleibt offen')!.click());
  await weiter();
  expect(meldung(host)).toBe(FAILED);
});

test('in a list with a BOM and Windows line endings a tick changes its box and no other byte', async () => {
  const windows = `\uFEFF${LISTE.replace(/\n/g, '\r\n')}`;
  const { dateien, as } = falscheEngine({ [PUNKTE_PATH]: windows });
  const host = await mount(as);
  expect(stand(host)).toBe('Stand 04.01., 07:15 · 3 offen');
  klappe(host, 'Musterplanung');
  expect(kleines(host, 'Liste A einspielen')).toEqual(['Antwort (23.12.): mache ich im Jänner']);
  tippe(host, 'Liste A einspielen');
  await weiter();
  expect(kaestchen(host, 'Liste A einspielen').checked).toBe(true);
  expect(dateien[PUNKTE_PATH]).toBe(windows.replace('- [ ] Liste A', '- [x] Liste A'));
  tippe(host, 'Liste A einspielen');
  act(() => knopf(host, 'Bleibt offen')!.click());
  await weiter();
  expect(dateien[PUNKTE_PATH]).toBe(windows.replace('frist:2026-12-14%%', 'frist:2026-12-14 bleibt%%'));
});

// ---------- Derselbe Haken im Briefing ----------

test('a tick goes into the briefing from the header of the list too, and taken away it is gone from both', async () => {
  const { dateien, as } = falscheEngine({ [PUNKTE_PATH]: LISTE, [NOTIZ_PFAD]: NOTIZ });
  const host = await mount(as);
  klappe(host, 'Musterplanung');
  tippe(host, 'Liste A einspielen');
  await weiter();
  expect(dateien).toEqual({ [PUNKTE_PATH]: LISTE.replace('- [ ] Liste A', '- [x] Liste A'), [NOTIZ_PFAD]: NOTIZ.replace('- [ ] Liste A', '- [x] Liste A') });
  tippe(host, 'Liste A einspielen');
  await weiter();
  expect(dateien).toEqual({ [PUNKTE_PATH]: LISTE, [NOTIZ_PFAD]: NOTIZ });
});

test('the briefing is left alone by Bleibt offen, by a tick that failed, and without a day in the header', async () => {
  const { engine, dateien, as } = falscheEngine({ [PUNKTE_PATH]: LISTE, [NOTIZ_PFAD]: NOTIZ });
  const host = await mount(as);
  act(() => knopf(host, 'Bleibt offen')!.click());
  await weiter();
  engine.write.mockRejectedValueOnce(new Error('voll'));
  tippe(host, 'Muster am Mo 14.12. zusagen');
  await weiter();
  const ohneTag = falscheEngine({ [PUNKTE_PATH]: LISTE.replace(' briefing:2027-01-04', ''), [NOTIZ_PFAD]: NOTIZ });
  const zweite = await mount(ohneTag.as);
  tippe(zweite, 'Muster am Mo 14.12. zusagen');
  await weiter();
  // Nach einer Notiz wird nicht einmal gefragt.
  for (const { peek, lookupFresh, write } of [engine, ohneTag.engine]) {
    expect(new Set([peek, lookupFresh, write].flatMap((ruf) => ruf.mock.calls.map(([path]) => path)))).toEqual(new Set([PUNKTE_PATH]));
  }
  expect(dateien[NOTIZ_PFAD]).toBe(NOTIZ);
  expect(ohneTag.dateien[PUNKTE_PATH]).toContain('- [x] Muster');
});

test('a tick made elsewhere in the app shows in the open list', async () => {
  const { as } = falscheEngine();
  const host = await mount(as);
  await act(async () => void (await setzeInListe(as, '1a2b3c4d', { erledigt: true })));
  await weiter();
  expect(kaestchen(host, 'Muster am Mo 14.12. zusagen').checked).toBe(true);
});

test('a tick goes into the briefing named by the list it was written to, not by the one still on the screen', async () => {
  // Am Morgen steht noch die Liste von gestern Abend da. Der erste Haken holt die neue, und die nennt schon das Briefing von heute.
  const GESTERN_PFAD = '05 Daily Notes/2027-01-03.md';
  const vonGestern = LISTE.replace('2027-01-04T07:15 briefing:2027-01-04', '2027-01-03T19:00 briefing:2027-01-03');
  const { engine, dateien, as } = falscheEngine({ [PUNKTE_PATH]: vonGestern, [GESTERN_PFAD]: NOTIZ, [NOTIZ_PFAD]: NOTIZ });
  const host = await mount(as);
  engine.lookupFresh.mockImplementationOnce(async (path) => {
    dateien[path] = LISTE;
    return { text: LISTE, unknown: false };
  });
  klappe(host, 'Musterplanung');
  tippe(host, 'Liste A einspielen');
  for (let i = 0; i < 5; i++) await weiter();
  const mitHaken = (text: string) => text.replace('- [ ] Liste A', '- [x] Liste A');
  expect(dateien).toEqual({ [PUNKTE_PATH]: mitHaken(LISTE), [GESTERN_PFAD]: NOTIZ, [NOTIZ_PFAD]: mitHaken(NOTIZ) });
});

// ---------- Die Routine schreibt, während die Liste offen ist ----------

/** Ein Tipp mit dem Finger. Der Browser meldet ihn mit `detail` 1, `click()` meldet 0 wie die Tastatur. */
const finger = (host: HTMLElement, text: string) => act(() => void kaestchen(host, text).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })));

test('right after the routine has rewritten the list a tap ticks nothing, a moment later it does', async () => {
  const { dateien, fremd, as } = falscheEngine();
  const host = await mount(as);
  klappe(host, 'Musterplanung');
  act(() => fremd(PUNKTE_PATH, NEU_GESCHRIEBEN));
  await weiter();
  expect(stand(host)).toContain('19:00');
  finger(host, 'Plan B ablegen');
  await weiter();
  expect(kaestchen(host, 'Plan B ablegen').checked).toBe(false);
  expect(dateien[PUNKTE_PATH]).toBe(NEU_GESCHRIEBEN);

  await new Promise((resolve) => setTimeout(resolve, 800)); // zwei Bilder und 400 ms, der Rest ist Luft
  finger(host, 'Plan B ablegen');
  await weiter();
  expect(dateien[PUNKTE_PATH]).toBe(setzePunkt(NEU_GESCHRIEBEN, '3a4b5c6d', { erledigt: true }));
});

test('the first list, one’s own ticks and a tick from another device hold up no tap', async () => {
  const { dateien, fremd, as } = falscheEngine();
  const host = await mount(as); // eben erst erschienen
  klappe(host, 'Musterplanung');
  finger(host, 'Liste A einspielen');
  await weiter();
  expect(dateien[PUNKTE_PATH]).toBe(setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })); // geschrieben und neu gelesen
  finger(host, 'Plan B ablegen');
  await weiter();
  const beide = setzePunkt(setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!, '3a4b5c6d', { erledigt: true })!;
  expect(dateien[PUNKTE_PATH]).toBe(beide);
  act(() => fremd(PUNKTE_PATH, setzePunkt(beide, '1a2b3c4d', { erledigt: true })!));
  await weiter();
  finger(host, 'Plan B ablegen');
  await weiter();
  expect(kaestchen(host, 'Plan B ablegen').checked).toBe(false);
});

// ---------- Bleibt offen und Zuletzt abgehakt ----------

test('Bleibt offen is pressed at once, says where the point goes, is written as a word, and a second tap takes it back', async () => {
  const { dateien, as } = falscheEngine();
  const host = await mount(as);
  const bleibt = () => knopf(host, 'Bleibt offen')!;
  const satzDazu = 'Steht ab dem nächsten Lauf wieder unter Mails.';
  expect(bleibt().getAttribute('aria-pressed')).toBe('false');
  expect(host.textContent).not.toContain(satzDazu);
  act(() => bleibt().click());
  expect(bleibt().getAttribute('aria-pressed')).toBe('true');
  expect(kleines(host, 'Muster am Mo 14.12. zusagen').at(-1)).toBe(satzDazu);
  expect(stand(host)).toBe('Stand 04.01., 07:15 · 3 offen'); // ohne Haken bleibt er offen
  await weiter();
  expect(dateien[PUNKTE_PATH]).toBe(LISTE.replace('frist:2026-12-14%%', 'frist:2026-12-14 bleibt%%'));
  expect(bleibt().getAttribute('aria-pressed')).toBe('true');
  act(() => bleibt().click());
  expect(bleibt().getAttribute('aria-pressed')).toBe('false');
  expect(host.textContent).not.toContain(satzDazu);
  await weiter();
  expect(dateien[PUNKTE_PATH]).toBe(LISTE);
});

test('only points that are probably done have Bleibt offen', async () => {
  const host = await mount(falscheEngine({ [PUNKTE_PATH]: BUNT }).as);
  for (const name of ['Musterplanung', 'Beispielhaus', 'Zuletzt abgehakt']) klappe(host, name);
  expect(texte(host).filter((text) => knopf(zeile(host, text!), 'Bleibt offen'))).toEqual(['Muster zusagen', 'Ordner anlegen']);
});

test('a tick and Bleibt offen at the same point go into the file together', async () => {
  const { dateien, as } = falscheEngine({ [PUNKTE_PATH]: LISTE }, { langsam: true });
  const host = await mount(as);
  await weiter();
  act(() => knopf(host, 'Bleibt offen')!.click());
  tippe(host, 'Muster am Mo 14.12. zusagen');
  for (let i = 0; i < 20; i++) {
    expect(knopf(host, 'Bleibt offen')!.getAttribute('aria-pressed')).toBe('true');
    expect(kaestchen(host, 'Muster am Mo 14.12. zusagen').checked).toBe(true);
    // Ein Haken geht beim nächsten Lauf vor: Dann steht der Punkt nicht wieder unter seinem Thema.
    expect(host.textContent).not.toContain('Steht ab dem nächsten Lauf');
    await weiter();
  }
  expect(dateien[PUNKTE_PATH]).toBe(setzePunkt(LISTE, '1a2b3c4d', { erledigt: true, bleibt: true }));
});

test('a tick taken away below Zuletzt abgehakt says that the point opens again, the numbers stay', async () => {
  const { dateien, as } = falscheEngine();
  const host = await mount(as);
  klappe(host, 'Zuletzt abgehakt');
  const satzDazu = 'Geht beim nächsten Lauf wieder auf.';
  expect(kaestchen(host, 'Dach messen').checked).toBe(true);
  expect(kleines(host, 'Dach messen')).toEqual(['Beispielhaus', 'Grund: Laut Tagesabschluss vom 30.12. erledigt.']);
  tippe(host, 'Dach messen');
  expect(kleines(host, 'Dach messen').at(-1)).toBe(satzDazu);
  await weiter();
  expect(kleines(host, 'Dach messen').at(-1)).toBe(satzDazu);
  expect(koepfe(host).at(-1)).toBe('▾ Zuletzt abgehakt 1');
  expect(stand(host)).toBe('Stand 04.01., 07:15 · 3 offen');
  expect(dateien[PUNKTE_PATH]).toBe(LISTE.replace('- [x] Dach', '- [ ] Dach'));
});

// ---------- Zurückkommen ----------

test('coming back the list stands as it was left, with filter, open sections and place, and another engine starts anew', async () => {
  const { as } = falscheEngine({ [PUNKTE_PATH]: BUNT });
  const erste = await mount(as);
  klappe(erste, 'Vermutlich erledigt');
  klappe(erste, 'Beispielhaus');
  liste(erste).scrollTop = 340;
  liste(erste).dispatchEvent(new Event('scroll'));
  unmount(erste);
  const zweite = await mount(as);
  expect(koepfe(zweite)).toEqual(['▸ Vermutlich erledigt 2', '▸ Musterplanung 3', '▾ Beispielhaus 1', '▸ Zuletzt abgehakt 2']);
  expect(liste(zweite).scrollTop).toBe(340);

  waehle(zweite, 'Mit Frist');
  klappe(zweite, 'Musterplanung');
  unmount(zweite);
  const dritte = await mount(as);
  expect(gedrueckt(dritte)).toEqual(['Alle: false', 'Mit Frist: true', 'Älter als 30 Tage: false']);
  expect(koepfe(dritte)).toEqual(['▾ Vermutlich erledigt 1', '▸ Musterplanung 2']);
  waehle(dritte, 'Alle');
  expect(koepfe(dritte)).toEqual(['▸ Vermutlich erledigt 2', '▸ Musterplanung 3', '▾ Beispielhaus 1', '▸ Zuletzt abgehakt 2']);

  const andere = await mount(falscheEngine({ [PUNKTE_PATH]: BUNT }).as);
  expect(koepfe(andere)).toEqual(['▾ Vermutlich erledigt 2', '▸ Musterplanung 3', '▸ Beispielhaus 1', '▸ Zuletzt abgehakt 2']);
  expect(liste(andere).scrollTop).toBe(0);
});

test('a tick made just before leaving is written all the same, in the list and in the briefing', async () => {
  const { dateien, as } = falscheEngine({ [PUNKTE_PATH]: LISTE, [NOTIZ_PFAD]: NOTIZ }, { langsam: true });
  const host = await mount(as);
  await weiter();
  klappe(host, 'Musterplanung');
  tippe(host, 'Liste A einspielen');
  unmount(host);
  for (let i = 0; i < 20; i++) await weiter();
  expect(dateien).toEqual({ [PUNKTE_PATH]: LISTE.replace('- [ ] Liste A', '- [x] Liste A'), [NOTIZ_PFAD]: NOTIZ.replace('- [ ] Liste A', '- [x] Liste A') });
});

// ---------- Ein Thema ansteuern ----------

test('a target opens its topic besides the others and brings its heading to the top, once for every number', async () => {
  const { as } = falscheEngine({ [PUNKTE_PATH]: BUNT });
  const host = await mount(as, { ziel: { thema: 'Beispielhaus', nr: 1 } });
  expect(koepfe(host)).toEqual(['▾ Vermutlich erledigt 2', '▸ Musterplanung 3', '▾ Beispielhaus 1', '▸ Zuletzt abgehakt 2']);
  expect(scrollIntoView.mock.calls).toEqual([[kopf(host, 'Beispielhaus').textContent, { block: 'start' }]]);

  klappe(host, 'Beispielhaus');
  tippe(host, 'Muster zusagen');
  await weiter();
  zeichne(host, as, { ziel: { thema: 'Beispielhaus', nr: 1 } });
  expect(scrollIntoView).toHaveBeenCalledTimes(1); // dasselbe Ziel springt nicht noch einmal, und was zu ist, bleibt zu
  expect(koepfe(host)[2]).toBe('▸ Beispielhaus 1');

  zeichne(host, as, { ziel: { thema: 'Beispielhaus', nr: 2 } });
  expect(koepfe(host)[2]).toBe('▾ Beispielhaus 1');
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
  zeichne(host, as, { ziel: { thema: 'Beispielhaus', nr: 3 } }); // es ist schon offen
  expect(scrollIntoView).toHaveBeenCalledTimes(3);
  zeichne(host, as, { ziel: { thema: 'Musterplanung', nr: 4 } });
  expect(scrollIntoView.mock.lastCall![0]).toBe(kopf(host, 'Musterplanung').textContent);
  expect(koepfe(host).map((text) => text[0])).toEqual(['▾', '▾', '▾', '▸']);
});

test('a target waits for the list, and the topic is open when its heading comes into view', async () => {
  const { engine, dateien, as } = falscheEngine({ [PUNKTE_PATH]: BUNT });
  const lesen = tor();
  engine.lookup.mockImplementationOnce(async (path) => {
    await lesen.zu;
    return { text: dateien[path], unknown: false };
  });
  const host = await mount(as, { ziel: { thema: 'Beispielhaus', nr: 1 } });
  expect(scrollIntoView).not.toHaveBeenCalled();
  let offen: string | null = null;
  scrollIntoView.mockImplementation(() => (offen = texte(host).join()));
  lesen.auf();
  await weiter();
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(offen).toContain('Dach messen');
});

test('a target leaves the filter, which could hide its topic or some of its points', async () => {
  const { as } = falscheEngine({ [PUNKTE_PATH]: BUNT });
  const host = await mount(as);
  waehle(host, 'Mit Frist');
  zeichne(host, as, { ziel: { thema: 'Beispielhaus', nr: 1 } });
  expect(gedrueckt(host)[0]).toBe('Alle: true');
  expect(koepfe(host)[2]).toBe('▾ Beispielhaus 1');
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
});

test('nothing happens for a topic that is not there', async () => {
  const { as } = falscheEngine({ [PUNKTE_PATH]: BUNT });
  const host = await mount(as);
  waehle(host, 'Mit Frist');
  zeichne(host, as, { ziel: { thema: 'Gibt es nicht', nr: 1 } });
  await weiter();
  expect(scrollIntoView).not.toHaveBeenCalled();
  expect(gedrueckt(host)[1]).toBe('Mit Frist: true');
});

// Die Liste beginnt mit dem zuletzt gelesenen Text. Hat die Routine sie inzwischen neu geschrieben, kommt der neue einen Augenblick später.

test('a topic that only a new text brings opens then and comes into view, and until then the filter stays', async () => {
  const { fremd, as } = falscheEngine({ [PUNKTE_PATH]: BUNT.replace(/## Beispielhaus\n(.+\n)+\n/, '') });
  const gestern = await mount(as);
  waehle(gestern, 'Mit Frist');
  unmount(gestern);
  const host = await mount(as, { ziel: { thema: 'Beispielhaus', nr: 1 } });
  expect(gedrueckt(host)[1]).toBe('Mit Frist: true');
  expect(scrollIntoView).not.toHaveBeenCalled();

  act(() => fremd(PUNKTE_PATH, BUNT));
  await weiter();
  expect(gedrueckt(host)[0]).toBe('Alle: true');
  expect(koepfe(host)[2]).toBe('▾ Beispielhaus 1');
  expect(scrollIntoView.mock.calls).toEqual([[kopf(host, 'Beispielhaus').textContent, { block: 'start' }]]);
});

// `focusin` allein bekommt sie beim ersten Schritt mit der Tab-Taste: Gedrückt wird die Taste noch bei dem, was vor der Liste steht.
test.each(['pointerdown', 'wheel', 'keydown', 'focusin', 'click'])('every new text brings the target to the top again until the list gets a %s, and a new number starts over', async (beruehrung) => {
  const { fremd, as } = falscheEngine({ [PUNKTE_PATH]: BUNT });
  const host = await mount(as, { ziel: { thema: 'Beispielhaus', nr: 1 } });
  const neuerText = async (uhr: string) => {
    act(() => fremd(PUNKTE_PATH, BUNT.replace('T07:15', `T${uhr}`)));
    await weiter();
    expect(stand(host)).toContain(uhr);
  };
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  await neuerText('12:00');
  expect(scrollIntoView).toHaveBeenCalledTimes(2);

  act(() => void zeile(host, 'Dach messen').dispatchEvent(new Event(beruehrung, { bubbles: true })));
  await neuerText('19:00');
  expect(scrollIntoView).toHaveBeenCalledTimes(2);

  zeichne(host, as, { ziel: { thema: 'Beispielhaus', nr: 2 } });
  expect(scrollIntoView).toHaveBeenCalledTimes(3);
  await neuerText('20:00');
  expect(scrollIntoView).toHaveBeenCalledTimes(4);
});

test('a tick does not bring the list back to its target: not at once, not with the text read after it, and not when it is taken back', async () => {
  const { engine, dateien, as } = falscheEngine({ [PUNKTE_PATH]: BUNT });
  const host = await mount(as, { ziel: { thema: 'Beispielhaus', nr: 1 } });
  tippe(host, 'Muster zusagen');
  await weiter();
  expect(dateien[PUNKTE_PATH]).toBe(setzePunkt(BUNT, '1a2b3c4d', { erledigt: true }));
  expect(engine.lookup).toHaveBeenCalledTimes(2); // neu gelesen
  expect(scrollIntoView).toHaveBeenCalledTimes(1);

  // Ein neues Ziel, solange ein Haken unterwegs ist: Er lässt sich nicht schreiben und fällt weg, ein neuer Text ist das nicht.
  const schreiben = tor();
  engine.write.mockImplementationOnce(async () => {
    await schreiben.zu;
    throw new Error('voll');
  });
  tippe(host, 'Dach messen');
  zeichne(host, as, { ziel: { thema: 'Beispielhaus', nr: 2 } });
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
  schreiben.auf();
  await weiter();
  expect(kaestchen(host, 'Dach messen').checked).toBe(false);
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
});

// ---------- Nur lesen ----------

test('a window that only reads shows the list with locked boxes and without Bleibt offen', async () => {
  const host = await mount(falscheEngine({ [PUNKTE_PATH]: BUNT }, { readOnly: true }).as);
  klappe(host, 'Musterplanung');
  const alle = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(alle).toHaveLength(6);
  expect(alle.every((box) => box.disabled)).toBe(true);
  expect(knopf(host, 'Bleibt offen')).toBeUndefined();
});
