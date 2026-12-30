import type { Day } from '../lib/dates';
import type { PenKind } from './pens';

/** Seiteneinheiten je Millimeter. */
export const MM = 6;
/** Größe einer Seite in Seiteneinheiten. */
export const PAGE_W = 1192;
export const PAGE_H = 1590;
/** Farbe des Papiers. */
export const PAPER = '#fffefa';

export type InkColor = 'schwarz' | 'blau' | 'rot' | 'gruen';

/** Die Farben, die man wählen kann. */
export const PALETTE: readonly InkColor[] = ['schwarz', 'blau', 'rot', 'gruen'];

/** Die Farben des Textmarkers (eigene Farbwahl, nicht die der Tinte). */
export type MarkerColor = 'gelb' | 'hellgruen' | 'rosa' | 'orange';

/** Die Markerfarben in der Reihenfolge der Farbwahl. */
export const MARKER_COLORS: readonly MarkerColor[] = ['gelb', 'hellgruen', 'rosa', 'orange'];

/** Farbwerte des Textmarkers. Gezeichnet werden sie mit Deckkraft 0,45 und der Mischart `multiply` (`TEXTMARKER_OPACITY`). */
export const MARKER: Record<MarkerColor, string> = {
  gelb: '#ffe24a',
  hellgruen: '#7ee07a',
  rosa: '#ff8fc4',
  orange: '#ff9a3c',
};

/** Breiten des Textmarkers. */
export type MarkerWidth = 'schmal' | 'mittel' | 'breit';

/** Nennbreiten des Textmarkers in Millimetern. */
export const MARKER_WIDTH_MM: Record<MarkerWidth, number> = { schmal: 3, mittel: 4.5, breit: 6 };

/** Die Farbe eines Strichs: eine der gewählten Farben, `grau` beim Bleistift (nicht in der Farbwahl) oder eine Markerfarbe beim Textmarker. */
export type StrokeColor = InkColor | 'grau' | MarkerColor;

/** Farbwerte der Tinte. Rot heißt „offen“, grün „erledigt“. */
export const INK: Record<InkColor | 'grau', string> = {
  schwarz: '#1c1f26',
  blau: '#1f4fa3',
  rot: '#c62828',
  gruen: '#2e7d32',
  grau: '#4a4e55',
};

/** Der Farbwert eines Strichs, gleich ob Tinte, Bleistiftgrau oder Marker. */
export function hexOf(c: StrokeColor): string {
  return Object.prototype.hasOwnProperty.call(MARKER, c) ? MARKER[c as MarkerColor] : INK[c as InkColor | 'grau'];
}

/**
 * Die Farbe `farbe`, wenn sie zum Stift passt, sonst `null`: Der Textmarker hat nur Markerfarben, der Bleistift nur `grau`, alle
 * anderen Stifte nur Tintenfarben.
 */
export function strokeColorOf(tool: PenKind, farbe: string): StrokeColor | null {
  const has = (o: object) => Object.prototype.hasOwnProperty.call(o, farbe);
  if (tool === 'textmarker') return has(MARKER) ? (farbe as MarkerColor) : null;
  if (tool === 'bleistift') return farbe === 'grau' ? 'grau' : null;
  return PALETTE.includes(farbe as InkColor) ? (farbe as InkColor) : null;
}

export type WidthName = 'fein' | 'mittel' | 'breit';

/** Nennbreiten der Striche in Millimetern. */
export const WIDTH_MM: Record<WidthName, number> = { fein: 0.1, mittel: 0.2, breit: 0.4 };

/** Glättung als σ des Gauß-Fensters, gemessen in Punkten. 0 heißt: nicht glätten. */
export const SMOOTHING = { aus: 0, leicht: 1.0, mittel: 1.6, stark: 2.4 };

/** Ein Punkt eines Strichs in Seiteneinheiten. `w` ist die Breite des Strichs an dieser Stelle. */
export type Pt = { x: number; y: number; w: number };

export type Stroke = {
  /** Eindeutig über alle Geräte, beim Zusammenführen zweier Fassungen einer Seite zählt allein die `id`. */
  id: string;
  tool: PenKind;
  color: StrokeColor;
  /** Nennbreite in Millimetern. */
  widthMm: number;
  /** Beginn des Strichs in Millisekunden seit 1970. */
  t: number;
  /** Mittlere Breite des Strichs in Seiteneinheiten. So breit wird er gezeichnet. */
  w: number;
  pts: Pt[];
};

export type PageKind = 'tag' | 'woche' | 'monat' | 'besprechung' | 'sperren' | 'handschrift';

/**
 * Ein Wort, das die Schreiberin bestätigt hat, nachdem Claude es unsicher gelesen hatte. `wort` ist die bestätigte Lesung,
 * `zeile` die Zeile, in der es stand, `striche` die `id`s der Striche des Wortes. Sie zählt nur, solange alle diese Striche
 * auf der Seite sind: Wer ein Wort radiert oder umschreibt, hebt die Bestätigung damit auf.
 */
export type Bestaetigung = { wort: string; zeile: string; striche: string[] };

export type Page = {
  kind: PageKind;
  /** Tag `2026-10-29`, Woche `2026-W44`, Monat `2026-10`; bei einer Besprechung ein beliebiger Schlüssel. */
  key: string;
  /** Zusatzangaben der Seite, bei Besprechungen Thema, Datum, Zeit, Ort, Projekt und Seitennummer. */
  meta: Record<string, string>;
  strokes: Stroke[];
  /** Bestätigte Wörter, nur wenn es welche gibt. Die Seitendatei hält sie in einem `<metadata>`-Block. */
  bestaetigt?: Bestaetigung[];
};

/** Ein Feld der Seite. `rect` ist `[x, y, Breite, Höhe]` in Seiteneinheiten. */
export type FieldBox = { id: string; rect: [number, number, number, number]; datum: Day };
