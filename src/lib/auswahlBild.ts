import { auswahlBox } from '../ink/lasso';
import { markerZuerst } from '../ink/pens';
import { strokeMarkup } from '../ink/svg';
import type { Stroke } from '../ink/types';
import { IMAGE_LIMIT, TOKEN_PX, imageSize, svgImage } from '../ki/pageImage';
import { KOERNUNG } from '../lesen/bild';

// Das Bild der Lasso-Auswahl: nur die gewählten Striche auf Weiß, ohne Karte, Papier und Linien. Dasselbe Bild geht in die
// Zwischenablage und an Claude. Reine Textarbeit, nur `auswahlPng` und `auswahlPngBase64` brauchen den Browser.

/** Weißer Rand um den Rahmen der Auswahl, in Seiteneinheiten. */
export const BILD_RAND = 8;
/** Pixel je Seiteneinheit (so bleiben dünne Striche lesbar). */
export const BILD_PX_JE_EINHEIT = 2;
/** Längste Kante des Bildes in Pixeln. */
export const BILD_MAX_KANTE = 2400;

/** Das Bild der Auswahl als SVG samt Größe in Pixeln. Ist es zu groß für Claude, schrumpft es im selben Verhältnis. */
export function auswahlSvg(striche: readonly Stroke[]): { svg: string; w: number; h: number } {
  const [x0, y0, x1, y1] = auswahlBox(striche);
  const x = x0 - BILD_RAND;
  const y = y0 - BILD_RAND;
  const breite = x1 - x0 + 2 * BILD_RAND;
  const hoehe = y1 - y0 + 2 * BILD_RAND;
  let w = Math.round(breite * BILD_PX_JE_EINHEIT);
  let h = Math.round(hoehe * BILD_PX_JE_EINHEIT);
  const kacheln = Math.ceil(w / TOKEN_PX) * Math.ceil(h / TOKEN_PX);
  if (Math.max(w, h) > BILD_MAX_KANTE || kacheln > IMAGE_LIMIT.tokens) {
    ({ w, h } = imageSize(breite, hoehe, { longEdge: BILD_MAX_KANTE, tokens: IMAGE_LIMIT.tokens }));
  }
  // Der Bleistift kommt ohne Körnung voll deckend, sonst wären seine Striche im Bild löchrig. Die Markierungen kommen vor die Schrift
  // (`markerZuerst`): Wie auf der Seite liegt ein Textmarker unter ihr.
  const innen = markerZuerst(striche).map((s) => strokeMarkup(s).replace(KOERNUNG, '')).join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${breite} ${hoehe}" width="${w}" height="${h}">` +
    `<rect x="${x}" y="${y}" width="${breite}" height="${hoehe}" fill="#ffffff"/>${innen}</svg>`;
  return { svg, w, h };
}

/** Das Bild der Auswahl als PNG, Base64 ohne `data:`-Präfix. `null` heißt: kein Bild. */
export function auswahlPngBase64(striche: readonly Stroke[]): Promise<string | null> {
  const { svg, w, h } = auswahlSvg(striche);
  return svgImage(svg, { w, h });
}

/** Dasselbe Bild als `image/png`-Blob für die Zwischenablage. `null` heißt: kein Bild. */
export async function auswahlPng(striche: readonly Stroke[]): Promise<Blob | null> {
  const b64 = await auswahlPngBase64(striche);
  if (!b64) return null;
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
  } catch {
    return null;
  }
}
