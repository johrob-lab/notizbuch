import type { KopieStand } from '../../gehirn/kopie';
import { addDays, formatDayShort, timeVienna, todayVienna, type Day } from '../../lib/dates';

/** Die Überschrift eines Tages in der Liste am iPhone: `Heute`, `Morgen`, sonst zum Beispiel `Sa 31.10.`. */
export function tagUeberschrift(tag: Day, heute: Day): string {
  if (tag === heute) return 'Heute';
  if (tag === addDays(heute, 1)) return 'Morgen';
  return formatDayShort(tag);
}

/** Der Zeitpunkt des Stands: `heute 10:52`, `gestern 18:03`, sonst `28.11., 18:03` (nach Wiener Zeit). */
function standZeit(zuletzt: number, jetzt: number): string {
  const tag = todayVienna(new Date(zuletzt));
  const uhr = timeVienna(new Date(zuletzt));
  const heute = todayVienna(new Date(jetzt));
  if (tag === heute) return `heute ${uhr}`;
  if (tag === addDays(heute, -1)) return `gestern ${uhr}`;
  return `${tag.slice(8, 10)}.${tag.slice(5, 7)}., ${uhr}`;
}

/** Die Statuszeile zur Kopie der Notizen am iPhone: Laden, Auffrischen, noch keine Kopie, ohne Netz oder der Stand. */
export function kopieZeile(stand: KopieStand | null, laeuft: boolean, jetzt: number): string {
  if (stand === null) return 'Kopie wird geöffnet …';
  if (laeuft && stand.geladen < stand.gesamt) return `Notizen werden geladen … ${stand.geladen} von ${stand.gesamt}`;
  if (laeuft) return 'Wird aufgefrischt …';
  if (stand.geladen === 0) return 'Noch keine Kopie.';
  const zeit = stand.zuletzt === undefined ? null : standZeit(stand.zuletzt, jetzt);
  if (stand.ohneNetz) return zeit === null ? 'Ohne Netz' : `Ohne Netz, Stand: ${zeit}`;
  return zeit === null ? 'Stand: unbekannt' : `Stand: ${zeit}`;
}

/** Der Tag im Kopf des Briefings in zwei Teilen: `Heute, ` und `Do 29.10.`, ebenso `Gestern, ` und `Morgen, `, sonst ist das Wort leer. */
export function kopfDatum(tag: Day, heute: Day): { wort: string; datum: string } {
  const wort = tag === heute ? 'Heute, ' : tag === addDays(heute, -1) ? 'Gestern, ' : tag === addDays(heute, 1) ? 'Morgen, ' : '';
  return { wort, datum: formatDayShort(tag) };
}

/**
 * Der Tag nach einem Wechsel von „heute“: Wer auf dem alten Heute stand oder den Tag über einen Link geöffnet hat (`ausLink`), folgt dem
 * neuen, wer geblättert hat, bleibt.
 */
export function naechsterTag(tag: Day, alteHeute: Day, neueHeute: Day, ausLink: boolean): Day {
  return tag === alteHeute || ausLink ? neueHeute : tag;
}

/**
 * Wie weit der Rand eines Formulars (`unten`, vom Fenster aus gemessen) unter dem sichtbaren Teil des Bildschirms liegt, wenn die
 * Tastatur eingeblendet ist (`vv` ist der `visualViewport`). `rand` bleibt als Luft darunter. 0, wenn es sichtbar ist.
 */
export function ueberstand(unten: number, vv: { offsetTop: number; height: number }, rand = 8): number {
  return Math.max(0, unten + rand - (vv.offsetTop + vv.height));
}

/**
 * Wie hoch die Tastatur den unteren Teil des Fensters verdeckt: was vom Fenster (`fenster` ist `innerHeight`) unter dem sichtbaren
 * Teil liegt (`vv` ist der `visualViewport`). Am iPhone wird mit der Tastatur nur der sichtbare Teil kleiner, das Fenster bleibt. 0 ohne
 * Tastatur.
 */
export function tastaturHoehe(fenster: number, vv: { offsetTop: number; height: number }): number {
  return Math.max(0, fenster - (vv.offsetTop + vv.height));
}
