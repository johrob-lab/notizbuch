import { Font, Glyph, Path } from 'opentype.js';
import { traceCurve } from '../ink/outline';
import { SCHRIFT, type Glyphe } from './glyphen';

// Baut aus den Zeichenumrissen eine OpenType-Datei. Nur der Worker und Tests importieren diese Datei, so kommt
// opentype.js nie ins Haupt-Bundle.

/** Die Höhenwerte von Caveat 500, damit die Zeilen mit beiden Schriften gleich liegen. */
export const CAVEAT_MASSE = {
  ascender: 960,
  descender: -300,
  lineGap: 0,
  winAscent: 974,
  winDescent: 315,
  fsSelection: 0xc0, // REGULAR und USE_TYPO_METRICS
} as const;

/** Der Wortabstand (`SCHRIFT.wortabstand`) in Schrift-Einheiten, gerundet. */
export const LEERZEICHEN_BREITE = Math.round((SCHRIFT.wortabstand * SCHRIFT.em) / SCHRIFT.groesse);

/** Breite der leeren Ersatz-Glyphe `.notdef`. */
const NOTDEF_BREITE = 500;

function glyphe({ zeichen, breite, konturen }: Glyphe): Glyph {
  const path = new Path();
  for (const kontur of konturen) traceCurve(path, kontur);
  const unicode = zeichen.charCodeAt(0);
  const name = `uni${unicode.toString(16).toUpperCase().padStart(4, '0')}`;
  return new Glyph({ name, unicode, advanceWidth: breite, path });
}

export function baueSchrift(glyphen: readonly Glyphe[]): ArrayBuffer {
  const { ascender, descender, lineGap, winAscent, winDescent, fsSelection } = CAVEAT_MASSE;
  const font = new Font({
    familyName: 'Eigene Handschrift',
    styleName: 'Regular',
    unitsPerEm: SCHRIFT.em,
    ascender,
    descender,
    glyphs: [
      new Glyph({ name: '.notdef', advanceWidth: NOTDEF_BREITE, path: new Path() }),
      new Glyph({ name: 'space', unicode: 32, advanceWidth: LEERZEICHEN_BREITE, path: new Path() }),
      ...glyphen.map(glyphe),
    ],
  });
  // opentype.js rechnet diese Werte sonst aus den Umrissen. `hhea` nimmt `ascender` und `descender`, `lineGap` ist dort 0.
  Object.assign(font.tables.os2, {
    sTypoAscender: ascender,
    sTypoDescender: descender,
    sTypoLineGap: lineGap,
    usWinAscent: winAscent,
    usWinDescent: winDescent,
    fsSelection,
  });
  return font.toArrayBuffer();
}
