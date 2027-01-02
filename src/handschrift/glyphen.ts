import { emptyBox, growBox, lineWidth } from '../ink/bounds';
import type { Pt2 } from '../ink/gestures';
import { outlinePolygons } from '../ink/outline';
import { isShape } from '../ink/pens';
import type { Stroke } from '../ink/types';
import { ZEICHEN, grundlinieY, zeichenStriche } from '../pages/handschrift';

// Aus den Strichen des Alphabet-Blatts werden die Umrisse der Zeichen. Reine Rechnung ohne DOM und ohne opentype.js.

/**
 * Maße der Schrift: `em` Schrift-Einheiten je em, `groesse` Einheiten des Blatts sind 1 em. `rand` (links und rechts je
 * Zeichen) und `wortabstand` in Einheiten des Blatts.
 *
 * In den Karten ist 1 em 32 Einheiten groß (app.css), die Zeichen stehen dort also 32/26 = rund 1,23-mal so groß wie auf dem
 * Blatt: Hannes schreibt klein, im Text wirkt es sonst verloren. Der Faktor ist fest, nicht gemessen: Wer größer schreibt,
 * bekommt eine größere Schrift.
 */
export const SCHRIFT = { em: 1000, groesse: 26, rand: 1.2, wortabstand: 8 } as const;

/** Ein Zeichen in Schrift-Einheiten: ganzzahlig, y nach oben, die Grundlinie bei 0. */
export type Glyphe = { zeichen: string; breite: number; konturen: Pt2[][] };

/**
 * So viele Ecken dürfen die Umrisse eines Zeichens zusammen höchstens haben. Ein dicht vollgekritzeltes Kästchen hat mehr, und dann
 * lehnte der Browser die ganze Schrift ab (Chromium ab etwa 13000 Ecken in einem Zeichen, ab etwa 26000 scheitert schon das Schreiben
 * der Datei). Ein Zeichen mit mehr Ecken fehlt darum in der Schrift: Nur dafür nimmt der Browser die fertige.
 */
export const MAX_ECKEN = 6000;

/** Die Vielecke eines Strichs, so breit wie auf dem Blatt: je Punkt (Füllfeder, Bleistift) oder überall gleich. */
function umriss(s: Stroke): Pt2[][] {
  if (isShape(s.tool)) return outlinePolygons(s.pts);
  const w = lineWidth(s, 0);
  return outlinePolygons(s.pts.map((p) => ({ x: p.x, y: p.y, w })));
}

/** Je geschriebenes Zeichen eine Glyphe, in der Reihenfolge von `ZEICHEN`. Ein Zeichen mit mehr als `MAX_ECKEN` Ecken fehlt. */
export function glyphenAusStrichen(striche: readonly Stroke[]): Glyphe[] {
  const k = SCHRIFT.em / SCHRIFT.groesse;
  return [...zeichenStriche(striche)].flatMap(([i, imKaestchen]) => {
    const vielecke = imKaestchen.flatMap(umriss);
    if (vielecke.reduce((ecken, vieleck) => ecken + vieleck.length, 0) > MAX_ECKEN) return [];
    const rahmen = emptyBox();
    for (const vieleck of vielecke) for (const p of vieleck) growBox(rahmen, p);
    const [minX, , maxX] = rahmen;
    const grund = grundlinieY(i);
    return [
      {
        zeichen: ZEICHEN[i],
        breite: Math.round((maxX - minX + 2 * SCHRIFT.rand) * k),
        konturen: vielecke.map((vieleck) =>
          vieleck.map((p) => ({ x: Math.round((p.x - minX + SCHRIFT.rand) * k), y: Math.round((grund - p.y) * k) })),
        ),
      },
    ];
  });
}
