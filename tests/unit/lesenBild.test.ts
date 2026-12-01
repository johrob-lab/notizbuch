import { expect, test } from 'vitest';
import { BILD, zeilenSvg } from '../../src/lesen/bild';
import type { Zeile } from '../../src/lesen/zeilen';
import type { Stroke } from '../../src/ink/types';

// Das Bild einer Zeile. Alles erfunden.

function strich(id: string, x0: number, y0: number, x1: number, y1: number, tool: Stroke['tool'] = 'kugel'): Stroke {
  return {
    id,
    tool,
    color: tool === 'bleistift' ? 'grau' : 'schwarz',
    widthMm: 0.2,
    t: 0,
    w: 1,
    pts: [
      { x: x0, y: y0, w: 1 },
      { x: x1, y: y1, w: 1 },
    ],
  };
}

const zeile: Zeile = {
  feld: 'f',
  striche: ['a', 'b', 'c'],
  box: [100, 200, 300, 40],
  woerter: [
    { striche: ['a', 'b'], box: [100, 200, 120, 40] },
    { striche: ['c'], box: [260, 205, 140, 30] },
  ],
};
const alle = [strich('a', 100, 200, 150, 240), strich('x', 10, 10, 20, 20), strich('b', 160, 205, 220, 238), strich('c', 260, 205, 400, 235)];

test('das Bild enthält genau die Striche der Zeile', () => {
  const { svg } = zeilenSvg(zeile, alle);
  for (const id of ['a', 'b', 'c']) expect(svg).toContain(`data-id="${id}"`);
  expect(svg).not.toContain('data-id="x"');
  expect(svg).toContain('fill="#ffffff"');
});

test('je Wort ein gestricheltes Kästchen und seine Nummer', () => {
  const { svg } = zeilenSvg(zeile, alle);
  expect(svg.match(/stroke-dasharray="4 3"/g)).toHaveLength(2);
  expect(svg).toContain(`stroke="${BILD.kaestchen}"`);
  expect(svg).toContain('fill="none"');
  // 3 Einheiten um den Rahmen des ersten Worts.
  expect(svg).toContain('x="97" y="197" width="126" height="46"');
  expect(svg).toMatch(/<text[^>]*font-size="11"[^>]*>1<\/text>/);
  expect(svg).toMatch(/<text[^>]*font-size="11"[^>]*>2<\/text>/);
  expect(svg).not.toMatch(/>3<\/text>/);
});

test('die viewBox umfasst den Rahmen mit Rand und Platz für die Nummern, die Größe ist das Doppelte', () => {
  const { svg, w, h } = zeilenSvg(zeile, alle);
  const breite = 300 + 2 * BILD.rand;
  const hoehe = 40 + 2 * BILD.rand + BILD.nummer;
  expect(svg).toContain(`viewBox="${100 - BILD.rand} ${200 - BILD.rand - BILD.nummer} ${breite} ${hoehe}"`);
  expect(w).toBe(breite * BILD.massstab);
  expect(h).toBe(hoehe * BILD.massstab);
  expect(svg).toContain(`width="${w}" height="${h}"`);
});

test('eine sehr breite Zeile bleibt unter der Kantengrenze', () => {
  const breit: Zeile = { feld: 'f', striche: ['a'], box: [0, 0, 1400, 40], woerter: [{ striche: ['a'], box: [0, 0, 1400, 40] }] };
  const { w, h } = zeilenSvg(breit, [strich('a', 0, 0, 1400, 40)]);
  expect(w).toBeLessThanOrEqual(2576);
  expect(h).toBeGreaterThan(0);
  expect(w / h).toBeCloseTo((1400 + 2 * BILD.rand) / (40 + 2 * BILD.rand + BILD.nummer), 1);
});

test('ein Bleistiftstrich steht voll deckend ohne Körnung', () => {
  const z: Zeile = { feld: 'f', striche: ['p'], box: [0, 0, 50, 20], woerter: [{ striche: ['p'], box: [0, 0, 50, 20] }] };
  const { svg } = zeilenSvg(z, [strich('p', 0, 0, 50, 20, 'bleistift')]);
  expect(svg).toContain('data-id="p"');
  expect(svg).toContain('#4a4e55');
  expect(svg).not.toContain('filter');
  expect(svg).not.toContain('fill-opacity');
});
