import { addDays, formatDayLong, isoWeekKey, monthGrid, monthKey, MONTHS, type Day } from '../lib/dates';
import { holidaysAT } from '../lib/holidays';
import type { Rect } from './layouts';

// Geometrie der beiden Jahresseiten: Jahresplaner (12 Monate) und Jahresübersicht je Halbjahr. Alles reine Rechnung
// in Seiteneinheiten, damit Zeichnung und Links dieselben Rechtecke benutzen und nicht auseinanderlaufen.

export type Haelfte = 1 | 2;

/** `2027-1` ist Jänner bis Juni 2027, `2027-2` Juli bis Dezember. Alles andere ist `null`. */
export function parseHalbjahr(key: string): { jahr: number; haelfte: Haelfte } | null {
  const match = /^([1-9]\d{3})-([12])$/.exec(key);
  return match ? { jahr: Number(match[1]), haelfte: match[2] === '1' ? 1 : 2 } : null;
}

/** Die sechs Monate (1 bis 12) eines Halbjahres. */
export function halbjahrMonate(h: Haelfte): number[] {
  return Array.from({ length: 6 }, (_, i) => (h - 1) * 6 + i + 1);
}

/** Ein antippbarer Bereich einer Jahresseite und wohin er führt. */
export type JahrZiel = { rect: Rect; art: 'tag' | 'woche' | 'monat' | 'jahr' | 'halbjahr'; key: string; label: string };

/** Einer der drei Knöpfe unter dem Seitenkopf. */
export type Schalter = { art: 'jahr' | 'halbjahr'; key: string; text: string; rect: Rect };

const SCHALTER_Y = 138;
const SCHALTER_H = 50;

export function schalterVon(jahr: number): Schalter[] {
  return [
    { art: 'jahr', key: `${jahr}`, text: '12 Monate', rect: [48, SCHALTER_Y, 172, SCHALTER_H] },
    { art: 'halbjahr', key: `${jahr}-1`, text: 'Jänner bis Juni', rect: [234, SCHALTER_Y, 212, SCHALTER_H] },
    { art: 'halbjahr', key: `${jahr}-2`, text: 'Juli bis Dezember', rect: [460, SCHALTER_Y, 232, SCHALTER_H] },
  ];
}

const LEFT = 48;
const TOP = 206; // unter den Schaltern

const monatVon = (jahr: number, m: number): string => `${jahr}-${String(m).padStart(2, '0')}`;

// ---------- Jahresplaner: 3 Spalten zu 4 Reihen ----------

const PLANER_W = 330;
const PLANER_H = 316;
const PLANER_SPALTE = 355; // Abstand von Monat zu Monat nach rechts
const PLANER_REIHE = 334; // und nach unten
const TITEL_H = 44;
const WOCHEN_Y = 72; // erste Wochenzeile unter dem oberen Rand des Rahmens
const ZEILE_H = 40;
const KW_X = 8;
const KW_W = 36;
const TAGE_X = 48;
const TAG_W = 39;

export type PlanerMonat = {
  monat: string;
  rahmen: Rect;
  titel: Rect;
  wochen: { woche: string; montag: Day; rect: Rect }[];
  tage: { day: Day; rect: Rect }[];
};

/** Ein Monat des Jahresplaners, `m` von 1 bis 12. Tage der Nachbarmonate fehlen, ihre Plätze bleiben leer. */
export function planerMonat(jahr: number, m: number): PlanerMonat {
  const monat = monatVon(jahr, m);
  const x = LEFT + ((m - 1) % 3) * PLANER_SPALTE;
  const y = TOP + Math.floor((m - 1) / 3) * PLANER_REIHE;
  // Nur Wochen mit einem Tag des Monats. Die erste Woche beginnt oft im Vormonat, im Jänner auch im Vorjahr.
  const grid = monthGrid(monat).filter((week) => week.some((d) => monthKey(d) === monat));
  const zeileY = (r: number) => y + WOCHEN_Y + r * ZEILE_H;
  return {
    monat,
    rahmen: [x, y, PLANER_W, PLANER_H],
    titel: [x, y, PLANER_W, TITEL_H],
    wochen: grid.map((week, r) => ({ woche: isoWeekKey(week[0]), montag: week[0], rect: [x + KW_X, zeileY(r), KW_W, ZEILE_H] })),
    tage: grid.flatMap((week, r) =>
      week.flatMap((day, c) =>
        monthKey(day) === monat ? [{ day, rect: [x + TAGE_X + c * TAG_W, zeileY(r), TAG_W, ZEILE_H] as Rect }] : [],
      ),
    ),
  };
}

// ---------- Jahresübersicht: 6 Spalten, je Tag eine Zeile ----------

const SPALTE_X = 174; // Abstand von Spalte zu Spalte
const SPALTE_W = 166;
const KOPF_H = 40;
const TAGE_Y = 252; // Zeile des Monatsersten
const TAG_H = 41;

export type UebersichtSpalte = { monat: string; kopf: Rect; zeilen: { day: Day; rect: Rect; eintraege: Rect }[] };

/** Die sechs Monatsspalten eines Halbjahres. `eintraege` ist der Platz rechts neben Tag und Wochentag. */
export function uebersichtSpalten(jahr: number, h: Haelfte): UebersichtSpalte[] {
  return halbjahrMonate(h).map((m, i) => {
    const monat = monatVon(jahr, m);
    const x = LEFT + i * SPALTE_X;
    const tage = monthGrid(monat)
      .flat()
      .filter((d) => monthKey(d) === monat);
    return {
      monat,
      kopf: [x, TOP, SPALTE_W, KOPF_H],
      zeilen: tage.map((day, d) => {
        const y = TAGE_Y + d * TAG_H;
        return { day, rect: [x, y, SPALTE_W, TAG_H], eintraege: [x + 42, y + 2, 120, 37] };
      }),
    };
  });
}

// ---------- Ziele ----------

const schalterZiele = (jahr: number): JahrZiel[] =>
  schalterVon(jahr).map(({ art, key, text, rect }) => ({ rect, art, key, label: text }));

const monatZiel = (monat: string, rect: Rect): JahrZiel => ({
  rect,
  art: 'monat',
  key: monat,
  label: `${MONTHS[Number(monat.slice(5)) - 1]} ${monat.slice(0, 4)}`,
});

/** Ein Tag, an einem Feiertag mit dessen Namen im Label. */
function tagZiel(day: Day, rect: Rect, feiertage: Map<Day, string>): JahrZiel {
  const name = feiertage.get(day);
  return { rect, art: 'tag', key: day, label: name ? `${formatDayLong(day)}, ${name}` : formatDayLong(day) };
}

export function planerZiele(jahr: number): JahrZiel[] {
  const feiertage = holidaysAT(jahr);
  const monate = Array.from({ length: 12 }, (_, i) => planerMonat(jahr, i + 1));
  return [
    ...schalterZiele(jahr),
    ...monate.flatMap(({ monat, titel, wochen, tage }) => [
      monatZiel(monat, titel),
      ...wochen.map(({ woche, montag, rect }): JahrZiel => ({
        rect,
        art: 'woche',
        key: woche,
        label: `KW ${Number(woche.slice(6))}, ${formatDayLong(montag)} bis ${formatDayLong(addDays(montag, 6))}`,
      })),
      ...tage.map(({ day, rect }) => tagZiel(day, rect, feiertage)),
    ]),
  ];
}

export function uebersichtZiele(jahr: number, h: Haelfte): JahrZiel[] {
  const feiertage = holidaysAT(jahr);
  return [
    ...schalterZiele(jahr),
    ...uebersichtSpalten(jahr, h).flatMap(({ monat, kopf, zeilen }) => [
      monatZiel(monat, kopf),
      ...zeilen.map(({ day, rect }) => tagZiel(day, rect, feiertage)),
    ]),
  ];
}
