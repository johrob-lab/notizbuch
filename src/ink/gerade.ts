import type { Pt2 } from './gestures';
import type { Stroke } from './types';

/** Werte für gerade Linien: Halten, ungefähr gerade, Einrasten, Punkt und Abstand zur Karte. */
export const GERADE = {
  /** So lange liegt der Stift still, bis der Strich eine Linie wird (ms). */
  haltMs: 500,
  /** Ruhig heißt höchstens so weit vom Anker (Bildschirmpunkte). */
  haltPx: 5,
  /** Kürzer als das ist nie eine Linie (Einheiten der Seite). */
  minLaenge: 30,
  /** Größter Abstand eines Punkts von der Strecke, als Anteil der Länge. */
  anteil: 0.15,
  /** Dieser Abstand ist immer erlaubt (Einheiten der Seite). */
  minAbweichung: 9,
  /** Der Weg des Strichs bis zur Spitze ist höchstens so oft so lang wie die gerade Verbindung vom Anfang zur Spitze. */
  wegFaktor: 1.25,
  /** Unter diesem Winkel zur Waagrechten oder Senkrechten rastet die Linie ein (Grad). */
  rastGrad: 5,
  /** Eine Linie unter dieser Länge wird ein Punkt am Anfang (Einheiten der Seite). */
  punktUnter: 6,
  /** So weit endet die Linie vor dem Rand einer Karte (Einheiten der Seite). */
  vorKarte: 0.5,
} as const;

/** Ein Rechteck der Seite: x, y, Breite, Höhe. */
export type Karte = readonly [x: number, y: number, w: number, h: number];

/** Abstand des Punkts `p` von der Strecke `a` bis `e`. */
function abstandZurStrecke(p: Pt2, a: Pt2, e: Pt2): number {
  const dx = e.x - a.x;
  const dy = e.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Ist der Strich ungefähr gerade? Die Länge vom Anfang `a` zur Spitze muss mindestens `minLaenge` sein, kein Punkt von `pts`
 * liegt weiter von der Strecke `a` bis `spitze` als `max(anteil × Länge, minAbweichung)`, und der Weg von `a` über alle Punkte bis
 * zur Spitze ist höchstens `wegFaktor` × Länge. Ein Punkt hinter der Spitze zählt mit seinem Abstand zur Spitze. Der Weg ist nötig,
 * weil der Abstand nur prüft, wie weit der Strich zur Seite ausweicht: Ein Wort in einem Zug, ein Zickzack oder ein Hin und Her
 * entlang einer Linie bleiben nah an der Strecke, und Schrift in einem Zug soll nie gerade werden.
 */
export function ungefaehrGerade(pts: readonly Pt2[], a: Pt2, spitze: Pt2): boolean {
  const len = Math.hypot(spitze.x - a.x, spitze.y - a.y);
  if (len < GERADE.minLaenge) return false;
  const erlaubt = Math.max(GERADE.anteil * len, GERADE.minAbweichung);
  if (!pts.every((p) => abstandZurStrecke(p, a, spitze) <= erlaubt)) return false;
  // Der Weg: von `a` zum ersten Punkt, von Punkt zu Punkt und vom letzten zur Spitze (ohne Punkte von `a` zur Spitze).
  let weg = 0;
  let vorher = a;
  for (const p of pts) {
    weg += Math.hypot(p.x - vorher.x, p.y - vorher.y);
    vorher = p;
  }
  weg += Math.hypot(spitze.x - vorher.x, spitze.y - vorher.y);
  return weg <= GERADE.wegFaktor * len;
}

/**
 * Das Ende der Linie von `a` nach `e`: Weicht die Richtung weniger als `rastGrad` Grad von der Waagrechten ab, liegt das Ende auf
 * der Waagrechten durch `a`, bei der Senkrechten entsprechend auf der Senkrechten. Sonst bleibt es `e`.
 */
export function einrasten(a: Pt2, e: Pt2): Pt2 {
  const dx = e.x - a.x;
  const dy = e.y - a.y;
  if (dx === 0 && dy === 0) return e;
  const grad = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
  if (grad < GERADE.rastGrad) return { x: e.x, y: a.y };
  if (90 - grad < GERADE.rastGrad) return { x: a.x, y: e.y };
  return e;
}

/**
 * Das Ende der Linie von `a` nach `e`, gekürzt, damit sie nie unter einer Karte liegt: Betritt die Strecke ein Rechteck (der Rand
 * gehört dazu), endet sie beim ersten Eintritt um `vorKarte` Einheiten davor. Liegt `a` selbst in einer Karte, ist es `a`.
 */
export function bisZurKarte(a: Pt2, e: Pt2, karten: readonly Karte[]): Pt2 {
  const dx = e.x - a.x;
  const dy = e.y - a.y;
  let eintritt = Infinity;
  for (const [x, y, w, h] of karten) {
    let t0 = 0;
    let t1 = 1;
    // Je Achse das Stück von t, in dem die Strecke im Streifen des Rechtecks liegt.
    for (const [p, d, lo, hi] of [[a.x, dx, x, x + w], [a.y, dy, y, y + h]] as const) {
      if (d === 0) {
        if (p < lo || p > hi) t1 = -1;
      } else {
        const u = (lo - p) / d;
        const v = (hi - p) / d;
        t0 = Math.max(t0, Math.min(u, v));
        t1 = Math.min(t1, Math.max(u, v));
      }
    }
    if (t0 <= t1 && t1 >= 0) eintritt = Math.min(eintritt, t0);
  }
  if (eintritt === Infinity) return e;
  const len = Math.hypot(dx, dy);
  const t = Math.max(0, eintritt - GERADE.vorKarte / len);
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/** Der Strich `s` als gerade Linie von `a` nach `e`: zwei Punkte mit dem `w` des Strichs. Unter `punktUnter` ein Punkt bei `a`. */
export function linie(s: Stroke, a: Pt2, e: Pt2): Stroke {
  const e2 = Math.hypot(e.x - a.x, e.y - a.y) < GERADE.punktUnter ? a : e;
  return { ...s, w: s.w, pts: [{ x: a.x, y: a.y, w: s.w }, { x: e2.x, y: e2.y, w: s.w }] };
}
