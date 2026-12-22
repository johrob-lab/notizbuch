import { fieldIndex } from '../ink/svg';
import { istSchrift } from '../ink/pens';
import type { Stroke } from '../ink/types';
import type { Rect } from './layouts';

// Das Alphabet-Blatt „Eigene Handschrift“: ein Kästchen je Zeichen. Aus den Strichen in den Kästchen entsteht die
// eigene Schrift. Reine Rechnung ohne DOM.

/** Die Zeichen des Blatts in der Reihenfolge der Kästchen. */
export const ZEICHEN: readonly string[] = Array.from(
  'abcdefghijklmnopqrstuvwxyzäöüßABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜ0123456789.,:;!?-\'()/„“&+%€@=§',
);

/** Geometrie des Blatts (Seiteneinheiten). `obereLinie` und `grundlinie` zählen vom oberen Rand des Kästchens. */
export const BLATT = { links: 92, oben: 144, breite: 84, hoehe: 126, spalten: 12, reihen: 8, obereLinie: 42, grundlinie: 84 } as const;

/** Das Kästchen des Zeichens `ZEICHEN[i]`. */
export function kaestchen(i: number): Rect {
  const { links, oben, breite, hoehe, spalten } = BLATT;
  return [links + (i % spalten) * breite, oben + Math.floor(i / spalten) * hoehe, breite, hoehe];
}

export function kaestchenId(i: number): string {
  return `zeichen-${i}`;
}

/** Die Höhe der Grundlinie im Kästchen `i`. */
export function grundlinieY(i: number): number {
  return kaestchen(i)[1] + BLATT.grundlinie;
}

const FELDER = ZEICHEN.map((_, i) => ({ id: kaestchenId(i), rect: kaestchen(i) }));

/**
 * Die Schrift je Kästchen: Index in `ZEICHEN` → Striche darin, die Schlüssel aufsteigend. Ein Strich gehört wie bei den
 * Feldern in das Kästchen mit der Mitte seines Rahmens. Textmarker, Striche ohne Punkte und außerhalb zählen nicht.
 */
export function zeichenStriche(striche: readonly Stroke[]): Map<number, Stroke[]> {
  const je = new Map<number, Stroke[]>();
  for (const s of striche) {
    if (!s.pts.length || !istSchrift(s)) continue;
    const i = fieldIndex(FELDER, s.pts);
    if (i < 0) continue;
    const liste = je.get(i);
    if (liste) liste.push(s);
    else je.set(i, [s]);
  }
  return new Map([...je].sort(([a], [b]) => a - b));
}

/** Wie viele Zeichen auf dem Blatt geschrieben sind. */
export function anzahlZeichen(striche: readonly Stroke[]): number {
  return zeichenStriche(striche).size;
}

/** Rahmen der Vorschau unter den Kästchen und der Platz für den Probesatz darin. */
export const VORSCHAU_RAHMEN: Rect = [92, 1176, 1008, 230];
export const VORSCHAU_TEXT: Rect = [112, 1226, 968, 168];
export const VORSCHAU_SATZ = 'Übergabe prüfen: Bericht an Firma Muster, Dienstag 14:30 (Raum 2)!';
