import type { AblageInhalt } from '../ink/lasso';
import { PENS } from '../ink/pens';
import { strokeColorOf, type Bestaetigung, type Pt, type Stroke } from '../ink/types';

// Das Kopierte des Lassos als JSON (Version 1) im Speicherbereich `meta`. Eine kaputte oder fremde Ablage gilt als leer.

export const ABLAGE_SCHLUESSEL = 'lassoAblage';

export function ablageText(a: AblageInhalt): string {
  return JSON.stringify({ v: 1, pfad: a.pfad, striche: a.striche, felder: a.felder, bestaetigt: a.bestaetigt });
}

const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const text = (x: unknown): x is string => typeof x === 'string';
const satz = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function punkt(x: unknown): Pt | null {
  if (!satz(x) || !zahl(x.x) || !zahl(x.y) || !zahl(x.w)) return null;
  return { x: x.x, y: x.y, w: x.w };
}

function strich(x: unknown): Stroke | null {
  if (!satz(x)) return null;
  const { id, tool, color, widthMm, t, w, pts } = x;
  if (!text(id) || id === '') return null;
  if (!text(tool) || !(PENS as readonly string[]).includes(tool)) return null;
  if (!text(color)) return null;
  if (!zahl(widthMm) || widthMm <= 0 || !zahl(t) || t < 0 || !zahl(w) || w < 0) return null;
  if (!Array.isArray(pts) || pts.length < 1) return null;
  const punkte: Pt[] = [];
  for (const p of pts) {
    const q = punkt(p);
    if (!q) return null;
    punkte.push(q);
  }
  // Die Farbe muss zum Stift passen: Markerfarbe nur am Textmarker, grau nur am Bleistift, sonst nur Tinte. Sonst gilt die Ablage als kaputt.
  const farbe = strokeColorOf(tool as Stroke['tool'], color);
  if (!farbe) return null;
  return { id, tool: tool as Stroke['tool'], color: farbe, widthMm, t, w, pts: punkte };
}

function bestaetigung(x: unknown): Bestaetigung | null {
  if (!satz(x) || !text(x.wort) || !text(x.zeile) || !Array.isArray(x.striche) || x.striche.length < 1) return null;
  if (!x.striche.every(text)) return null;
  return { wort: x.wort, zeile: x.zeile, striche: [...(x.striche as string[])] };
}

/**
 * Liest die Ablage streng: Alles, was nicht genau passt, ergibt `null`. Zurück kommen nur die bekannten Felder. Mindestens ein Strich,
 * aber keine Obergrenze: Ein großes Ausschneiden ginge sonst nach einem Neustart still verloren (der Verlauf übersteht ihn nicht).
 */
export function ablageAus(roh: string | null | undefined): AblageInhalt | null {
  if (typeof roh !== 'string' || roh === '') return null;
  let j: unknown;
  try {
    j = JSON.parse(roh);
  } catch {
    return null;
  }
  if (!satz(j) || j.v !== 1 || !text(j.pfad) || j.pfad === '') return null;
  if (!Array.isArray(j.striche) || j.striche.length < 1) return null;
  if (!Array.isArray(j.felder) || j.felder.length !== j.striche.length || !j.felder.every(text)) return null;
  if (!Array.isArray(j.bestaetigt)) return null;
  const striche: Stroke[] = [];
  const ids = new Set<string>();
  for (const s of j.striche) {
    const k = strich(s);
    if (!k || ids.has(k.id)) return null;
    ids.add(k.id);
    striche.push(k);
  }
  const bestaetigt: Bestaetigung[] = [];
  for (const b of j.bestaetigt) {
    const k = bestaetigung(b);
    if (!k) return null;
    bestaetigt.push(k);
  }
  return { pfad: j.pfad, striche, felder: [...(j.felder as string[])], bestaetigt };
}
