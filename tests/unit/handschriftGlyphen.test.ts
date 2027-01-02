import { parse } from 'opentype.js';
import { expect, test } from 'vitest';
import { glyphenAusStrichen, MAX_ECKEN, SCHRIFT } from '../../src/handschrift/glyphen';
import { baueSchrift } from '../../src/handschrift/schrift';
import type { Pt2 } from '../../src/ink/gestures';
import { outlinePolygons } from '../../src/ink/outline';
import { kaestchen } from '../../src/pages/handschrift';
import { bogen, linie, strich } from './handschriftStriche';

/** So viele Schrift-Einheiten ist eine Einheit des Blatts. */
const JE_EINHEIT = SCHRIFT.em / SCHRIFT.groesse;

const nahe = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1);

/** Fläche nach der Gaußschen Trapezformel. */
function flaeche(k: readonly Pt2[]): number {
  return k.reduce((summe, p, i) => {
    const q = k[(i + 1) % k.length];
    return summe + (p.x * q.y - q.x * p.y);
  }, 0) / 2;
}

test('26 units of the sheet are 1 em, the margin is 1.2 units on each side', () => {
  // Die Zahlen stehen hier ausgeschrieben: Aus `SCHRIFT` gerechnet fiele ein falscher Wert dort nicht auf.
  const [g] = glyphenAusStrichen([strich('hoch', [[120, 228], [120, 202]])]); // Kästchen 0, 26 hoch ab der Grundlinie 228
  const xs = g.konturen.flat().map((p) => p.x);
  const ys = g.konturen.flat().map((p) => p.y);
  nahe(Math.min(...ys), -23); // das runde Ende: 0.6 * 1000 / 26
  nahe(Math.max(...ys), 1023); // 1000 und das runde Ende
  nahe(Math.min(...xs), 46); // 1.2 * 1000 / 26
  expect(g.breite).toBe(138); // Math.round((1.2 + 2 * 1.2) * 1000 / 26)
});

test('a straight line becomes a glyph with round ends, on the baseline', () => {
  const [g] = glyphenAusStrichen([linie]);
  expect(g.zeichen).toBe('a');
  expect(g.breite).toBe(Math.round((20 + 1.2 + 2 * SCHRIFT.rand) * JE_EINHEIT));
  const xs = g.konturen.flat().map((p) => p.x);
  const ys = g.konturen.flat().map((p) => p.y);
  nahe(Math.min(...xs), SCHRIFT.rand * JE_EINHEIT);
  nahe(Math.max(...xs), (20 + 1.2 + SCHRIFT.rand) * JE_EINHEIT);
  nahe(Math.min(...ys), (10 - 0.6) * JE_EINHEIT);
  nahe(Math.max(...ys), (10 + 0.6) * JE_EINHEIT);
  expect(g.konturen.flat().every((p) => Number.isInteger(p.x) && Number.isInteger(p.y))).toBe(true);
});

test('a tap becomes a dot', () => {
  const [g] = glyphenAusStrichen([strich('tipp', [[200, 220], [200, 220]])]); // Kästchen 1
  expect(g.zeichen).toBe('b');
  expect(g.konturen).toHaveLength(1);
  expect(g.konturen[0]).toHaveLength(12);
  expect(g.breite).toBe(Math.round((1.2 + 2 * SCHRIFT.rand) * JE_EINHEIT));
});

test('fountain pen and pencil keep their own widths', () => {
  for (const tool of ['fueller', 'bleistift'] as const) {
    const feder = strich('feder', [[280, 200], [295, 200], [310, 200]], tool); // Kästchen 2
    feder.pts.forEach((p, i) => (p.w = i + 1));
    const xs = outlinePolygons(feder.pts).flat().map((p) => p.x);
    expect(glyphenAusStrichen([feder])[0].breite).toBe(Math.round((Math.max(...xs) - Math.min(...xs) + 2 * SCHRIFT.rand) * JE_EINHEIT));
  }
});

test('the line pens use the width of the stroke, not of the points', () => {
  const duenn = strich('duenn', [[110, 218], [130, 218]]);
  duenn.pts.forEach((p) => (p.w = 5));
  expect(glyphenAusStrichen([duenn])[0].breite).toBe(Math.round((20 + 1.2 + 2 * SCHRIFT.rand) * JE_EINHEIT));
});

test('all strokes of a box make one glyph, the highlighter and empty boxes do not count', () => {
  const stamm = strich('stamm', [[800, 190], [800, 228]]); // Kästchen 8 ('i')
  const punkt = strich('punkt', [[800, 180]]);
  const marker = strich('marker', [[870, 200], [900, 200]], 'textmarker'); // Kästchen 9
  const g = glyphenAusStrichen([stamm, punkt, marker]);
  expect(g.map((x) => x.zeichen)).toEqual(['i']);
  expect(g[0].konturen).toHaveLength(outlinePolygons(stamm.pts).length + 1);
});

test('a box scribbled too full is left out, the other characters stay', () => {
  // Kästchen 0 („a“) voller Gekritzel: ein Zickzack mit 700 Punkten, jede Spitze ein Knick, also je Stück ein eigenes Vieleck.
  const [x, y] = kaestchen(0);
  const kritzel = strich('kritzel', Array.from({ length: 700 }, (_, k) => [x + 10 + (k * 64) / 699, y + 40 + (k % 2) * 40] as const));
  expect(outlinePolygons(kritzel.pts).flat().length).toBeGreaterThan(MAX_ECKEN);
  const glyphen = glyphenAusStrichen([kritzel, bogen('normal', 1)]);
  expect(glyphen.map((g) => g.zeichen)).toEqual(['b']);
  // Die Schrift aus dem Rest lässt sich lesen. Das „a“ fehlt darin: Der Browser nimmt dafür die fertige Schrift.
  const font = parse(baueSchrift(glyphen));
  expect(font.charToGlyph('b').index).toBeGreaterThan(0);
  expect(font.charToGlyph('a').index).toBe(0);
});

test('all contours turn the same way and the order follows ZEICHEN', () => {
  const g = glyphenAusStrichen([bogen('gross', 30), bogen('klein', 0)]); // 'A' vor 'a' übergeben
  expect(g.map((x) => x.zeichen)).toEqual(['a', 'A']);
  const signs = g.flatMap((x) => x.konturen).map((k) => Math.sign(flaeche(k)));
  // Mit y nach oben laufen die Umrisse gegen den Uhrzeigersinn, wie es in einer Schriftdatei mit CFF üblich ist.
  expect(new Set(signs)).toEqual(new Set([1]));
});
