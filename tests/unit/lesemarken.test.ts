import { expect, test } from 'vitest';
import type { Bestaetigung, Stroke } from '../../src/ink/types';
import type { LeseFeld } from '../../src/lesen/zeilen';
import type { Rect } from '../../src/pages/layouts';
import { geaenderteWoerter, kartenOrt, markeBei, MARKEN, seitenKontext, wellenPfad } from '../../src/ui/Lesemarken';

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
