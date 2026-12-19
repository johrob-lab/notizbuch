import type { Bestaetigung } from '../ink/types';
import type { Rect } from '../pages/layouts';
import type { Lesung } from './anfrage';
import { strichSchluessel } from './schluessel';
import type { Zeile } from './zeilen';

// Aus der Antwort von Claude werden Marken unter den Wörtern. Reine Rechnung ohne DOM, Netz und Speicher.

/** Eine Markierung unter einem Wort: unsicher gelesen (`unsicher`) oder falsch geschrieben (`fehler`, mit Vorschlag und Art). */
export type Marke = {
  striche: string[];
  box: Rect;
  text: string;
  art: 'unsicher' | 'fehler';
  vorschlag?: string;
  fehlerArt?: 'Rechtschreibung' | 'Grammatik';
};

type Eintrag = Lesung['woerter'][number];
/** Ein Wort der Lesung: ein Kästchen oder die Kästchen einer Gruppe aus `zusammen`, in der Reihenfolge der Zeile. */
type Einheit = { striche: string[]; box: Rect; eintraege: Eintrag[] };

/** Der Schlüssel eines Wortes. Gleiche Striche, gleicher Schlüssel. */
export function wortSchluessel(m: { striche: readonly string[] }): string {
  return strichSchluessel(m.striche);
}

function vereinigt(boxen: readonly Rect[]): Rect {
  const x0 = Math.min(...boxen.map((b) => b[0]));
  const y0 = Math.min(...boxen.map((b) => b[1]));
  const x1 = Math.max(...boxen.map((b) => b[0] + b[2]));
  const y1 = Math.max(...boxen.map((b) => b[1] + b[3]));
  return [x0, y0, x1 - x0, y1 - y0];
}

/**
 * Die Wörter der Lesung: Kästchen einer Gruppe werden eines. Kästchen, die die Lesung nicht nennt, und Nummern ohne Kästchen in der
 * Zeile zählen nicht. Die Reihenfolge ist die der Zeile (nach der kleinsten Nummer).
 */
function einheiten(zeile: Zeile, lesung: Lesung): Einheit[] {
  const eintrag = new Map(lesung.woerter.map((w) => [w.nr, w]));
  const gruppeVon = new Map<number, number[]>();
  for (const g of lesung.zusammen) {
    const sortiert = [...g].sort((a, b) => a - b);
    for (const nr of g) gruppeVon.set(nr, sortiert);
  }
  const erledigt = new Set<number>();
  const liste: Einheit[] = [];
  for (let nr = 1; nr <= zeile.woerter.length; nr++) {
    if (erledigt.has(nr)) continue;
    const mitglieder = (gruppeVon.get(nr) ?? [nr]).filter((m) => eintrag.has(m) && zeile.woerter[m - 1]);
    for (const m of mitglieder) erledigt.add(m);
    if (!mitglieder.length) continue;
    const woerter = mitglieder.map((m) => zeile.woerter[m - 1]);
    liste.push({
      striche: [...new Set(woerter.flatMap((w) => w.striche))],
      box: vereinigt(woerter.map((w) => w.box)),
      eintraege: mitglieder.map((m) => eintrag.get(m)!),
    });
  }
  return liste;
}

/**
 * Die Marken einer Lesung. Unsicher gibt `unsicher` (ein Fehler dazu fällt weg), sicher mit Fehler gibt `fehler`, sonst keine Marke.
 * Bei einer Gruppe gilt: Text und Fehler vom ersten Kästchen, unsicher, wenn eines unsicher ist. Ein Wort ohne Text gibt keine Marke.
 */
export function markenAus(zeile: Zeile, lesung: Lesung): Marke[] {
  const marken: Marke[] = [];
  for (const e of einheiten(zeile, lesung)) {
    const erstes = e.eintraege[0];
    if (erstes.text.trim() === '') continue;
    const basis = { striche: e.striche, box: e.box, text: erstes.text };
    if (e.eintraege.some((w) => !w.sicher)) marken.push({ ...basis, art: 'unsicher' });
    else if (erstes.fehler) marken.push({ ...basis, art: 'fehler', vorschlag: erstes.fehler.vorschlag, fehlerArt: erstes.fehler.art });
  }
  return marken;
}

/** Die Schlüssel aller Wörter der Lesung (nach `zusammen`), auch derer ohne Marke, in der Reihenfolge der Zeile. */
export function woerterDerLesung(zeile: Zeile, lesung: Lesung): string[] {
  return einheiten(zeile, lesung).map(wortSchluessel);
}

/**
 * Die Bestätigungen, die nicht mehr gelten: Ihre Striche liegen alle in einer gelesenen Zeile, aber ihr Schlüssel fehlt unter den
 * Wörtern dieser Zeile. Das Wort hat sich geändert (ein Strich kam dazu oder fiel weg).
 */
export function veraltet(
  bestaetigt: readonly Bestaetigung[],
  zeilen: readonly { striche: readonly string[]; woerter: readonly string[] }[],
): Bestaetigung[] {
  return bestaetigt.filter((b) => {
    const schluessel = wortSchluessel(b);
    return zeilen.some((z) => {
      const da = new Set(z.striche);
      return b.striche.every((id) => da.has(id)) && !z.woerter.includes(schluessel);
    });
  });
}

/** Was entscheidet, ob eine Marke zu sehen ist: die Striche der Seite, ihre bestätigten und ignorierten Wörter und das Wörterbuch. */
export type Lage = { striche: ReadonlySet<string>; bestaetigt: readonly Bestaetigung[]; ignoriert: ReadonlySet<string>; woerterbuch: readonly string[] };

/**
 * Welche Marken zu sehen sind: Alle ihre Striche sind noch da, das Wort ist weder bestätigt noch ignoriert, und ein Fehler steht
 * nicht im Wörterbuch (ohne Unterschied bei Groß- und Kleinschreibung). Ein unsicheres Wort bleibt auch dann, wenn es im Wörterbuch
 * steht: Dort geht es um das Lesen, nicht um die Schreibweise.
 */
export function sichtbar<T extends Marke>(marken: readonly T[], o: Lage): T[] {
  const bestaetigt = new Set(o.bestaetigt.map(wortSchluessel));
  const buch = new Set(o.woerterbuch.map((w) => w.trim().toLowerCase()));
  return marken.filter((m) => {
    if (!m.striche.every((id) => o.striche.has(id))) return false;
    const schluessel = wortSchluessel(m);
    if (bestaetigt.has(schluessel) || o.ignoriert.has(schluessel)) return false;
    return !(m.art === 'fehler' && buch.has(m.text.trim().toLowerCase()));
  });
}

/**
 * Die Marken der gelesenen Zeilen, die zu sehen sind (`sichtbar`), jede mit dem Text ihrer Zeile (`zeile`). Jedes Wort zählt einmal:
 * Haben zwei Zeilen eine Marke mit demselben Wortschlüssel, gilt die der neuesten, also der Zeile, die zuletzt in die Liste kam. Das
 * kommt nach dem Umfärben vor: Die Kopie einer Zeile steht hinter dem Original, das für Rückgängig bleibt, und ein Wort, das die Farbe
 * schon hatte, hat in beiden dieselben Striche. Die Marke steht an der Stelle, an der ihr Wort zuerst vorkam.
 */
export function sichtbareMarken(zeilen: readonly { text: string; marken: readonly Marke[] }[], o: Lage): (Marke & { zeile: string })[] {
  const je = new Map<string, Marke & { zeile: string }>();
  for (const z of zeilen) for (const m of z.marken) je.set(wortSchluessel(m), { ...m, zeile: z.text });
  return sichtbar([...je.values()], o);
}
