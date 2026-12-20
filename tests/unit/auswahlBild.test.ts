import { expect, test } from 'vitest';
import { BILD_RAND, auswahlSvg } from '../../src/lib/auswahlBild';
import { auswahlBox } from '../../src/ink/lasso';
import { strokeMarkup } from '../../src/ink/svg';
import { IMAGE_LIMIT } from '../../src/ki/pageImage';
import type { Stroke } from '../../src/ink/types';

function strich(id: string, pts: [number, number][], o: Partial<Stroke> = {}): Stroke {
  return { id, tool: 'kugel', color: 'schwarz', widthMm: 0.2, t: 1000, w: 1.2, pts: pts.map(([x, y]) => ({ x, y, w: 1.2 })), ...o };
}

test('auswahlSvg keeps a white margin of 8 around the selection', () => {
  const s = strich('a', [[100, 200], [180, 260]]);
  const b = auswahlBox([s]);
  const breite = b[2] - b[0] + 2 * BILD_RAND;
  const hoehe = b[3] - b[1] + 2 * BILD_RAND;
  const { svg, w, h } = auswahlSvg([s]);
  expect(svg).toContain(`viewBox="${b[0] - 8} ${b[1] - 8} ${breite} ${hoehe}"`);
  expect(w).toBe(Math.round(breite * 2));
  expect(h).toBe(Math.round(hoehe * 2));
  expect(svg).toMatch(/^<svg[^>]*><rect [^>]*fill="#ffffff"/);
});

test('auswahlSvg draws only the given strokes', () => {
  const a = strich('a', [[10, 10], [50, 50]]);
  const b = strich('b', [[60, 60], [90, 20]], { color: 'blau' });
  const c = strich('c', [[500, 500], [600, 600]], { color: 'rot' });
  const { svg } = auswahlSvg([a, b]);
  expect(svg.match(/<path/g)?.length).toBe(2);
  expect(svg).toContain('#1c1f26');
  expect(svg).toContain('#1f4fa3');
  expect(svg).not.toContain('#c62828');
  expect(strokeMarkup(c)).toContain('#c62828');
});

test('the selection image puts highlights before the writing', () => {
  // Wie auf der Seite liegt die Markierung unter der Schrift, auch wenn sie später entstand und in der Auswahl hinten steht.
  const schrift = strich('s', [[10, 30], [90, 30]]);
  const marker = strich('m', [[20, 30], [80, 30]], { tool: 'textmarker', color: 'gelb', widthMm: 4.5, w: 27 });
  const { svg } = auswahlSvg([schrift, marker]);
  expect(svg.match(/<path data-id="[^"]*"/g)).toEqual(['<path data-id="m"', '<path data-id="s"']);
  expect(svg).toContain('style="mix-blend-mode:multiply"');
});

test('auswahlSvg drops the pencil grain', () => {
  const s = strich('a', [[10, 10], [50, 50]], { tool: 'bleistift', color: 'grau' });
  expect(auswahlSvg([s]).svg).not.toMatch(/filter=|fill-opacity=/);
});

test('auswahlSvg keeps the long edge at 2400', () => {
  const s = strich('a', [[0, 0], [1500, 10]]);
  const b = auswahlBox([s]);
  const breite = b[2] - b[0] + 16;
  const hoehe = b[3] - b[1] + 16;
  const { w, h } = auswahlSvg([s]);
  expect(w).toBe(2400);
  expect(h).toBe(Math.round((2400 * hoehe) / breite));
});

test('auswahlSvg stays within the image tiles', () => {
  const s = strich('a', [[0, 0], [1200, 0], [1200, 1200], [0, 1200], [0, 0]]);
  const { w, h } = auswahlSvg([s]);
  expect(Math.ceil(w / 28) * Math.ceil(h / 28)).toBeLessThanOrEqual(IMAGE_LIMIT.tokens);
  expect(w).toBe(h);
  expect(w).toBeLessThan(2400);
});
