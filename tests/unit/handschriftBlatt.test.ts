import { expect, test } from 'vitest';
import type { Stroke } from '../../src/ink/types';
import { HANDSCHRIFT_PFAD } from '../../src/lib/filenames';
import { ZEICHEN, anzahlZeichen, grundlinieY, kaestchen, kaestchenId, zeichenStriche } from '../../src/pages/handschrift';
import { assertAllowedPath } from '../../src/sync/paths';

/** Ein waagerechter Strich von (x0, y) nach (x1, y). */
function strich(id: string, x0: number, x1: number, y: number, tool: Stroke['tool'] = 'kugel'): Stroke {
  const color = tool === 'textmarker' ? 'gelb' : 'schwarz';
  return { id, tool, color, widthMm: 0.2, t: 1, w: 1.2, pts: [{ x: x0, y, w: 1.2 }, { x: x1, y, w: 1.2 }] };
}

test('ZEICHEN has 89 different characters in sheet order', () => {
  expect(ZEICHEN).toHaveLength(89);
  expect(new Set(ZEICHEN).size).toBe(89);
  expect(ZEICHEN.slice(0, 3)).toEqual(['a', 'b', 'c']);
  expect(ZEICHEN.slice(26, 30)).toEqual(['ä', 'ö', 'ü', 'ß']);
  expect(ZEICHEN[30]).toBe('A');
  expect(ZEICHEN.slice(56, 59)).toEqual(['Ä', 'Ö', 'Ü']);
  expect([ZEICHEN[59], ZEICHEN[68]]).toEqual(['0', '9']);
  expect(ZEICHEN.slice(69)).toEqual(['.', ',', ':', ';', '!', '?', '-', "'", '(', ')', '/', '„', '“', '&', '+', '%', '€', '@', '=', '§']);
});

test('boxes tile 12 by 8 from (92, 144)', () => {
  expect(kaestchen(0)).toEqual([92, 144, 84, 126]);
  expect(kaestchen(11)).toEqual([1016, 144, 84, 126]);
  expect(kaestchen(12)).toEqual([92, 270, 84, 126]);
  expect(kaestchen(88)).toEqual([428, 1026, 84, 126]);
  expect(grundlinieY(0)).toBe(228);
  expect(kaestchenId(5)).toBe('zeichen-5');
});

test('a stroke counts for the box that holds the centre of its frame', () => {
  const A = strich('a', 110, 150, 200); // ganz in Kästchen 0
  const B = strich('b', 170, 190, 200); // beginnt in Kästchen 0, die Mitte 180 liegt in Kästchen 1 (176 bis 260)
  const marker = strich('m', 280, 320, 200, 'textmarker'); // Kästchen 2
  const unten = strich('u', 110, 150, 1500); // unter dem Raster
  const leer: Stroke = { ...A, id: 'l', pts: [] };
  const map = zeichenStriche([B, A, marker, unten, leer]);
  expect([...map.keys()]).toEqual([0, 1]);
  expect(map.get(0)).toEqual([A]);
  expect(map.get(1)).toEqual([B]);
  expect(anzahlZeichen([A, B, marker, unten, leer])).toBe(2);
});

test('the sheet file may be written', () => {
  expect(HANDSCHRIFT_PFAD).toBe('07 Anhänge/Notizbuch/_Handschrift.svg');
  expect(() => assertAllowedPath(HANDSCHRIFT_PFAD, 'write')).not.toThrow();
});
