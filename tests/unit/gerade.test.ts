import { expect, test } from 'vitest';
import { bisZurKarte, einrasten, linie, ungefaehrGerade } from '../../src/ink/gerade';
import type { Stroke } from '../../src/ink/types';

const nullpunkt = { x: 0, y: 0 };

test('a wobbly but straight stroke counts', () => {
  const pts = [{ x: 0, y: 0 }, { x: 25, y: 5 }, { x: 50, y: -5 }, { x: 75, y: 4 }, { x: 100, y: 0 }];
  expect(ungefaehrGerade(pts, nullpunkt, { x: 100, y: 0 })).toBe(true);
});

test('shorter than 30 units never counts', () => {
  expect(ungefaehrGerade([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 29, y: 0 }], nullpunkt, { x: 29, y: 0 })).toBe(false);
  expect(ungefaehrGerade([{ x: 0, y: 0 }, { x: 30, y: 0 }], nullpunkt, { x: 30, y: 0 })).toBe(true);
});

// In den nächsten beiden Tests liegt der Punkt neben der Linie auf dem Weg zwischen Anfang und Ende: Der Weg ist dann höchstens
// 1,11-mal die Verbindung, es zählt nur der Abstand zur Seite. Hinter dem Ende angehängt wäre es ein Hin und Her mit doppeltem Weg.

test('a point more than 15 percent beside the line fails', () => {
  expect(ungefaehrGerade([{ x: 0, y: 0 }, { x: 50, y: 15 }, { x: 100, y: 0 }], nullpunkt, { x: 100, y: 0 })).toBe(true);
  expect(ungefaehrGerade([{ x: 0, y: 0 }, { x: 50, y: 15.5 }, { x: 100, y: 0 }], nullpunkt, { x: 100, y: 0 })).toBe(false);
});

test('short lines allow at least 9 units', () => {
  expect(ungefaehrGerade([{ x: 0, y: 0 }, { x: 20, y: 9 }, { x: 40, y: 0 }], nullpunkt, { x: 40, y: 0 })).toBe(true);
  expect(ungefaehrGerade([{ x: 0, y: 0 }, { x: 20, y: 9.5 }, { x: 40, y: 0 }], nullpunkt, { x: 40, y: 0 })).toBe(false);
});

test('an arch like a letter fails', () => {
  const pts = [{ x: 0, y: 0 }, { x: 10, y: 14 }, { x: 20, y: 20 }, { x: 30, y: 14 }, { x: 40, y: 0 }];
  expect(ungefaehrGerade(pts, nullpunkt, { x: 40, y: 0 })).toBe(false);
});

test('overshooting the tip counts as distance to the tip', () => {
  const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 130, y: 0 }];
  expect(ungefaehrGerade(pts, nullpunkt, { x: 100, y: 0 })).toBe(false);
});

test('a word written in one go along a line never counts', () => {
  // Wie Schrift in einem Zug: x in Schritten von 5, y abwechselnd 0 und -15. Kein Punkt liegt zu weit neben der Strecke (erlaubt sind
  // 22,5), aber der Weg ist gut dreimal so lang wie die Verbindung.
  const pts = Array.from({ length: 31 }, (_, i) => ({ x: 5 * i, y: i % 2 ? -15 : 0 }));
  expect(ungefaehrGerade(pts, nullpunkt, { x: 150, y: 0 })).toBe(false);
});

test('going back and forth along one line never counts', () => {
  const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 0 }, { x: 100, y: 0 }];
  expect(ungefaehrGerade(pts, nullpunkt, { x: 100, y: 0 })).toBe(false);
});

test('a path up to 1.25 times the line counts, a longer one does not', () => {
  // x von 0 bis 100 in Schritten von 10, y abwechselnd 0 und h, Ende bei (100, 0): Der Weg ist 10 × √(100 + h²).
  const zacken = (h: number) => Array.from({ length: 11 }, (_, i) => ({ x: 10 * i, y: i % 2 ? h : 0 }));
  expect(ungefaehrGerade(zacken(7.3), nullpunkt, { x: 100, y: 0 })).toBe(true); // 1,238-mal die Verbindung
  expect(ungefaehrGerade(zacken(7.6), nullpunkt, { x: 100, y: 0 })).toBe(false); // 1,256-mal
});

test('under 5 degrees from horizontal snaps to the horizontal through the start', () => {
  expect(einrasten({ x: 100, y: 100 }, { x: 300, y: 117.1 })).toEqual({ x: 300, y: 100 });
  expect(einrasten({ x: 100, y: 100 }, { x: 300, y: 119.3 })).toEqual({ x: 300, y: 119.3 });
});

test('near vertical snaps to the vertical, in every direction', () => {
  expect(einrasten({ x: 100, y: 100 }, { x: 110, y: 300 })).toEqual({ x: 100, y: 300 });
  expect(einrasten({ x: 300, y: 300 }, { x: 100, y: 292 })).toEqual({ x: 100, y: 300 });
  expect(einrasten({ x: 300, y: 300 }, { x: 295, y: 100 })).toEqual({ x: 300, y: 100 });
  expect(einrasten({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5 });
});

test('without a card on the way the end stays', () => {
  expect(bisZurKarte(nullpunkt, { x: 100, y: 0 }, [[200, -10, 50, 20]])).toEqual({ x: 100, y: 0 });
});

test('the line stops half a unit before the first card, also when its end lies beyond it', () => {
  expect(bisZurKarte(nullpunkt, { x: 300, y: 0 }, [[200, -10, 50, 20], [100, -10, 50, 20]])).toEqual({ x: 99.5, y: 0 });
});

test('a diagonal line enters through the bottom edge', () => {
  const p = bisZurKarte({ x: 0, y: 100 }, { x: 100, y: 0 }, [[0, 0, 200, 50]]);
  expect(p.x).toBeCloseTo(49.65, 2);
  expect(p.y).toBeCloseTo(50.35, 2);
});

test('a start inside a card stays the start', () => {
  expect(bisZurKarte({ x: 10, y: 10 }, { x: 100, y: 100 }, [[0, 0, 50, 50]])).toEqual({ x: 10, y: 10 });
});

const strich: Stroke = { id: 's1', tool: 'fueller', color: 'blau', widthMm: 0.5, t: 1000, w: 3.2, pts: [{ x: 0, y: 0, w: 2 }, { x: 50, y: 3, w: 4 }] };

test('a line keeps the stroke and has two points of its width', () => {
  expect(linie(strich, nullpunkt, { x: 100, y: 0 })).toEqual({
    id: 's1', tool: 'fueller', color: 'blau', widthMm: 0.5, t: 1000, w: 3.2,
    pts: [{ x: 0, y: 0, w: 3.2 }, { x: 100, y: 0, w: 3.2 }],
  });
});

test('shorter than 6 units becomes a dot at the start', () => {
  expect(linie(strich, nullpunkt, { x: 5.9, y: 0 }).pts).toEqual([{ x: 0, y: 0, w: 3.2 }, { x: 0, y: 0, w: 3.2 }]);
  expect(linie(strich, nullpunkt, { x: 6, y: 0 }).pts[1]).toEqual({ x: 6, y: 0, w: 3.2 });
});
