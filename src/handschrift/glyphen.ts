import { emptyBox, growBox, lineWidth } from '../ink/bounds';
import type { Pt2 } from '../ink/gestures';
import { outlinePolygons } from '../ink/outline';
import { isShape } from '../ink/pens';
import type { Stroke } from '../ink/types';
import { ZEICHEN, grundlinieY, zeichenStriche } from '../pages/handschrift';

// Aus den Strichen des Alphabet-Blatts werden die Umrisse der Zeichen. Reine Rechnung ohne DOM und ohne opentype.js.

/**
 * Maße der Schrift: `em` Schrift-Einheiten je em, `groesse` Seiteneinheiten sind 1 em. `rand` (links und rechts je
 * Zeichen) und `wortabstand` in Seiteneinheiten.
 */
export const SCHRIFT = { em: 1000, groesse: 32, rand: 3, wortabstand: 15 } as const;

/** Ein Zeichen in Schrift-Einheiten: ganzzahlig, y nach oben, die Grundlinie bei 0. */
export type Glyphe = { zeichen: string; breite: number; konturen: Pt2[][] };

/** Die Vielecke eines Strichs, so breit wie auf dem Blatt: je Punkt (Füllfeder, Bleistift) oder überall gleich. */
function umriss(s: Stroke): Pt2[][] {
  if (isShape(s.tool)) return outlinePolygons(s.pts);
  const w = lineWidth(s, 0);
  return outlinePolygons(s.pts.map((p) => ({ x: p.x, y: p.y, w })));
}

/** Je geschriebenes Zeichen eine Glyphe, in der Reihenfolge von `ZEICHEN`. */
export function glyphenAusStrichen(striche: readonly Stroke[]): Glyphe[] {
  const k = SCHRIFT.em / SCHRIFT.groesse;
  return [...zeichenStriche(striche)].map(([i, imKaestchen]) => {
    const vielecke = imKaestchen.flatMap(umriss);
    const rahmen = emptyBox();
    for (const vieleck of vielecke) for (const p of vieleck) growBox(rahmen, p);
    const [minX, , maxX] = rahmen;
    const grund = grundlinieY(i);
    return {
      zeichen: ZEICHEN[i],
      breite: Math.round((maxX - minX + 2 * SCHRIFT.rand) * k),
      konturen: vielecke.map((vieleck) =>
        vieleck.map((p) => ({ x: Math.round((p.x - minX + SCHRIFT.rand) * k), y: Math.round((grund - p.y) * k) })),
      ),
    };
  });
}
