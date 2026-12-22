// opentype.js bringt keine Typen mit: Hier steht nur, was die eigene Handschrift und ihre Tests brauchen.
declare module 'opentype.js' {
  export class Path {
    moveTo(x: number, y: number): void;
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
    closePath(): void;
  }

  export class Glyph {
    constructor(options: { name: string; unicode?: number; advanceWidth: number; path: Path });
    index: number;
    unicode?: number;
    advanceWidth?: number;
    getBoundingBox(): { x1: number; y1: number; x2: number; y2: number };
  }

  export class Font {
    constructor(options: {
      familyName: string;
      styleName: string;
      unitsPerEm: number;
      ascender: number;
      descender: number;
      glyphs: Glyph[];
    });
    unitsPerEm: number;
    ascender: number;
    descender: number;
    glyphs: { length: number; get(index: number): Glyph };
    /** Die Tabellen der Datei. Was unter `os2` steht, gilt beim Schreiben vor den gerechneten Werten. */
    tables: { os2: Record<string, number>; hhea: Record<string, number> };
    charToGlyph(zeichen: string): Glyph;
    getEnglishName(name: string): string | undefined;
    toArrayBuffer(): ArrayBuffer;
  }

  export function parse(datei: ArrayBuffer): Font;
}
