import { addDays, isValidDay, type Day } from './dates';
import { geburtstageAm, type Geburtstag } from './geburtstage';
import { termineAm, type Termin } from './termine';

/** Ein Tag der Liste am iPhone: seine Termine (ganztägige zuerst) und seine Geburtstage und Jahrestage. */
export type TerminTag = { tag: Day; termine: Termin[]; geburtstage: Geburtstag[] };

/**
 * Die Tage von `heute` bis zum Ende, die etwas zu zeigen haben, aufsteigend. Das Ende ist das letzte Datum in `termine`,
 * das nicht vor `heute` liegt; gibt es keines, `heute` plus 13 Tage (zwei Wochen). Tage ohne Termine und ohne Geburtstage fehlen.
 */
export function termineTage(termine: Termin[], geburtstage: Geburtstag[], heute: Day): TerminTag[] {
  let ende = addDays(heute, 13);
  const kommende = termine.filter((t) => t.date >= heute).map((t) => t.date);
  if (kommende.length > 0) ende = kommende.reduce((a, b) => (b > a ? b : a));
  // Nur die Tage, an denen etwas steht: Ein Termin weit in der Zukunft macht die Liste nicht länger. Wie die Schleife Tag für Tag
  // zeigt es nur echte Kalendertage im Bereich von `heute` bis `ende`.
  const belegt = new Set<Day>();
  for (const d of [...termine.map((t) => t.date), ...geburtstage.map((g) => g.date)]) {
    if (d >= heute && d <= ende && isValidDay(d)) belegt.add(d);
  }
  const tage: TerminTag[] = [];
  for (const tag of [...belegt].sort()) {
    const dieTermine = termineAm(termine, tag);
    const dieGeburtstage = geburtstageAm(geburtstage, tag);
    if (dieTermine.length > 0 || dieGeburtstage.length > 0) tage.push({ tag, termine: dieTermine, geburtstage: dieGeburtstage });
  }
  return tage;
}
