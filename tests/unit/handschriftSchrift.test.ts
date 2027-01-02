import { parse } from 'opentype.js';
import { expect, test } from 'vitest';
import { glyphenAusStrichen } from '../../src/handschrift/glyphen';
import { baueSchrift } from '../../src/handschrift/schrift';
import { bogen, linie, vollesBlatt } from './handschriftStriche';

test('the file has the heights of Caveat and one glyph per character', () => {
  const glyphen = glyphenAusStrichen([bogen('a', 0), bogen('ae', 56), bogen('euro', 85)]); // 'a', 'Ä', '€'
  const font = parse(baueSchrift(glyphen));
  expect(font.unitsPerEm).toBe(1000);
  expect([font.ascender, font.descender, font.tables.hhea.lineGap]).toEqual([960, -300, 0]);
  const os2 = font.tables.os2;
  expect([os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap, os2.usWinAscent, os2.usWinDescent]).toEqual([960, -300, 0, 974, 315]);
  expect(os2.fsSelection).toBe(0xc0);
  expect(font.glyphs.length).toBe(5); // .notdef, Leerzeichen, 3 Zeichen
  expect(font.glyphs.get(0).advanceWidth).toBe(500);
  expect(font.charToGlyph('a').advanceWidth).toBe(glyphen[0].breite);
  expect(font.charToGlyph('€').unicode).toBe(0x20ac);
  expect(font.charToGlyph(' ').advanceWidth).toBe(308); // Math.round(8 * 1000 / 26)
  expect(font.charToGlyph('c').index).toBe(0); // fehlt: der Browser nimmt die fertige Schrift
  expect(font.getEnglishName('fontFamily')).toBe('Eigene Handschrift');
  expect(font.getEnglishName('fontSubfamily')).toBe('Regular');
});

test('the outline survives the file', () => {
  const [g] = glyphenAusStrichen([linie]);
  const box = parse(baueSchrift([g])).charToGlyph('a').getBoundingBox();
  const xs = g.konturen.flat().map((p) => p.x);
  const ys = g.konturen.flat().map((p) => p.y);
  for (const [a, b] of [[box.x1, Math.min(...xs)], [box.x2, Math.max(...xs)], [box.y1, Math.min(...ys)], [box.y2, Math.max(...ys)]]) {
    expect(Math.abs(a - b)).toBeLessThanOrEqual(10);
  }
});

test('a full sheet builds and stays small', () => {
  const datei = baueSchrift(glyphenAusStrichen(vollesBlatt()));
  expect(parse(datei).glyphs.length).toBe(91);
  expect(datei.byteLength).toBeLessThan(2_000_000);
});
