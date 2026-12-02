import { addDays, formatDayShort, type Day } from '../../lib/dates';

/** Die Überschrift eines Tages in der Liste am iPhone: `Heute`, `Morgen`, sonst zum Beispiel `Sa 31.10.`. */
export function tagUeberschrift(tag: Day, heute: Day): string {
  if (tag === heute) return 'Heute';
  if (tag === addDays(heute, 1)) return 'Morgen';
  return formatDayShort(tag);
}
