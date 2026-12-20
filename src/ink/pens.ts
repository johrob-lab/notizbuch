/**
 * Das Stiftmodell: welche Stifte es gibt und wie ihre Breite entsteht. Reine Rechnung, ohne Bildschirm und ohne Datei.
 * Alle Startwerte für Breiten, Druck, Feder und Deckkraft stehen hier als benannte Konstanten.
 */

export type PenKind = 'kugel' | 'fineliner' | 'fueller' | 'bleistift' | 'textmarker';

/** Alle Stifte, die die App lesen und zeichnen kann (auch den Bleistift alter Seiten). */
export const PENS: readonly PenKind[] = ['kugel', 'fineliner', 'fueller', 'bleistift', 'textmarker'];

/** Die Stifte, die man wählen kann. Der Bleistift fehlt: Alte Bleistiftstriche bleiben sichtbar, neue entstehen nicht mehr. */
export const PEN_CHOICES: readonly PenKind[] = ['kugel', 'fineliner', 'fueller', 'textmarker'];

export const PEN_NAMES: Record<PenKind, string> = {
  kugel: 'Kugelschreiber',
  fineliner: 'Fineliner',
  fueller: 'Füllfeder',
  bleistift: 'Bleistift',
  textmarker: 'Textmarker',
};

/** Füllfeder und Bleistift haben je Punkt eine eigene Breite und werden in der Datei als Umriss geschrieben. */
export function isShape(pen: PenKind): boolean {
  return pen === 'fueller' || pen === 'bleistift';
}

/** Deckkraft des Textmarkers. Er wird mit der Mischart `multiply` gezeichnet, die Schrift darunter bleibt sichtbar. */
export const TEXTMARKER_OPACITY = 0.45;

/** Alles außer dem Textmarker ist Schrift: Die Markierung liegt immer darunter. */
export function istSchrift(s: { tool: PenKind }): boolean {
  return s.tool !== 'textmarker';
}

/** Färbt das Lasso diesen Stift um? Nur Tinte: Der Bleistift bleibt grau, und eine Markierung behält ihre Markerfarbe. */
export function laesstSichUmfaerben(tool: PenKind): boolean {
  return tool !== 'bleistift' && tool !== 'textmarker';
}

/** Erst alle Textmarker, dann der Rest, je in der alten Reihenfolge. So liegt die Markierung in Seite und Datei vor der Schrift. */
export function markerZuerst<T extends { tool: PenKind }>(strokes: readonly T[]): T[] {
  return [...strokes.filter((s) => !istSchrift(s)), ...strokes.filter(istSchrift)];
}

/** Der Fineliner ist ein Stück breiter als die Nennbreite und ändert sich nicht mit dem Druck. */
export const FINELINER_FACTOR = 1.25;

/** Unter `low` zählt der Druck als 0, ab `high` als 1, dazwischen wächst er gleichmäßig. */
export const PRESSURE_RAMP = { low: 0.1, high: 0.8 };

/** Bleistift: Faktor auf die Nennbreite bei kleinstem und größtem Druck. */
export const BLEISTIFT_PRESSURE = { min: 0.6, max: 1.4 };

/** Deckkraft des Bleistifts. */
export const BLEISTIFT_OPACITY = 0.85;

/** Federrichtung ohne Neigungswerte: oberes Ende des Stifts schräg nach rechts unten (Rechtshänder). */
export const DEFAULT_PEN_ANGLE = Math.PI / 4;

/** Gewicht des neuen Werts, wenn die Füllfeder die Stiftrichtung je Punkt glättet (so glätten die anderen Stifte den Druck). */
export const SMOOTH_NEW = 0.3;

// ---------- Füllfeder ----------

/** Die vier Regler der Füllfeder wie in GoodNotes, je von 0 bis 1 (0 bis 100 %). */
export type FuellerSettings = {
  /** Schärfe der Spitze: 0 runde Enden („Rund“), 1 spitz auslaufende Enden („Scharf“). */
  schaerfe: number;
  /** Druckempfindlichkeit: 0 der Druck wirkt nicht, 1 die Breite reicht von 0,2-fach (leicht) bis 1,8-fach (fest). */
  druck: number;
  /** Rundung der Spitze: 0 ganz flache Feder, 1 runde Spitze, die Linie ist überall gleich breit. */
  rundung: number;
  /** Strich-Stabilisierung: glättet die Orte nach der Strecke mit σ = `stabilSigmaPx(stabil)` Bildschirmpunkten (1,5 bis 12). */
  stabil: number;
};

/** Startwerte wie in GoodNotes gewohnt: Scharf, Druckempfindlichkeit 25 %, Rundung 33 %, Stabilisierung 14 %. Eingefroren: Wer sie ändern will, baut eine neue Einstellung. */
export const DEFAULT_FUELLER: Readonly<FuellerSettings> = Object.freeze({ schaerfe: 1, druck: 0.25, rundung: 0.33, stabil: 0.14 });

/** Druckfaktor 1 ± Empfindlichkeit × `PRESSURE_SPAN`: leicht dünner, fest breiter. */
export const PRESSURE_SPAN = 0.8;

/** Die ganz flache Feder (Rundung 0): Faktor quer zur Richtung, in die der Stift zeigt, und entlang dazu. */
export const FLAT_NIB = { across: 0.3, along: 1.7 };

/**
 * So weit (Bildschirmpunkte, bei Zoom 1 Seiteneinheiten, also 1,5 mm) läuft jedes Ende spitz aus, wenn das Tempo unbekannt ist.
 * Mit Tempo das `taperScale`-fache. Gemessen auf dem Glas wie die Glättung und das Tempo: Gezoomt werden die Spitzen mit der Schrift
 * kürzer, sonst würde ein schneller Strich zum Haarstrich.
 */
export const TAPER_LEN = 9;

/** Breite an der Spitze als Teil der vollen Breite, bei Schärfe 100 %. */
export const TAPER_TIP = 0.15;

/** Die Füllfeder wird nie dünner als dieser Teil der Nennbreite. */
export const FUELLER_FLOOR = 0.1;

/**
 * Die Richtung des Strichs zeigt von einem Anker zum Stift, der ihm wie an einem Seil folgt. Das Seil ist so lang
 * (Seiteneinheiten, 0,5 mm) ...
 */
export const DIR_MIN = 3;

/**
 * ... und mindestens so viele Bildschirmpunkte. So lang ist auch das Seil, an dem der gezählte Weg dem Stift folgt: Zittern
 * innerhalb des Seils zählt nicht, und ein Strich, der nie weiter vom Aufsetzpunkt wegkam, ist ein Tipp.
 */
export const DIR_MIN_PX = 4;

/**
 * Weg des Richtungsankers (Seiteneinheiten), über den die Richtung mindestens geglättet wird. Glättet die Strich-Stabilisierung über
 * eine längere Strecke (σ), dann die Richtung ebenso: So beruhigt sie auch das Flattern der Ränder, nicht nur die Linie.
 */
export const DIR_LEN = 2;

/** Weglänge (Seiteneinheiten), über die der Druck geglättet wird. Steht der Stift still, bleibt der Druck. */
export const PRESS_LEN = 1.5;

/**
 * Die Strich-Stabilisierung glättet die Orte der Füllfeder nach der Strecke, mit σ in Bildschirmpunkten: so viele bei 0 % ...
 */
export const STABIL_MIN_PX = 1.5;

/** ... und so viele bei 100 %. Dazwischen wächst σ gleichmäßig (`stabilSigmaPx`), beim Startwert 14 % sind es knapp 3. */
export const STABIL_MAX_PX = 12;

/** So viele σ weit (Strecke) reicht die Glättung zu jeder Seite. Weiter weg wäre das Gewicht unter 5 %. */
export const STABIL_REACH = 2.5;

/** Mindestabstand zweier Stiftpunkte in Bildschirmpunkten: Die Fläche gibt `minDist` = `MIN_DIST_PX` / Zoom mit. */
export const MIN_DIST_PX = 0.6;

// Tempo wie Tinte: Die Füllfeder misst das Tempo des Stifts in Bildschirmpunkten je ms. Schnelle Striche werden dünner, und ihre
// Enden laufen länger spitz aus, langsame bleiben satt und enden stumpf.

/** Bis zu diesem Tempo (Bildschirmpunkte je ms, etwa 30 mm/s auf dem Glas) ist ein Strich langsam ... */
export const V_SLOW = 0.15;

/** ... ab diesem (etwa 190 mm/s) schnell. Dazwischen gehen Breite und Spitzen weich über (`speedBlend`). */
export const V_FAST = 1.0;

/** Zeitkonstante (ms), mit der das geglättete Tempo dem gemessenen folgt: Nach 20 ms hat es knapp zwei Drittel einer Änderung. */
export const SPEED_TAU_MS = 20;

/** So viel schmaler ist ein schneller Strich: Tempofaktor 1 − `THIN_FAST`, also halb so breit wie ein langsamer. */
export const THIN_FAST = 0.5;

/** Länge der Verjüngung an einem langsamen Ende, als Vielfaches von `TAPER_LEN` (3,6 Bildschirmpunkte, bei Zoom 1 0,6 mm) ... */
export const TAPER_SLOW = 0.4;

/** ... und an einem schnellen (22,5 Bildschirmpunkte, bei Zoom 1 3,75 mm). */
export const TAPER_FAST = 2.5;

/**
 * Das Tempo beim Ansetzen braucht einen Zeitschritt, der zählt. So weit (Vielfaches von `TAPER_LEN`, auf dem Glas) wartet der Anfang
 * höchstens darauf: Kommt bis dahin keiner (alle Zeiten gleich), gilt der Anfang als langsam. So bleibt die Arbeit je Stiftbewegung
 * begrenzt, denn bis der Anfang feststeht, ist kein Punkt fest.
 */
export const START_WAIT = 5;

/** Ein Winkel als doppelter Winkel (cos 2a, sin 2a): Entgegengesetzte Richtungen sind dann gleich. */
export type Doubled = { c: number; s: number };

/** Druck 0 bis 1 auf den Bereich der Kurve: 0 bis `low`, 1 ab `high`, dazwischen linear. */
export function pressureRamp(p: number): number {
  return Math.min(1, Math.max(0, (p - PRESSURE_RAMP.low) / (PRESSURE_RAMP.high - PRESSURE_RAMP.low)));
}

/** Richtung, in die der Stift zeigt, aus den Neigungswerten. `null` ohne Neigung oder bei Werten, die keine Zahl sind. */
export function penAngle(tiltX: number, tiltY: number): number | null {
  if (!Number.isFinite(tiltX) || !Number.isFinite(tiltY)) return null;
  if (tiltX === 0 && tiltY === 0) return null;
  return Math.atan2(tiltY, tiltX);
}

export function doubled(angle: number): Doubled {
  return { c: Math.cos(2 * angle), s: Math.sin(2 * angle) };
}

/** Druckfaktor der Füllfeder: 1 bei mittlerem Druck, von 1 − 0,8 × `druck` (leicht) bis 1 + 0,8 × `druck` (fest). */
export function pressureFactor(druck: number, pressure: number): number {
  return 1 + druck * PRESSURE_SPAN * (2 * pressureRamp(pressure) - 1);
}

/** σ der Strich-Stabilisierung in Bildschirmpunkten: von `STABIL_MIN_PX` bei `stabil` 0 bis `STABIL_MAX_PX` bei 1. */
export function stabilSigmaPx(stabil: number): number {
  return STABIL_MIN_PX + (STABIL_MAX_PX - STABIL_MIN_PX) * stabil;
}

/**
 * Wie schnell ein Tempo `v` (Bildschirmpunkte je ms) zählt: 0 bis `V_SLOW`, 1 ab `V_FAST`, dazwischen weich (smoothstep). Was keine
 * Zahl ist, zählt als langsam.
 */
export function speedBlend(v: number): number {
  const x = (v - V_SLOW) / (V_FAST - V_SLOW);
  const t = x >= 1 ? 1 : x > 0 ? x : 0;
  return t * t * (3 - 2 * t);
}

/** Tempofaktor der Breite für `q` aus `speedBlend`: 1 langsam, 1 − `THIN_FAST` schnell. */
export function speedFactor(q: number): number {
  return 1 - THIN_FAST * q;
}

/** Länge der Verjüngung an einem Ende als Vielfaches von `TAPER_LEN`, für `q` aus `speedBlend`: `TAPER_SLOW` langsam bis `TAPER_FAST` schnell. */
export function taperScale(q: number): number {
  return TAPER_SLOW + (TAPER_FAST - TAPER_SLOW) * q;
}

/**
 * Federfaktor für die Strichrichtung `dir` bei der Stiftrichtung `pen` (beide als doppelter Winkel): Rundung 1 überall 1,
 * Rundung 0 entlang der Stiftrichtung `FLAT_NIB.along` und quer dazu `FLAT_NIB.across`, dazwischen gemischt. Solange die
 * Richtung nicht feststeht (`null`), ist die Feder rund. Ein kurzer Vektor (unsichere Richtung) landet in der Mitte.
 */
export function nibFactorR(rundung: number, dir: Doubled | null, pen: Doubled): number {
  if (!dir) return 1;
  const cos = Math.sqrt(Math.max(0, (1 + dir.c * pen.c + dir.s * pen.s) / 2)); // |cos| des Winkels zwischen beiden
  return rundung + (1 - rundung) * (FLAT_NIB.across + (FLAT_NIB.along - FLAT_NIB.across) * cos);
}

/**
 * Verjüngung an einem Ende: `s` ist der Weg ab diesem Ende, `len` die Länge der Verjüngung (Seiteneinheiten). Am Ende
 * 1 − `schaerfe` × (1 − `TAPER_TIP`), ab `len` 1, dazwischen wächst sie weich (quadratisch). Bei `len` ≤ 0 keine Verjüngung.
 */
export function taperFactor(schaerfe: number, s: number, len: number): number {
  if (!(len > 0)) return 1;
  const rest = 1 - Math.min(s / len, 1);
  return 1 - schaerfe * (1 - TAPER_TIP) * rest * rest;
}

/**
 * Form der Spitze für die Anzeige beim Schweben, bei mittlerem Druck: eine Ellipse, deren lange Achse quer zu der Richtung
 * steht, in die der Stift zeigt (`penAngle`, Bogenmaß). `long` ist so lang, wie die Linie entlang dieser Richtung breit wird,
 * `short` so lang wie quer dazu, `angle` ist die Richtung der langen Achse. Bei Rundung 1 ein Kreis mit Durchmesser `nomW`.
 */
export function nibShape(o: FuellerSettings, nomW: number, penAngle: number): { long: number; short: number; angle: number } {
  const r = o.rundung;
  return {
    long: nomW * (r + (1 - r) * FLAT_NIB.along),
    short: nomW * (r + (1 - r) * FLAT_NIB.across),
    angle: penAngle + Math.PI / 2,
  };
}
