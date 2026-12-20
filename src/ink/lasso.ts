import type { Pt2 } from './gestures';
import { boundsOf, type Box } from './bounds';
import { densify } from './erase';
import { laesstSichUmfaerben } from './pens';
import { fmtNum, newStrokeId } from './stroke';
import { FREI, fieldIndex, storedForm } from './svg';
import { MM, PAGE_H, PAGE_W, WIDTH_MM, type Bestaetigung, type FieldBox, type InkColor, type Pt, type Stroke } from './types';
import { strichSchluessel } from '../lesen/schluessel';
import type { Rect } from '../pages/layouts';

// Reine Rechnung fürs Lasso: Auswahl in der Schlinge, Umbau der Striche (neue `id`, Zeitregel), Klemmen und Einfügen.
// Striche sind unveränderlich, jede Änderung ergibt einen neuen Strich.

/** Umbau eines Punkts: p' = o + (p - o) * k + d. */
export type Umbau = { dx: number; dy: number; k: number; ox: number; oy: number };
export const KEIN_UMBAU: Umbau = { dx: 0, dy: 0, k: 1, ox: 0, oy: 0 };
/** Verschiebt und skaliert der Umbau nichts (Versatz 0, Faktor 1)? */
export function keinUmbau(u: Umbau): boolean {
  return u.dx === 0 && u.dy === 0 && u.k === 1;
}

// Das Lasso auf dem Bildschirm, Maße in Bildschirmpunkten, gleich wie weit hineingezoomt ist.
/** So weit liegt der Rahmen der Auswahl außerhalb ihrer Striche (`auswahlBox`). Das Menü der Auswahl richtet sich nach ihm. */
export const RAHMEN_PX = 8;
/** Wie weit um die Mitte des Griffs für die Größe (untere rechte Ecke des Rahmens) er getroffen wird. Das Menü lässt die Zone frei. */
export const GRIFF_TREFFER_PX = 22;

/** Grenzen für den Größenfaktor je Zug. */
export const FAKTOR = { min: 0.25, max: 4 } as const;
export const LASSO_HINWEIS = {
  karte: 'Unter einer Karte ist kein Platz für Schrift.',
  keinPlatz: 'Hier ist kein Platz für die Schrift.',
  kopiert: 'Kopiert',
} as const;

export type Felder = readonly Pick<FieldBox, 'id' | 'rect'>[];
export type AblageInhalt = { pfad: string; striche: Stroke[]; felder: string[]; bestaetigt: Bestaetigung[] };
/**
 * Der Strich, aus dem ein neuer Strich entstand: seine Id, seine Zeit und der Pfad seiner Seite. `neuT` ist die Zeit des neuen Strichs:
 * Mit ihr sperrt der Mitleser alte Schrift auch auf einer Seite, die nie bei ihm angemeldet war (Sperren- und Tabellenseiten).
 */
export type Herkunft = { id: string; t: number; pfad: string; neuT: number };
/**
 * Was das Lasso dem Mitlesen meldet: `ids` ordnet alten Strichen ihre neuen zu (beim Einfügen leer: Kopien bekommen keine Lesungen),
 * `umbau` sagt, wohin sie kamen. `herkunft` nennt für jeden neuen Strich, dessen Zeit sich gegenüber seinem Quellstrich geändert hat
 * (Schlüssel: die neue Id), den Quellstrich (`herkunftVon`). So bleibt alte Schrift auch am neuen Ort gesperrt.
 */
export type Umzug = { ids: ReadonlyMap<string, string>; umbau: Umbau; herkunft?: ReadonlyMap<string, Herkunft> };

type Optionen = { umbau: Umbau; farbe?: InkColor; felder: Felder; jetzt: number; neueId?: (t: number) => string };

/** Gerade-ungerade-Regel mit Strahl nach rechts. Die Schlinge gilt als geschlossen. */
export function imLasso(p: Pt2, schlinge: readonly Pt2[]): boolean {
  let drin = false;
  for (let i = 0, j = schlinge.length - 1; i < schlinge.length; j = i++) {
    const a = schlinge[i];
    const b = schlinge[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) drin = !drin;
  }
  return drin;
}

function flaeche(schlinge: readonly Pt2[]): number {
  let s = 0;
  for (let i = 0, j = schlinge.length - 1; i < schlinge.length; j = i++) s += schlinge[j].x * schlinge[i].y - schlinge[i].x * schlinge[j].y;
  return Math.abs(s) / 2;
}

/** Ids der Striche, von denen mehr als die Hälfte (nach Abtastung alle 2 Einheiten) in der Schlinge liegt, in Reihenfolge von `striche`. */
export function auswahlIn(striche: readonly Stroke[], schlinge: readonly Pt2[]): string[] {
  if (schlinge.length < 3 || flaeche(schlinge) < 1) return [];
  const out: string[] = [];
  for (const s of striche) {
    if (!s.pts.length) continue;
    const punkte = densify(s.pts, 2);
    let drin = 0;
    for (const p of punkte) if (imLasso(p, schlinge)) drin++;
    if (drin * 2 > punkte.length) out.push(s.id);
  }
  return out;
}

/** Rahmen um alle Striche, je um die halbe Linienbreite vergrößert. */
export function auswahlBox(striche: readonly Stroke[]): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of striche) {
    const b = boundsOf(s);
    const h = Math.max(b.maxW, s.w) / 2;
    box[0] = Math.min(box[0], b.box[0] - h);
    box[1] = Math.min(box[1], b.box[1] - h);
    box[2] = Math.max(box[2], b.box[2] + h);
    box[3] = Math.max(box[3], b.box[3] + h);
  }
  return box;
}

export function umbauPunkt(p: Pt2, u: Umbau): Pt2 {
  return { x: u.ox + (p.x - u.ox) * u.k + u.dx, y: u.oy + (p.y - u.oy) * u.k + u.dy };
}

export function umbauBox(b: Box, u: Umbau): Box {
  const a = umbauPunkt({ x: b[0], y: b[1] }, u);
  const c = umbauPunkt({ x: b[2], y: b[3] }, u);
  return [a.x, a.y, c.x, c.y];
}

export function umbauRect(r: Rect, u: Umbau): Rect {
  const a = umbauPunkt({ x: r[0], y: r[1] }, u);
  return [a.x, a.y, r[2] * u.k, r[3] * u.k];
}

/** Feld, in dem die Punkte liegen, sonst „frei“. */
export function feldVon(felder: Felder, pts: readonly Pt[]): string {
  const i = fieldIndex(felder, pts);
  return i < 0 ? FREI : felder[i].id;
}

/**
 * Baut die Striche um. `behalten[i]` sagt, ob Strich i seine Zeit behält. Die übrigen bekommen `jetzt` plus 1 ms je Strich in der
 * Reihenfolge ihrer alten Zeiten. Jeder neue Strich kommt gleich in der Genauigkeit der Datei (`storedForm`, wie ein fertiger Strich des
 * Stifts): Was nach dem Umfärben, Verschieben, Vergrößern oder Einfügen zu sehen ist, ist genau das, was nach dem Neuladen zu sehen ist.
 * Auch das Feld für die Zeitregel gilt nach diesen Punkten, wie beim Speichern. Mit `farbe` wird umgefärbt, was sich umfärben lässt
 * (`laesstSichUmfaerben`): Bleistift und Textmarker behalten ihre Farbe.
 */
function bauen(quelle: readonly Stroke[], o: Optionen, behalten: (i: number, neuePts: Pt[]) => boolean): { striche: Stroke[]; ids: Map<string, string> } {
  const u = o.umbau;
  const neu = quelle.map((s) => {
    // Breiter wird ein Strich nur beim Vergrößern. Beim Verkleinern wird er nicht dünner als die feinste Breite der Leiste, und
    // einer, der schon dünner ist, bleibt, wie er ist.
    const kb = s.w > 0 ? Math.max(u.k, Math.min(1, (WIDTH_MM.fein * MM) / s.w)) : u.k;
    const form = storedForm({ ...s, w: s.w * kb, pts: s.pts.map((p) => ({ ...umbauPunkt(p, u), w: p.w * kb })) });
    return { s, form };
  });
  const zeiten = new Map<number, number>();
  neu
    .map((e, i) => ({ i, t: e.s.t }))
    .filter(({ i }) => !behalten(i, neu[i].form.pts))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .forEach(({ i }, rang) => zeiten.set(i, o.jetzt + rang));
  const id = o.neueId ?? newStrokeId;
  const ids = new Map<string, string>();
  const striche = neu.map(({ s, form }, i) => {
    const t = zeiten.get(i) ?? s.t;
    const nid = id(t);
    ids.set(s.id, nid);
    return {
      ...form,
      id: nid,
      t,
      color: o.farbe && laesstSichUmfaerben(s.tool) ? o.farbe : s.color,
      // Auch die Nennbreite so, wie die Datei sie schreibt (eine Nachkommastelle), und nie unter der feinsten Breite.
      widthMm: Math.max(Number(fmtNum(s.widthMm * u.k)), WIDTH_MM.fein),
    };
  });
  return { striche, ids };
}

/**
 * Neue Striche für die Auswahl: neue `id`, Zeitregel (Zeit bleibt, solange der Strich im selben Feld liegt), in der Genauigkeit der
 * Datei (siehe `bauen`).
 */
export function umbauen(auswahl: readonly Stroke[], o: Optionen): { striche: Stroke[]; ids: Map<string, string> } {
  return bauen(auswahl, o, (i, pts) => feldVon(o.felder, auswahl[i].pts) === feldVon(o.felder, pts));
}

/** Versatz, der den Rahmen auf der Seite hält. Ein Rahmen, der schon über den Rand ragt, wird nicht hineingeschoben, nur nicht weiter hinaus. */
export function klemmeVersatz(box: Box, dx: number, dy: number): { dx: number; dy: number } {
  const k = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  return {
    dx: k(dx, Math.min(0, -box[0]), Math.max(0, PAGE_W - box[2])),
    dy: k(dy, Math.min(0, -box[1]), Math.max(0, PAGE_H - box[3])),
  };
}

/**
 * Faktor zwischen `FAKTOR.min` und `FAKTOR.max`, bei dem der Rahmen (um die obere linke Ecke) nicht über die Seite wächst. Ein Rahmen,
 * der schon über den Rand ragt, wächst nicht weiter hinaus, wird aber auch nicht von selbst kleiner (wie bei `klemmeVersatz`).
 */
export function klemmeFaktor(box: Box, k: number): number {
  let f = Math.min(Math.max(k, FAKTOR.min), FAKTOR.max);
  const w = box[2] - box[0];
  const h = box[3] - box[1];
  if (w > 0) f = Math.min(f, Math.max(1, (PAGE_W - box[0]) / w));
  if (h > 0) f = Math.min(f, Math.max(1, (PAGE_H - box[1]) / h));
  return Math.max(f, FAKTOR.min);
}

/** Wahr, wenn kein Punkt der Striche in einem der Rechtecke liegt (Ränder zählen mit). */
export function freiVonKarten(striche: readonly Stroke[], noInk: readonly (readonly [number, number, number, number])[]): boolean {
  return !striche.some((s) => s.pts.some((p) => noInk.some(([x, y, w, h]) => p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h)));
}

/** Das Kopierte mit Seitenpfad, dem Feld je Strich und den Bestätigungen, deren Striche alle dabei sind. */
export function ablageVon(auswahl: readonly Stroke[], o: { pfad: string; felder: Felder; bestaetigt: readonly Bestaetigung[] }): AblageInhalt {
  const dabei = new Set(auswahl.map((s) => s.id));
  return {
    pfad: o.pfad,
    striche: [...auswahl],
    felder: auswahl.map((s) => feldVon(o.felder, s.pts)),
    bestaetigt: o.bestaetigt.filter((b) => b.striche.every((id) => dabei.has(id))),
  };
}

/** Umbau, der die Mitte des Rahmens auf `mitte` legt und ihn auf die Seite zurückrückt (zu groß: linker und oberer Rand gelten). */
export function einfuegeUmbau(box: Box, mitte: Pt2): Umbau {
  const w = box[2] - box[0];
  const h = box[3] - box[1];
  const x0 = mitte.x - w / 2;
  const y0 = mitte.y - h / 2;
  const x = Math.max(0, Math.min(x0, PAGE_W - w));
  const y = Math.max(0, Math.min(y0, PAGE_H - h));
  return { dx: x - box[0], dy: y - box[1], k: 1, ox: 0, oy: 0 };
}

/** Kopien aus der Ablage mit neuen Ids. Die Zeit bleibt nur auf derselben Seite im selben Feld. */
export function kopienAus(a: AblageInhalt, o: { umbau: Umbau; pfad: string; felder: Felder; jetzt: number; neueId?: (t: number) => string }): { striche: Stroke[]; ids: Map<string, string> } {
  return bauen(a.striche, o, (i, pts) => o.pfad === a.pfad && feldVon(o.felder, pts) === a.felder[i]);
}

/**
 * Die Herkunft der neuen Striche (`Umzug.herkunft`): Für jeden Strich aus `neu`, dessen Zeit nicht mehr die seines Quellstrichs `alt[i]`
 * ist, dessen Id, Zeit und den Pfad `pfad` seiner Seite, dazu die neue Zeit. Wer die Zeit behielt, fehlt.
 */
export function herkunftVon(alt: readonly Stroke[], neu: readonly Stroke[], pfad: string): Map<string, Herkunft> {
  const m = new Map<string, Herkunft>();
  neu.forEach((s, i) => {
    if (s.t !== alt[i].t) m.set(s.id, { id: alt[i].id, t: alt[i].t, pfad, neuT: s.t });
  });
  return m;
}

/** Nur Wörter, deren Striche alle umgezogen sind, mit den neuen Ids. */
export function bestaetigungenUmziehen(liste: readonly Bestaetigung[], ids: ReadonlyMap<string, string>): Bestaetigung[] {
  return liste.filter((b) => b.striche.every((id) => ids.has(id))).map((b) => ({ ...b, striche: b.striche.map((id) => ids.get(id) as string) }));
}

/**
 * Die Bestätigungen, die nach dem Umfärben mit den neuen Ids dazukommen. `ids` ordnet nur den umgefärbten Strichen ihre neuen zu,
 * `seite` sind die Striche der Seite davor. Dazu kommt jedes Wort mit einem umgefärbten Strich, dessen Striche alle auf der Seite sind:
 * Umfärben lässt jeden Strich an seinem Ort, so bleibt es dasselbe Wort, auch wenn ein Teil die Farbe schon hatte oder nicht ausgewählt
 * war. Die Liste zieht mit allen Strichen der Seite um, die übrigen zeigen auf sich selbst.
 */
export function bestaetigungenUmfaerben(liste: readonly Bestaetigung[], ids: ReadonlyMap<string, string>, seite: readonly Stroke[]): Bestaetigung[] {
  const alle = new Map(seite.map((s) => [s.id, ids.get(s.id) ?? s.id]));
  return bestaetigungenUmziehen(liste.filter((b) => b.striche.some((id) => ids.has(id))), alle);
}

/** Schlüssel mit den neuen Ids, `null`, wenn eine Id nicht umgezogen ist. */
export function schluesselUmziehen(schluessel: string, ids: ReadonlyMap<string, string>): string | null {
  const neu: string[] = [];
  for (const id of schluessel.split(' ')) {
    const n = ids.get(id);
    if (n === undefined) return null;
    neu.push(n);
  }
  return strichSchluessel(neu);
}
