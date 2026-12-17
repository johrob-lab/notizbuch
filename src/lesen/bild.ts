import { strokeMarkup } from '../ink/svg';
import type { Stroke } from '../ink/types';
import { IMAGE_LIMIT, imageSize, svgImage } from '../ki/pageImage';
import type { Zeile } from './zeilen';

// Das Bild einer einzelnen Zeile für Claude: ihre Striche auf Weiß, jedes Wort der App in einem orangen Kästchen mit Nummer.
// Die Orte stammen aus der App, Claude muss nur lesen. Reine Textarbeit, nur `zeilenBild` braucht den Browser.

/** Feste Werte des Zeilenbilds. Längen in Seiteneinheiten. */
export const BILD = {
  /** Pixel je Seiteneinheit (so bleiben dünne Striche lesbar). */
  massstab: 2,
  /** Weißer Rand um den Rahmen der Zeile. */
  rand: 12,
  /** Zusätzlicher Platz über der Zeile für die Nummern der Kästchen. */
  nummer: 16,
  kaestchen: '#ff8c00',
};

/** So weit steht das Kästchen vom Rahmen seines Wortes ab. */
const KAESTCHEN_ABSTAND = 3;
const NUMMER_GROESSE = 11;

/** Die Körnung des Bleistifts würde Striche im Bild löchrig machen: Er kommt voll deckend in seinem Grau. */
export const KOERNUNG = / (?:fill-opacity|filter)="[^"]*"/g;

/**
 * Das Bild der Zeile als SVG samt Größe in Pixeln. Es zeigt nur die Striche der Zeile (nicht die Striche der Nachbarzeilen, die in
 * den Ausschnitt ragen) in ihren Farben, ohne Linien. Ist eine Kante länger als Claude ohne Verkleinern liest, schrumpft die Größe.
 */
export function zeilenSvg(zeile: Zeile, strokes: readonly Stroke[]): { svg: string; w: number; h: number } {
  const [bx, by, bw, bh] = zeile.box;
  const x = bx - BILD.rand;
  const y = by - BILD.rand - BILD.nummer;
  const breite = bw + 2 * BILD.rand;
  const hoehe = bh + 2 * BILD.rand + BILD.nummer;
  let w = Math.round(breite * BILD.massstab);
  let h = Math.round(hoehe * BILD.massstab);
  if (Math.max(w, h) > IMAGE_LIMIT.longEdge) ({ w, h } = imageSize(breite, hoehe));

  const dabei = new Set(zeile.striche);
  const striche = strokes.filter((s) => dabei.has(s.id)).map((s) => strokeMarkup(s).replace(KOERNUNG, ''));
  const kaestchen = zeile.woerter
    .map((wort, i) => {
      const [wx, wy, ww, wh] = wort.box;
      const rx = wx - KAESTCHEN_ABSTAND;
      const ry = wy - KAESTCHEN_ABSTAND;
      return (
        `<rect x="${rx}" y="${ry}" width="${ww + 2 * KAESTCHEN_ABSTAND}" height="${wh + 2 * KAESTCHEN_ABSTAND}" ` +
        `fill="none" stroke="${BILD.kaestchen}" stroke-width="1" stroke-dasharray="4 3"/>` +
        `<text x="${rx}" y="${ry - 2}" font-family="sans-serif" font-size="${NUMMER_GROESSE}" fill="${BILD.kaestchen}">${i + 1}</text>`
      );
    })
    .join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${breite} ${hoehe}" width="${w}" height="${h}">` +
    `<rect x="${x}" y="${y}" width="${breite}" height="${hoehe}" fill="#ffffff"/>${striche.join('')}${kaestchen}</svg>`;
  return { svg, w, h };
}

/** Das Bild der Zeile als PNG, Base64 ohne `data:`-Präfix. `null` heißt: kein Bild (Fehler oder Zeitgrenze). */
export function zeilenBild(zeile: Zeile, strokes: readonly Stroke[]): Promise<string | null> {
  const { svg, w, h } = zeilenSvg(zeile, strokes);
  return svgImage(svg, { w, h });
}
