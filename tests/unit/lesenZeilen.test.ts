import { expect, test } from 'vitest';
import { strichSchluessel } from '../../src/lesen/schluessel';
import { leseFelder, zeilenVon, zeitplanSchluessel, type LeseFeld } from '../../src/lesen/zeilen';
import { besprechungLayout, linienVon, monatLayout, tagLayout, wocheLayout } from '../../src/pages/layouts';
import type { Stroke } from '../../src/ink/types';

// Zeilen und Wörter aus Strichen. Orte in Seiteneinheiten, alles erfunden.

function strich(id: string, x0: number, y0: number, x1: number, y1: number): Stroke {
  return {
    id,
    tool: 'kugel',
    color: 'schwarz',
    widthMm: 0.2,
    t: 0,
    w: 1,
    pts: [
      { x: x0, y: y0, w: 1 },
      { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: 1 },
      { x: x1, y: y1, w: 1 },
    ],
  };
}

const feld: LeseFeld = { id: 'f', rect: [0, 100, 600, 420], label: 'Notizen', linien: { start: 100, abstand: 42 } };
const ohneLinien: LeseFeld = { id: 'o', rect: [0, 0, 144, 112], label: 'Tag', linien: null };

test('ein Wort je Lücke', () => {
  const z = zeilenVon([strich('a', 10, 110, 30, 135), strich('b', 33, 112, 50, 136), strich('c', 74, 110, 100, 138)], [feld]);
  expect(z).toHaveLength(1);
  expect(z[0].woerter.map((w) => w.striche)).toEqual([['a', 'b'], ['c']]);
});

test('Unterlänge bleibt in ihrer Zeile', () => {
  const z = zeilenVon([strich('a', 10, 110, 20, 160), strich('b', 30, 112, 50, 138)], [feld]);
  expect(z).toHaveLength(1);
  expect(z[0].striche).toEqual(['a', 'b']);
});

test('Strich höher als zwei Zeilen ist Zeichnung', () => {
  expect(zeilenVon([strich('a', 10, 105, 40, 200)], [feld])).toEqual([]);
});

test('nur flache Striche geben keine Zeile', () => {
  const flach = strich('f1', 10, 240, 80, 241);
  expect(zeilenVon([flach], [feld])).toEqual([]);
  const z = zeilenVon([flach, strich('s', 20, 230, 30, 255)], [feld]);
  expect(z).toHaveLength(1);
  expect(z[0].striche).toEqual(['f1', 's']);
});

test('zwei Zeilen im Feld ohne Linien', () => {
  const z = zeilenVon([strich('a', 10, 10, 30, 28), strich('b', 10, 40, 30, 58), strich('c', 40, 12, 60, 34)], [ohneLinien]);
  expect(z.map((x) => x.striche)).toEqual([['a', 'c'], ['b']]);
});

test('Linien der Seiten', () => {
  const tag = tagLayout('2026-10-29').fields.find((f) => f.id === 'notizen')!;
  expect(linienVon(tag)).toEqual({ start: tag.rect[1], abstand: 42 });
  const woche = wocheLayout('2026-W44').fields;
  const wt = woche.find((f) => f.id.startsWith('tag-'))!;
  expect(linienVon(wt)).toEqual({ start: wt.rect[1] + 50, abstand: 36 });
  expect(linienVon(woche.find((f) => f.id === 'ziele')!)?.abstand).toBe(42);
  const monat = monatLayout('2026-10').fields;
  expect(linienVon(monat.find((f) => f.id.startsWith('tag-'))!)).toBeNull();
  expect(linienVon(monat.find((f) => f.id === 'monat')!)?.abstand).toBe(42);
  const b = besprechungLayout({ datum: '2026-10-29', zeit: '09:00', thema: 'Test' }).fields[0];
  expect(linienVon(b)).toEqual({ start: 200, abstand: 42 });
  expect(leseFelder(besprechungLayout({ datum: '2026-10-29' }))[0].linien).toEqual({ start: 200, abstand: 42 });
});

test('Striche außerhalb der Felder zählen nicht', () => {
  expect(zeilenVon([strich('a', 10, 20, 30, 45)], [feld])).toEqual([]);
});

test('Reihenfolge: Feld, Zeile, Wort', () => {
  const g: LeseFeld = { id: 'g', rect: [0, 600, 600, 300], label: 'Zweites', linien: { start: 600, abstand: 42 } };
  const striche = [
    strich('g2', 10, 650, 30, 670),
    strich('f2b', 100, 150, 120, 170),
    strich('g1', 10, 610, 30, 630),
    strich('f2a', 10, 150, 30, 170),
    strich('f1', 10, 110, 30, 130),
  ];
  const z = zeilenVon(striche, [feld, g]);
  expect(z.map((x) => [x.feld, x.striche])).toEqual([
    ['f', ['f1']],
    ['f', ['f2b', 'f2a']],
    ['g', ['g1']],
    ['g', ['g2']],
  ]);
  expect(z[1].woerter.map((w) => w.striche)).toEqual([['f2a'], ['f2b']]);
});

test('strichSchluessel hängt nicht von der Reihenfolge ab', () => {
  expect(strichSchluessel(['b', 'a', 'c'])).toBe('a b c');
  expect(strichSchluessel(['c', 'a', 'b'])).toBe(strichSchluessel(['a', 'b', 'c']));
});

test('zeitplanSchluessel', () => {
  expect(zeitplanSchluessel(strich('a', 10, 110, 30, 130), [feld])).toBe('f#0');
  expect(zeitplanSchluessel(strich('a', 10, 10, 30, 28), [ohneLinien])).toBe('o');
  expect(zeitplanSchluessel(strich('a', 10, 105, 40, 200), [feld])).toBeNull();
  expect(zeitplanSchluessel(strich('a', 10, 20, 30, 45), [feld])).toBeNull();
});

test('a highlight belongs to no line and has no schedule key', () => {
  // Gelb, mittel (4,5 mm, 27 breit) quer über die Schrift in Zeile 0. Als Schrift läge sie in derselben Zeile.
  const marker: Stroke = { ...strich('marker', 5, 122, 60, 122), tool: 'textmarker', color: 'gelb', widthMm: 4.5, w: 27 };
  marker.pts = marker.pts.map((p) => ({ ...p, w: 27 }));
  const schrift = strich('schrift', 10, 110, 30, 135);
  const z = zeilenVon([marker, schrift], [feld]);
  expect(z).toHaveLength(1);
  expect(z[0].striche).toEqual(['schrift']);
  expect(z[0].woerter.map((w) => w.striche)).toEqual([['schrift']]);
  expect(zeilenVon([marker], [feld])).toEqual([]);
  expect(zeitplanSchluessel(marker, [feld])).toBeNull();
});

test('ein Komma unter der Grundlinie gehört zur Zeile darüber', () => {
  // Wortstriche im Band 0 (Linien bei 100 und 142), das Komma 6 breit und 8 hoch bei y 141, sein Band wäre das darunter.
  const z = zeilenVon([strich('a', 10, 110, 30, 136), strich('b', 33, 112, 50, 136), strich('k', 55, 141, 61, 149)], [feld]);
  expect(z).toHaveLength(1);
  expect(z[0].striche).toEqual(['a', 'b', 'k']);
});

test('ein kleiner Strich allein, weit weg von jeder Zeile, wird nicht geprüft', () => {
  // Im Band 3 (ab y 226), 6 breit und 8 hoch.
  expect(zeilenVon([strich('k', 20, 230, 26, 238)], [feld])).toEqual([]);
});

test('ein kleiner Strich in einem Feld ohne Linien gehört zur Zeile darüber', () => {
  // Zeile bei y 10 bis 28 (Abstand 7 mm = 42), das Komma 6 × 8 bei y 32, also nah unter ihr, aber ohne Überlappung der Höhen.
  const z = zeilenVon([strich('a', 10, 10, 30, 28), strich('b', 33, 12, 50, 28), strich('k', 55, 32, 61, 40)], [ohneLinien]);
  expect(z).toHaveLength(1);
  expect(z[0].striche).toEqual(['a', 'b', 'k']);
});
