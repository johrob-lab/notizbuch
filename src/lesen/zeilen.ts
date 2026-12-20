import { istSchrift } from '../ink/pens';
import { fieldIndex } from '../ink/svg';
import { MM, type Stroke } from '../ink/types';
import { linienVon, type Layout, type Linien, type Rect } from '../pages/layouts';

// Aus den Strichen einer Seite die Zeilen und Wörter finden. Reine Rechnung ohne DOM, Netz und Speicher. Orte in Seiteneinheiten.

/** Ein Feld, in dem mitgelesen wird, samt seinen Linien (`null` ohne Linien). */
export type LeseFeld = { id: string; rect: Rect; label: string; linien: Linien | null };
/** Ein Wort: die Striche und ihr Rahmen. */
export type Wort = { striche: string[]; box: Rect };
/** Eine Zeile: das Feld, die `id`s ihrer Striche (in der Reihenfolge der Seite), ihr Rahmen und ihre Wörter. */
export type Zeile = { feld: string; striche: string[]; box: Rect; woerter: Wort[] };

/** Feste Werte der Zeilenfindung. Längen als Vielfache des Zeilenabstands des Feldes. */
export const ZEILEN = {
  /** Der Anteil der Strichhöhe von oben, an dem das Band eines Strichs gemessen wird (Unterlängen ragen nach unten). */
  bandPunkt: 0.4,
  /** Eine Lücke größer als das hier beginnt ein neues Wort. */
  wortLuecke: 0.3,
  /** Ein Strich höher als das hier ist eine Zeichnung. */
  zeichnung: 2,
  /** Eine Zeile nur aus Strichen flacher als das hier ist keine Schrift (Unterstreichung, Trennstrich). */
  flach: 0.15,
  /** Abstand in Feldern ohne Linien. */
  blankoAbstand: 7 * MM,
  /** Ein Strich schmaler und niedriger als das hier ist ein Komma oder Punkt: Er gehört zur Zeile darüber oder fällt weg. */
  klein: 2.5 * MM,
};

/** Die Felder des Layouts mit ihren Linien, in der Reihenfolge des Layouts. */
export function leseFelder(l: Layout): LeseFeld[] {
  return l.fields.map((f) => ({ id: f.id, rect: f.rect, label: f.label, linien: linienVon(f) }));
}

/** Rahmen der Punkte eines Strichs, an jeder Seite um die halbe Breite `w` erweitert. */
export function strichBox(s: Stroke): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of s.pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  const h = s.w / 2;
  return [x0 - h, y0 - h, x1 - x0 + s.w, y1 - y0 + s.w];
}

const abstandVon = (f: LeseFeld): number => f.linien?.abstand ?? ZEILEN.blankoAbstand;

/** Die Zeilennummer eines Rahmens in einem linierten Feld. Negativ heißt über der ersten Linie (Kopfzeile der Wochentage). */
function bandVon(box: Rect, l: Linien): number {
  return Math.floor((box[1] + ZEILEN.bandPunkt * box[3] - l.start) / l.abstand);
}

/** Der kleinste Rahmen um alle Rahmen. */
export function vereinigt(boxen: readonly Rect[]): Rect {
  const x0 = Math.min(...boxen.map((b) => b[0]));
  const y0 = Math.min(...boxen.map((b) => b[1]));
  const x1 = Math.max(...boxen.map((b) => b[0] + b[2]));
  const y1 = Math.max(...boxen.map((b) => b[1] + b[3]));
  return [x0, y0, x1 - x0, y1 - y0];
}

/** Ein Strich im Feld: sein Rahmen und seine Stelle in der Liste der Seite. */
type Eintrag = { id: string; box: Rect };

/**
 * Das Feld und den Rahmen eines Strichs, oder `null` ohne Punkte, außerhalb der Felder, bei einer Zeichnung und beim Textmarker: Eine
 * Markierung ist keine Schrift und geht nie an Claude.
 */
function zuordnen(s: Stroke, felder: readonly LeseFeld[]): { index: number; box: Rect } | null {
  if (!s.pts.length || !istSchrift(s)) return null;
  const index = fieldIndex(felder, s.pts);
  if (index < 0) return null;
  const box = strichBox(s);
  if (box[3] > ZEILEN.zeichnung * abstandVon(felder[index])) return null;
  return { index, box };
}

/** Gruppen von Einträgen in einem Feld ohne Linien: Höhenbereiche, die sich um mindestens die Hälfte des kleineren überlappen. */
function gruppenOhneLinien(eintraege: readonly Eintrag[]): Eintrag[][] {
  const eltern = eintraege.map((_, i) => i);
  const wurzel = (i: number): number => (eltern[i] === i ? i : (eltern[i] = wurzel(eltern[i])));
  for (let i = 0; i < eintraege.length; i++) {
    for (let j = i + 1; j < eintraege.length; j++) {
      const a = eintraege[i].box;
      const b = eintraege[j].box;
      const ueber = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
      if (ueber >= Math.min(a[3], b[3]) / 2) eltern[wurzel(i)] = wurzel(j);
    }
  }
  const gruppen = new Map<number, Eintrag[]>();
  eintraege.forEach((e, i) => {
    const w = wurzel(i);
    gruppen.set(w, [...(gruppen.get(w) ?? []), e]);
  });
  return [...gruppen.values()];
}

/**
 * Gruppen, die nur aus einem kleinen Rahmen bestehen (schmaler und niedriger als `ZEILEN.klein`, wie ein Komma unter der Grundlinie),
 * kommen zur nächsten anderen Gruppe darüber (größte Oberkante kleiner als ihre), wenn ihre Oberkante höchstens einen halben
 * Abstand unter deren Unterkante liegt. Sonst fallen sie weg.
 */
function kleineZuordnen(gruppen: Eintrag[][], abstand: number): Eintrag[][] {
  const rahmen = gruppen.map((g) => vereinigt(g.map((e) => e.box)));
  const klein = rahmen.map((b) => b[2] < ZEILEN.klein && b[3] < ZEILEN.klein);
  const ergebnis = gruppen.map((g) => [...g]);
  const weg = new Set<number>();
  gruppen.forEach((_, i) => {
    if (!klein[i]) return;
    weg.add(i);
    let ziel = -1;
    gruppen.forEach((__, j) => {
      if (j === i || klein[j] || rahmen[j][1] >= rahmen[i][1]) return;
      if (ziel < 0 || rahmen[j][1] > rahmen[ziel][1]) ziel = j;
    });
    if (ziel >= 0 && rahmen[i][1] - (rahmen[ziel][1] + rahmen[ziel][3]) <= 0.5 * abstand) ergebnis[ziel].push(...gruppen[i]);
  });
  return ergebnis.filter((_, i) => !weg.has(i));
}

/** Die Wörter einer Zeile: waagrechte Bereiche von links nach rechts, überlappende verbunden, bei einer großen Lücke ein neues Wort. */
function woerterVon(eintraege: readonly Eintrag[], abstand: number): Wort[] {
  const sortiert = [...eintraege].sort((a, b) => a.box[0] - b.box[0]);
  const gruppen: { eintraege: Eintrag[]; rechts: number }[] = [];
  for (const e of sortiert) {
    const letzte = gruppen[gruppen.length - 1];
    if (letzte && e.box[0] - letzte.rechts <= ZEILEN.wortLuecke * abstand) {
      letzte.eintraege.push(e);
      letzte.rechts = Math.max(letzte.rechts, e.box[0] + e.box[2]);
    } else {
      gruppen.push({ eintraege: [e], rechts: e.box[0] + e.box[2] });
    }
  }
  return gruppen.map((g) => ({ striche: g.eintraege.map((e) => e.id), box: vereinigt(g.eintraege.map((e) => e.box)) }));
}

/**
 * Die Zeilen einer Seite. Ein Strich gehört zum Feld nach derselben Regel wie beim Speichern, Striche außerhalb der Felder,
 * Zeichnungen und Textmarker fallen weg (so steht eine Markierung auch nie im Bild einer Zeile). In linierten Feldern bestimmt die
 * Linie die Zeile, ohne Linien die Überlappung der Höhen. Reihenfolge: Felder wie im Layout, darin Zeilen von oben nach unten, Wörter
 * von links nach rechts.
 */
export function zeilenVon(strokes: readonly Stroke[], felder: readonly LeseFeld[]): Zeile[] {
  const jeFeld: Eintrag[][] = felder.map(() => []);
  for (const s of strokes) {
    const z = zuordnen(s, felder);
    if (z) jeFeld[z.index].push({ id: s.id, box: z.box });
  }
  const aus: Zeile[] = [];
  felder.forEach((feld, i) => {
    const abstand = abstandVon(feld);
    let gruppen: Eintrag[][];
    if (feld.linien) {
      const baender = new Map<number, Eintrag[]>();
      for (const e of jeFeld[i]) {
        const b = bandVon(e.box, feld.linien);
        baender.set(b, [...(baender.get(b) ?? []), e]);
      }
      gruppen = [...baender.values()];
    } else {
      gruppen = gruppenOhneLinien(jeFeld[i]);
    }
    // Die Striche einer Zeile bleiben in der Reihenfolge der Seite, auch die dazugekommenen kleinen.
    const stelle = new Map(jeFeld[i].map((e, n) => [e.id, n]));
    gruppen = kleineZuordnen(gruppen, abstand).map((g) => g.sort((a, b) => stelle.get(a.id)! - stelle.get(b.id)!));
    const zeilen = gruppen
      // Nur flache Striche (Unterstreichung, Trennstrich) sind keine Schrift.
      .filter((g) => g.some((e) => e.box[3] >= ZEILEN.flach * abstand))
      .map((g): Zeile & { oben: number } => {
        const box = vereinigt(g.map((e) => e.box));
        return { feld: feld.id, striche: g.map((e) => e.id), box, woerter: woerterVon(g, abstand), oben: box[1] };
      })
      .sort((a, b) => a.oben - b.oben);
    for (const { oben: _oben, ...z } of zeilen) aus.push(z);
  });
  return aus;
}

/**
 * Der Zeitplan-Schlüssel eines Strichs: `<feld>#<band>` in linierten Feldern, `<feld>` ohne Linien. Striche, die zur selben
 * Zeile gehören können, haben denselben Schlüssel. `null` außerhalb der Felder, bei einer Zeichnung und beim Textmarker.
 */
export function zeitplanSchluessel(s: Stroke, felder: readonly LeseFeld[]): string | null {
  const z = zuordnen(s, felder);
  if (!z) return null;
  const feld = felder[z.index];
  return feld.linien ? `${feld.id}#${bandVon(z.box, feld.linien)}` : feld.id;
}
