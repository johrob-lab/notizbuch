import { expect, test } from 'vitest';
import type { Bestaetigung, Stroke } from '../../src/ink/types';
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

test('ein neuer Strich im oder neben einem bestätigten Wort ändert es, einer weiter weg nicht', () => {
  // Das Wort „Muster“ hat den Rahmen x 99,5 bis 160,5 und y 199,5 bis 220,5. Neben ihm zählt bis 0,3 mal 7 mm, also 12,6 Einheiten.
  const muster: Bestaetigung = { wort: 'Muster', zeile: 'Muster Probe', striche: ['m1'] };
  const probe: Bestaetigung = { wort: 'Probe', zeile: 'Muster Probe', striche: ['p1', 'p2'] };
  const seite = [
    strich('m1', [
      [100, 200],
      [130, 220],
      [160, 200],
    ]),
    strich('p1', [
      [300, 200],
      [320, 220],
    ]),
    strich('p2', [
      [330, 200],
      [350, 220],
    ]),
  ];
  const punkt = (x: number, y: number) => strich('neu', [[x, y]]);
  const geaendert = (s: Stroke) => geaenderteWoerter([muster, probe], seite, s).map((b) => b.wort);
  expect(geaendert(punkt(130, 210))).toEqual(['Muster']); // im Wort
  expect(geaendert(punkt(172, 210))).toEqual(['Muster']); // 11 rechts daneben
  expect(geaendert(punkt(175, 210))).toEqual([]); // 14 daneben: ein neues Wort
  expect(geaendert(punkt(130, 187))).toEqual(['Muster']); // 12 darüber, ein i-Punkt
  expect(geaendert(punkt(130, 234))).toEqual([]); // 13 darunter
  expect(geaendert(punkt(340, 230))).toEqual(['Probe']); // unter dem zweiten Strich von „Probe“
  // Ein langer Strich über beide Wörter ändert beide.
  expect(geaendert(strich('neu', [[90, 215], [360, 215]]))).toEqual(['Muster', 'Probe']);
  // Ohne seine Striche auf der Seite hat ein Wort keinen Rahmen, und ohne Bestätigungen gibt es nichts zu ändern.
  expect(geaenderteWoerter([{ wort: 'Weg', zeile: 'Weg', striche: ['x'] }], seite, punkt(130, 210))).toEqual([]);
  expect(geaenderteWoerter([], seite, punkt(130, 210))).toEqual([]);
});
