// @vitest-environment happy-dom
import { h, render } from 'preact';
import { useLayoutEffect } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { KEIN_UMBAU } from '../../src/ink/lasso';
import type { InkSurface } from '../../src/ink/surface';
import type { Bestaetigung, Page, Stroke } from '../../src/ink/types';
import type { Mitleser, SeitenQuelle } from '../../src/lesen/mitleser';
import type { GeleseneZeile } from '../../src/lesen/speicher';
import type { LeseFeld } from '../../src/lesen/zeilen';
import { meetingLayout, sperrenLayout, tagLayout, type Layout, type Rect } from '../../src/pages/layouts';
import { geaenderteWoerter, kartenOrt, KARTE_FEHLER, lassoSchritte, laufendeAktionen, markeBei, MARKEN, seitenKontext, useMitlesen, wellenPfad, WortKarte } from '../../src/ui/Lesemarken';

// Die reinen Rechnungen hinter den Markierungen: wo mitgelesen wird und mit welchen Angaben, welche Marke ein Tipp trifft, wo die
// Karte steht und wie die Wellenlinie läuft. Alle Wörter sind erfunden.

test('MARKEN hat die festen Werte', () => {
  expect(MARKEN).toEqual({ unsicher: '#b45309', fehler: '#d32f2f', tippHoehe: 44 });
});

test('mitgelesen wird auf Tag, Woche, Monat und Besprechung, mit Art, Datum, Thema und Seitennummer', () => {
  expect(seitenKontext('tag', '2026-10-29', {})).toEqual({ seite: 'tag', datum: '2026-10-29' });
  expect(seitenKontext('woche', '2026-W44', {})).toEqual({ seite: 'woche', datum: 'KW 44 2026' });
  expect(seitenKontext('monat', '2026-10', {})).toEqual({ seite: 'monat', datum: 'Oktober 2026' });
  const meta = { thema: 'Abstimmung Beispiel', datum: '2026-10-29', zeit: '09:00', ort: '', projekt: '', seitennr: '2' };
  expect(seitenKontext('besprechung', '2026-10-29 0900 Abstimmung Beispiel', meta)).toEqual({
    seite: 'besprechung',
    datum: '2026-10-29',
    thema: 'Abstimmung Beispiel',
    seitennr: '2',
  });
  expect(seitenKontext('besprechung', 'x', {})).toEqual({ seite: 'besprechung', datum: '' });
});

test('nicht mitgelesen wird in der Tabelle der Arbeitsvorbereitung und auf den Sperrenseiten', () => {
  expect(seitenKontext('besprechung', 'x', { datum: '2026-10-29', art: 'tabelle' })).toBeNull();
  expect(seitenKontext('sperren', 'IB-2027-03', {})).toBeNull();
});

test('ein Tipp trifft den Rahmen des Worts, mindestens so hoch wie die Tippfläche, mittig um das Wort', () => {
  const m = { box: [100, 200, 60, 10] as Rect };
  expect(markeBei([m], { x: 130, y: 205 }, 44)).toBe(m);
  expect(markeBei([m], { x: 100, y: 183 }, 44)).toBe(m); // 22 über der Mitte
  expect(markeBei([m], { x: 160, y: 227 }, 44)).toBe(m); // 22 unter der Mitte
  expect(markeBei([m], { x: 130, y: 182 }, 44)).toBeNull();
  expect(markeBei([m], { x: 130, y: 228 }, 44)).toBeNull();
  expect(markeBei([m], { x: 99, y: 205 }, 44)).toBeNull(); // daneben: Die Breite bleibt die des Worts
  expect(markeBei([m], { x: 161, y: 205 }, 44)).toBeNull();
  // Gezoomt ist die Tippfläche in Einheiten kleiner als das Wort: Dann gilt sein Rahmen.
  expect(markeBei([m], { x: 130, y: 201 }, 4)).toBe(m);
  expect(markeBei([m], { x: 130, y: 199 }, 4)).toBeNull();
  expect(markeBei([], { x: 130, y: 205 }, 44)).toBeNull();
});

test('treffen zwei Marken, gilt die, deren Mitte näher liegt', () => {
  const oben = { box: [100, 200, 60, 10] as Rect };
  const unten = { box: [100, 230, 60, 10] as Rect };
  expect(markeBei([oben, unten], { x: 130, y: 214 }, 44)).toBe(oben);
  expect(markeBei([oben, unten], { x: 130, y: 222 }, 44)).toBe(unten);
});

test('die Karte steht unter dem Wort, ab seinem linken Rand', () => {
  const view = { s: 2, x: 10, y: 20 };
  // Das Wort liegt auf dem Bildschirm bei x 210 bis 330 und y 420 bis 440, seine Marke reicht bis 450.
  const ort = kartenOrt([100, 200, 60, 10], view, { w: 200, h: 100 }, { w: 800, h: 1000 });
  expect(ort).toEqual({ x: 210, y: 458 });
});

test('ist unter dem Wort kein Platz, steht die Karte darüber', () => {
  const view = { s: 2, x: 10, y: 20 };
  expect(kartenOrt([100, 200, 60, 10], view, { w: 200, h: 100 }, { w: 800, h: 500 })).toEqual({ x: 210, y: 312 });
});

test('die Karte bleibt ganz in der Bühne', () => {
  const view = { s: 1, x: 0, y: 0 };
  // Rechts am Rand: Sie rückt nach links.
  expect(kartenOrt([700, 100, 90, 10], view, { w: 200, h: 100 }, { w: 800, h: 1000 }).x).toBe(592);
  // Links über den Rand hinaus: Sie beginnt am Rand.
  expect(kartenOrt([-50, 100, 90, 10], view, { w: 200, h: 100 }, { w: 800, h: 1000 }).x).toBe(8);
  // Weder unten noch oben Platz: so tief wie möglich, aber ganz zu sehen.
  expect(kartenOrt([10, 100, 90, 10], view, { w: 200, h: 150 }, { w: 800, h: 240 }).y).toBe(82);
});

test('die Wellenlinie beginnt und endet an den Rändern des Worts und schwingt abwechselnd hinauf und hinunter', () => {
  const d = wellenPfad(100, 140.33, 300);
  expect(d.startsWith('M100 300Q')).toBe(true);
  const wellen = [...d.matchAll(/Q(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)/g)].map((m) => m.slice(1).map(Number));
  expect(wellen).toHaveLength(10);
  expect(wellen.at(-1)![2]).toBe(140.33);
  expect(wellen.every(([, , , y]) => y === 300)).toBe(true);
  expect(wellen.map(([, spitze]) => Math.sign(spitze - 300))).toEqual([-1, 1, -1, 1, -1, 1, -1, 1, -1, 1]);
  // Auch ein sehr kurzes Wort hat eine ganze Welle.
  expect(wellenPfad(10, 11, 5).match(/Q/g)).toHaveLength(2);
});

/** Ein Strich durch diese Punkte, 1 Einheit breit: Sein Rahmen reicht an jeder Seite eine halbe Einheit über die Punkte. */
const strich = (id: string, punkte: [number, number][]): Stroke => ({
  id,
  tool: 'kugel',
  color: 'schwarz',
  widthMm: 0.2,
  t: 0,
  w: 1,
  pts: punkte.map(([x, y]) => ({ x, y, w: 1 })),
});

/** Ein Feld mit Linien wie Notizen auf der Tagesseite: Linien bei 100, 142, 184, 226 und so weiter, 7 mm Abstand. */
const NOTIZEN: LeseFeld = { id: 'notizen', rect: [0, 100, 600, 420], label: 'Notizen', linien: { start: 100, abstand: 42 } };
/** Ein Kästchen ohne Linien wie ein Tag der Monatsseite. */
const KASTEN: LeseFeld = { id: 'kasten', rect: [700, 0, 144, 112], label: 'Kasten', linien: null };

test('ein neuer Strich ändert ein bestätigtes Wort nur in derselben Zeile und waagrecht am Wort', () => {
  // „Weg“ steht auf der Linie bei 184: W und e reichen von 160 bis zur Linie, das g mit seiner Unterlänge 2 mm darunter bis 196.
  const weg: Bestaetigung = { wort: 'Weg', zeile: 'Weg', striche: ['w1', 'w2'] };
  const seite = [
    strich('w1', [
      [100, 160],
      [110, 184],
      [120, 166],
      [130, 184],
      [140, 160],
      [150, 175],
      [160, 184],
    ]),
    strich('w2', [
      [165, 170],
      [178, 184],
      [175, 196],
    ]),
  ];
  const nach = (neu: Stroke) => geaenderteWoerter([weg], [...seite, neu], neu, [NOTIZEN]).map((b) => b.wort);
  // Ein Großbuchstabe von 5 mm in der Zeile darunter, genau unter dem g: Er reicht bis 196 hinauf, das Wort bleibt bestätigt.
  expect(
    nach(
      strich('unten', [
        [160, 226],
        [175, 196],
        [190, 226],
      ]),
    ),
  ).toEqual([]);
  // Derselbe Großbuchstabe in derselben Zeile gleich nach dem Wort: Er gehört zu ihm.
  expect(
    nach(
      strich('daneben', [
        [182, 184],
        [197, 154],
        [212, 184],
      ]),
    ),
  ).toEqual(['Weg']);
  // Ein i-Punkt über einem Buchstaben, höher als das Wort, aber im selben Streifen.
  expect(
    nach(
      strich('punkt', [
        [118, 150],
        [119, 150.5],
      ]),
    ),
  ).toEqual(['Weg']);
  // Ein Wort in der Zeile darüber, dessen Unterlänge bis 154 herunterreicht: Das Wort bleibt bestätigt.
  expect(
    nach(
      strich('oben', [
        [110, 120],
        [125, 142],
        [122, 154],
      ]),
    ),
  ).toEqual([]);
  // Zwei Zeilen tiefer, weiter rechts als 0,3 mal 7 mm neben dem Wort und außerhalb der Felder: nichts.
  expect(
    nach(
      strich('tief', [
        [120, 262],
        [140, 240],
        [160, 262],
      ]),
    ),
  ).toEqual([]);
  expect(
    nach(
      strich('weit', [
        [192, 184],
        [200, 166],
        [208, 184],
      ]),
    ),
  ).toEqual([]);
  expect(nach(strich('draussen', [[650, 50]]))).toEqual([]);
  // Ohne Bestätigungen gibt es nichts zu ändern.
  expect(geaenderteWoerter([], seite, seite[0], [NOTIZEN])).toEqual([]);
});

test('im Feld ohne Linien gilt die Zeile nach derselben Regel wie beim Lesen', () => {
  const kurz: Bestaetigung = { wort: 'Kurz', zeile: 'Kurz', striche: ['k1'] };
  const seite = [
    strich('k1', [
      [710, 10],
      [720, 28],
      [730, 12],
    ]),
  ];
  const nach = (neu: Stroke) => geaenderteWoerter([kurz], [...seite, neu], neu, [NOTIZEN, KASTEN]).map((b) => b.wort);
  // Darunter, mit 11 Einheiten Abstand: eine eigene Zeile.
  expect(
    nach(
      strich('unten', [
        [712, 40],
        [722, 58],
        [732, 42],
      ]),
    ),
  ).toEqual([]);
  // Auf derselben Höhe gleich daneben: dieselbe Zeile, dasselbe Wort.
  expect(
    nach(
      strich('daneben', [
        [736, 12],
        [744, 28],
        [752, 10],
      ]),
    ),
  ).toEqual(['Kurz']);
});

test('KARTE_FEHLER hat den festen Text', () => {
  expect(KARTE_FEHLER).toBe('Hat nicht geklappt, bitte noch einmal.');
});

// Die Karte mit einem Testbauteil: Es hängt die Seite an einen erfundenen Mitleser, dessen Speicher wirft oder gelingt, und öffnet
// die Karte zu einer erfundenen Marke mit einem Tipp.

let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => render(null, host));
  host.remove();
});

const MARKE = { striche: ['m1'], box: [100, 200, 60, 10] as Rect, text: 'Probefel', art: 'fehler' as const, vorschlag: 'Probefeld', fehlerArt: 'Rechtschreibung' as const };
const ZEILE = { schluessel: 'z', feld: 'notizen', box: [100, 200, 60, 10] as Rect, text: 'Probefel', striche: ['m1'], woerter: [], marken: [MARKE] } as GeleseneZeile;
const SEITE = { strokes: [{ id: 'm1', pts: [] }], bestaetigt: [] } as unknown as Page;
const LAYOUT = tagLayout('2026-10-29');

type Griffe = ReturnType<typeof useMitlesen>['griffe'];
async function oeffne(leser: { insWoerterbuch: () => Promise<void>; ignorieren: () => Promise<void> }): Promise<void> {
  const zeilen = { value: [ZEILE] };
  const ignoriert = { value: new Set<string>() };
  const fake = {
    zeilen: () => zeilen,
    ignoriert: () => ignoriert,
    woerterbuch: { value: [] as string[] },
    anmelden: () => () => undefined,
    strich: () => undefined,
    ...leser,
  } as unknown as Mitleser;
  const pruefen = { mitleser: fake, an: true, pause: null, umschalten: () => undefined, umziehen: () => undefined };
  let griffe!: Griffe;
  function Probe() {
    const l = useMitlesen({ pruefen, path: 'p', layout: LAYOUT, meta: {}, bereit: true });
    griffe = l.griffe;
    return h('div', null, l.karte);
  }
  act(() => render(h(Probe, {}), host));
  const flaeche = { getPage: () => SEITE, setBestaetigt: () => undefined, strichImGang: false } as unknown as InkSurface;
  act(() => {
    griffe.flaeche(flaeche, 'p');
    griffe.gezeigt(SEITE);
  });
  act(() => {
    griffe.tippe({ x: 130, y: 205 });
  });
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
}
const knopf = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
const druecke = async (text: string) =>
  act(async () => {
    knopf(text).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

test('scheitert Ins Wörterbuch, sagt die Karte es und bleibt offen', async () => {
  await oeffne({ insWoerterbuch: vi.fn(async () => Promise.reject(new Error('Speicher'))), ignorieren: vi.fn(async () => undefined) });
  expect(host.querySelector('[role="dialog"] [role="alert"]')!.textContent).toBe('');
  await druecke('Ins Wörterbuch');
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  expect(host.querySelector('[role="dialog"] [role="alert"]')!.textContent).toBe(KARTE_FEHLER);
});

test('scheitert Ignorieren, sagt die Karte es und bleibt offen', async () => {
  await oeffne({ insWoerterbuch: vi.fn(async () => undefined), ignorieren: vi.fn(async () => Promise.reject(new Error('Speicher'))) });
  await druecke('Ignorieren');
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  expect(host.querySelector('[role="dialog"] [role="alert"]')!.textContent).toBe(KARTE_FEHLER);
});

test('gelingt es, geht die Karte zu', async () => {
  const ins = vi.fn(async () => undefined);
  await oeffne({ insWoerterbuch: ins, ignorieren: vi.fn(async () => undefined) });
  await druecke('Ins Wörterbuch');
  expect(ins).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});

test('Escape in der Wortkarte schließt sie und gilt als verbraucht', async () => {
  await oeffne({ insWoerterbuch: vi.fn(async () => undefined), ignorieren: vi.fn(async () => undefined) });
  const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => {
    host.querySelector('[role="dialog"] button')!.dispatchEvent(e);
  });
  expect(e.defaultPrevented).toBe(true);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});

test('laufendeAktionen lässt für dieselbe Marke nur einen Aufruf zugleich laufen', async () => {
  const aktionen = laufendeAktionen();
  let fertig!: () => void;
  const tu = vi.fn(() => new Promise<void>((resolve) => (fertig = resolve)));
  const erster = aktionen.starte('a', tu);
  const zweiter = aktionen.starte('a', tu);
  expect(tu).toHaveBeenCalledTimes(1);
  expect(zweiter).toBeNull();
  // Eine andere Marke läuft daneben.
  const andere = vi.fn(async () => undefined);
  await aktionen.starte('b', andere);
  expect(andere).toHaveBeenCalledTimes(1);
  fertig();
  await erster;
  // Nach Erfolg läuft ein neuer Aufruf wieder.
  const danach = vi.fn(async () => undefined);
  await aktionen.starte('a', danach);
  expect(danach).toHaveBeenCalledTimes(1);
  // Nach einem Fehler auch.
  await aktionen.starte('a', async () => Promise.reject(new Error('Speicher')))?.catch(() => undefined);
  const nochmal = vi.fn(async () => undefined);
  expect(aktionen.starte('a', nochmal)).not.toBeNull();
  expect(nochmal).toHaveBeenCalledTimes(1);
});

test('die Wortkarte sperrt ihre Knöpfe, solange etwas läuft', () => {
  const aus = () => undefined;
  const zeige = (art: 'unsicher' | 'fehler', beschaeftigt: boolean) => {
    const marke = art === 'unsicher' ? { ...MARKE, art } : MARKE;
    act(() =>
      render(
        h(WortKarte, { marke, ort: null, karte: { current: null }, fehler: '', beschaeftigt, onPasst: aus, onWoerterbuch: aus, onIgnorieren: aus, onSchliessen: aus }),
        host,
      ),
    );
    return [...host.querySelectorAll('button')].map((b) => b.disabled);
  };
  for (const art of ['unsicher', 'fehler'] as const) {
    expect(zeige(art, true)).toEqual([true, true]);
    expect(zeige(art, false)).toEqual([false, false]);
  }
});

const markeB = { ...MARKE, striche: ['m2'], box: [300, 200, 60, 10] as Rect, text: 'Zweitwort', vorschlag: 'Zweitwert' };
const zeileB = { ...ZEILE, schluessel: 'z2', box: [300, 200, 60, 10] as Rect, text: 'Zweitwort', striche: ['m2'], marken: [markeB] } as GeleseneZeile;

/** Baut die Probe mit zwei Wörtern auf einer Seite (`m1` und `m2`), `insWoerterbuch` ist die Aktion des Mitlesers dafür. */
function zweiWoerter(insWoerterbuch: () => Promise<void>): Griffe {
  const seite = { strokes: [{ id: 'm1', pts: [] }, { id: 'm2', pts: [] }], bestaetigt: [] } as unknown as Page;
  const fake = {
    zeilen: () => ({ value: [ZEILE, zeileB] }),
    ignoriert: () => ({ value: new Set<string>() }),
    woerterbuch: { value: [] as string[] },
    anmelden: () => () => undefined,
    strich: () => undefined,
    insWoerterbuch: vi.fn(insWoerterbuch),
    ignorieren: vi.fn(async () => undefined),
  } as unknown as Mitleser;
  const pruefen = { mitleser: fake, an: true, pause: null, umschalten: () => undefined, umziehen: () => undefined };
  let griffe!: Griffe;
  function Probe() {
    const l = useMitlesen({ pruefen, path: 'p', layout: LAYOUT, meta: {}, bereit: true });
    griffe = l.griffe;
    return h('div', null, l.karte);
  }
  act(() => render(h(Probe, {}), host));
  const flaeche = { getPage: () => seite, setBestaetigt: () => undefined, strichImGang: false } as unknown as InkSurface;
  act(() => {
    griffe.flaeche(flaeche, 'p');
    griffe.gezeigt(seite);
  });
  return griffe;
}

test('läuft für ein Wort eine Aktion, ist die Karte eines anderen Worts sofort bedienbar', async () => {
  let scheitere!: (e: Error) => void;
  const haengt = new Promise<void>((_, nein) => {
    scheitere = nein;
  });
  const griffe = zweiWoerter(() => haengt);
  act(() => {
    griffe.tippe({ x: 130, y: 205 });
  });
  await druecke('Ins Wörterbuch');
  expect(knopf('Ignorieren').disabled).toBe(true);
  act(() => {
    griffe.tippe({ x: 330, y: 205 });
  });
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  expect(knopf('Ins Wörterbuch').disabled).toBe(false);
  expect(knopf('Ignorieren').disabled).toBe(false);
  await act(async () => {
    scheitere(new Error('Speicher'));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(host.querySelector('[role="dialog"] [role="alert"]')!.textContent).toBe('');
  expect(knopf('Ignorieren').disabled).toBe(false);
});

test('gelingt die Aktion für ein Wort, bleibt die Karte eines anderen Worts offen', async () => {
  let gelinge!: () => void;
  const laeuft = new Promise<void>((ja) => {
    gelinge = ja;
  });
  const griffe = zweiWoerter(() => laeuft);
  act(() => {
    griffe.tippe({ x: 130, y: 205 });
  });
  await druecke('Ins Wörterbuch');
  act(() => {
    griffe.tippe({ x: 330, y: 205 });
  });
  expect(host.querySelector('[role="dialog"]')!.textContent).toContain('Zweitwert');
  await act(async () => {
    gelinge();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(host.querySelector('[role="dialog"]')!.textContent).toContain('Zweitwert');
  expect(knopf('Ignorieren').disabled).toBe(false);
});

test('nach dem Blättern meldet sich die neue Seite nur mit ihrer eigenen Fläche an', () => {
  const an: string[] = [];
  const ab: string[] = [];
  const striche = (q: SeitenQuelle) => q.page().strokes.map((s) => s.id).join(',');
  const fake = {
    zeilen: () => ({ value: [] }),
    ignoriert: () => ({ value: new Set<string>() }),
    woerterbuch: { value: [] as string[] },
    anmelden: (path: string, q: SeitenQuelle) => {
      an.push(`${path}:${striche(q)}`);
      return () => ab.push(`${path}:${striche(q)}`);
    },
    strich: () => undefined,
  } as unknown as Mitleser;
  const pruefen = { mitleser: fake, an: true, pause: null, umschalten: () => undefined, umziehen: () => undefined };
  const flaecheMit = (id: string) =>
    ({ getPage: () => ({ strokes: [{ id, pts: [] }], bestaetigt: [] }), setBestaetigt: () => undefined, strichImGang: false }) as unknown as InkSurface;
  // Wie PageView: Die Fläche entsteht im Layout-Effekt, nachdem mit dem neuen Pfad gezeichnet wurde.
  function Probe({ path, id }: { path: string; id: string }) {
    const l = useMitlesen({ pruefen, path, layout: LAYOUT, meta: {}, bereit: true });
    useLayoutEffect(() => l.griffe.flaeche(flaecheMit(id), path), [path]);
    return null;
  }
  act(() => render(h(Probe, { path: 'tag-1', id: 'a1' }), host));
  act(() => render(h(Probe, { path: 'tag-2', id: 'b1' }), host));
  expect(an).toEqual(['tag-1:a1', 'tag-2:b1']);
  expect(ab).toEqual(['tag-1:a1']);
});

test('umzug schließt eine offene Karte und zieht die Lesungen über den Mitleser des Geräts mit, auch bei „Prüfen“ aus', () => {
  const umziehen = vi.fn();
  const fake = {
    zeilen: () => ({ value: [ZEILE] }),
    ignoriert: () => ({ value: new Set<string>() }),
    woerterbuch: { value: [] as string[] },
    anmelden: () => () => undefined,
    strich: () => undefined,
  } as unknown as Mitleser;
  let griffe!: Griffe;
  function Probe({ an }: { an: boolean }) {
    // `umziehen` reicht die App an den Mitleser des Geräts weiter (`lassoSchritte`).
    const pruefen = { mitleser: fake, an, pause: null, umschalten: () => undefined, umziehen };
    const l = useMitlesen({ pruefen, path: 'p', layout: LAYOUT, meta: {}, bereit: true });
    griffe = l.griffe;
    return h('div', null, l.karte);
  }
  act(() => render(h(Probe, { an: true }), host));
  const flaeche = { getPage: () => SEITE, setBestaetigt: () => undefined, strichImGang: false } as unknown as InkSurface;
  act(() => {
    griffe.flaeche(flaeche, 'p');
    griffe.gezeigt(SEITE);
  });
  act(() => {
    griffe.tippe({ x: 130, y: 205 });
  });
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();

  // Das Lasso zieht das Wort 50 Einheiten tiefer: Die Karte geht zu, die Lesungen ziehen mit.
  const tiefer = { ids: new Map([['m1', 'n1']]), umbau: { ...KEIN_UMBAU, dy: 50 } };
  act(() => griffe.umzug(tiefer));
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(umziehen).toHaveBeenCalledWith('p', tiefer);

  // Bei „Prüfen“ aus zeigt die Seite keine Marken, ihre gespeicherten Lesungen ziehen trotzdem mit.
  act(() => render(h(Probe, { an: false }), host));
  const blau = { ids: new Map([['n1', 'n2']]), umbau: KEIN_UMBAU };
  act(() => griffe.umzug(blau));
  expect(umziehen).toHaveBeenCalledTimes(2);
  expect(umziehen).toHaveBeenLastCalledWith('p', blau);
});

// Ein Schritt des Lassos geht an den Mitleser des Geräts, von jeder Seite: auch von einer, auf der nicht mitgelesen wird, und auch
// während der Mitleser noch startet. So bleibt alte Schrift gesperrt, wohin das Lasso sie auch bringt.

/** Ein erfundener Mitleser, dessen `start()` erst fertig ist, wenn der Test `fertig` ruft. */
function startender() {
  let fertig!: () => void;
  const umziehen = vi.fn();
  const leser = { start: () => new Promise<void>((resolve) => (fertig = resolve)), umziehen };
  return { leser, umziehen, fertig: () => fertig() };
}

/** Ein Einfügen alter Schrift: Der neue Strich n1 hat die Zeit 2000, sein Quellstrich m1 auf dem Tag die Zeit 1000. */
const EINGEFUEGT = { ids: new Map<string, string>(), umbau: KEIN_UMBAU, herkunft: new Map([['n1', { id: 'm1', t: 1000, pfad: 'tag', neuT: 2000 }]]) };

test('a lasso step reaches the device Mitleser on a page without reading context', async () => {
  const m = startender();
  const schritte = lassoSchritte();
  const start = schritte.starte(m.leser);
  m.fertig();
  await start;
  const pruefen = { mitleser: m.leser as unknown as Mitleser, an: true, pause: null, umschalten: () => undefined, umziehen: schritte.umziehen };
  let griffe!: Griffe;
  function Probe({ path, layout, meta, bereit }: { path: string; layout: Layout; meta: Record<string, string>; bereit: boolean }) {
    griffe = useMitlesen({ pruefen, path, layout, meta, bereit }).griffe;
    return null;
  }
  // Die Sperrenseite liest nie mit.
  act(() => render(h(Probe, { path: 'sperren', layout: sperrenLayout('IB-2027-01'), meta: {}, bereit: true }), host));
  act(() => griffe.umzug(EINGEFUEGT));
  expect(m.umziehen).toHaveBeenCalledTimes(1);
  expect(m.umziehen).toHaveBeenLastCalledWith('sperren', EINGEFUEGT);

  // Die Tabelle einer Besprechung auch nicht, und sie ist noch nicht gelesen.
  act(() => render(null, host));
  const tabelle = { thema: 'Abstimmung Beispiel', datum: '2026-10-29', zeit: '09:00', art: 'tabelle' };
  act(() => render(h(Probe, { path: 'tabelle', layout: meetingLayout(tabelle), meta: tabelle, bereit: false }), host));
  act(() => griffe.umzug(EINGEFUEGT));
  expect(m.umziehen).toHaveBeenCalledTimes(2);
  expect(m.umziehen).toHaveBeenLastCalledWith('tabelle', EINGEFUEGT);
});

test('lasso steps before the Mitleser has started are handed over', async () => {
  const m = startender();
  const schritte = lassoSchritte();
  const start = schritte.starte(m.leser);
  // Zwei Schritte, während er startet: Er bekommt sie erst, wenn er seine Zeiträume kennt, dann in ihrer Reihenfolge.
  const gezogen = { ids: new Map([['m2', 'n2']]), umbau: { ...KEIN_UMBAU, dy: 50 } };
  schritte.umziehen('tag', gezogen);
  schritte.umziehen('sperren', EINGEFUEGT);
  await Promise.resolve();
  expect(m.umziehen).not.toHaveBeenCalled();
  m.fertig();
  await start;
  expect(m.umziehen.mock.calls).toEqual([
    ['tag', gezogen],
    ['sperren', EINGEFUEGT],
  ]);
  // Danach geht jeder Schritt gleich an ihn.
  const blau = { ids: new Map([['n2', 'n3']]), umbau: KEIN_UMBAU };
  schritte.umziehen('tag', blau);
  expect(m.umziehen).toHaveBeenCalledTimes(3);
  expect(m.umziehen).toHaveBeenLastCalledWith('tag', blau);
});

test('a Mitleser replaced while it starts gets no steps, the next one gets those from its own start on', async () => {
  const erster = startender();
  const zweiter = startender();
  const schritte = lassoSchritte();
  const ersterStart = schritte.starte(erster.leser);
  // Die App räumt den ersten ab (zum Beispiel ein neuer Schlüssel): Bis der nächste startet, geht ein Schritt ins Leere.
  schritte.ende();
  schritte.umziehen('tag', { ids: new Map([['m2', 'n2']]), umbau: KEIN_UMBAU });
  const zweiterStart = schritte.starte(zweiter.leser);
  schritte.umziehen('sperren', EINGEFUEGT);
  // Der erste wird erst jetzt fertig, nach dem Start des zweiten.
  erster.fertig();
  await ersterStart;
  zweiter.fertig();
  await zweiterStart;
  expect(erster.umziehen).not.toHaveBeenCalled();
  expect(zweiter.umziehen.mock.calls).toEqual([['sperren', EINGEFUEGT]]);
});
