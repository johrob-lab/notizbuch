import { parseCsv } from './csv';
import { isValidDay, type Day } from './dates';
import type { Fachlinie } from './sperren';
import { ausNotizbuch, excelStandText, grauerText, gueltigeEintraege, leseExcelStand, listenSpalten, vergleichsform, type ExcelLesung } from './sperrenExcel';

// Welche Sperren die Jahresübersicht an einem Tag zeigt. Für Sperren aus dem Notizbuch gilt die Liste der Abendroutine (sie ist
// neuer als Excel), für die übrigen der Excel-Stand. Lässt sich die Liste nicht laden (ohne Netz) oder nicht lesen, stehen die
// Sperren aus dem Notizbuch so da, wie der Excel-Stand sie hat, damit keine fehlt.

/** Was die App von einer der beiden Dateien hat: ihren Text oder den Grund, warum sie ihn nicht hat. */
export type DateiStand = { text: string } | 'laedt' | 'fehlt' | 'ohneNetz' | 'unlesbar';

/** Ein Eintrag eines Tages, `rang` ist der Platz 1 bis 3, sonst 4. */
type Eintrag = { datum: Day; rang: number; text: string };

const rang = (platz: number | null): number => (platz !== null && platz >= 1 && platz <= 3 ? platz : 4);

/** Die gültigen Sperren des Jahres aus der Liste. Die Spalten werden an ihren Überschriften gefunden. */
function ausListe(text: string, jahr: number): Eintrag[] {
  const [kopf = [], ...records] = parseCsv(text);
  const namen = kopf.map((k) => k.trim());
  const [id, datum, abschnitt, von, bis, status] = ['ID', 'Datum', 'Abschnitt', 'von', 'bis', 'Status'].map((n) => namen.indexOf(n));
  const aus: Eintrag[] = [];
  for (const r of records) {
    const wert = (i: number): string => (r[i] ?? '').trim();
    const tag = wert(datum);
    if (wert(status) !== 'gültig' || !isValidDay(tag) || Number(tag.slice(0, 4)) !== jahr) continue;
    const t = grauerText({ anzeigetext: '', abschnitt: wert(abschnitt), von: wert(von), bis: wert(bis) });
    // Die letzte Ziffer der ID ist der Platz auf der Sperrenseite.
    const platz = /\d$/.exec(wert(id));
    if (t) aus.push({ datum: tag, rang: rang(platz && Number(platz[0])), text: t });
  }
  return aus;
}

/** Die Zeilen des Excel-Stands, die neben der Liste noch zu zeigen sind. */
function ausExcel(lesung: ExcelLesung | null, liste: DateiStand): Eintrag[] {
  if (!lesung?.ok) return [];
  // Fehlt die Liste nur gerade (ohne Netz, nicht lesbar), stehen auch die Zeilen aus dem Notizbuch da.
  const listeVerloren = liste === 'ohneNetz' || liste === 'unlesbar';
  const gueltig = gueltigeEintraege(typeof liste === 'object' ? liste.text : null);
  return lesung.stand.zeilen
    .filter((z) => !z.hinweis.includes('im Notizbuch gestrichen'))
    .filter((z) => listeVerloren || !ausNotizbuch(z.hinweis))
    .filter((z) => !gueltig.has(`${z.datum}|${vergleichsform(z.abschnitt)}`))
    .map((z) => ({ datum: z.datum, rang: rang(z.platz), text: grauerText(z) }))
    .filter((e) => e.text !== '');
}

/** Die Zeile zum Stand, zum Beispiel `Sperren IB: Excel-Stand vom 26.11.2026, 09:40`. */
function standZeile(f: Fachlinie, jahr: number, excel: DateiStand, lesung: ExcelLesung | null, liste: DateiStand): string {
  let text: string;
  if (excel === 'laedt') text = 'wird geladen';
  else if (excel === 'fehlt') text = 'noch kein Excel-Stand';
  else if (excel === 'ohneNetz') text = 'Excel-Stand ohne Netz nicht geladen';
  else if (!lesung?.ok) text = 'Excel-Stand nicht lesbar';
  else if (lesung.stand.zeilen.length === 0) text = 'Excel-Stand ohne Sperren';
  else text = excelStandText(lesung, f, jahr);
  const dahinter = liste === 'ohneNetz' ? ', Liste ohne Netz nicht geladen' : liste === 'unlesbar' ? ', Liste nicht lesbar' : '';
  return `Sperren ${f}: ${text}${dahinter}`;
}

/**
 * Die Sperren einer Fachlinie in einem Jahr, je Tag nach Platz geordnet (bei gleichem Platz zuerst die Liste, dann Excel, je in der
 * Reihenfolge der Datei), dazu die Zeile zum Stand. Wirft nie.
 */
export function sperrenImJahr(f: Fachlinie, jahr: number, excel: DateiStand, listeDatei: DateiStand): { tage: Map<Day, string[]>; stand: string } {
  // Eine Liste, deren erste Zeile die nötigen Spalten nicht hat (auch eine leere Datei), ist nicht lesbar. Das gilt ab hier für alles,
  // für die Zeilen aus Excel wie für die Zeile zum Stand: So sagen beide dasselbe. Eine Liste mit Kopf und ohne Zeilen ist gelesen.
  const liste: DateiStand = typeof listeDatei === 'object' && listenSpalten(parseCsv(listeDatei.text)[0]) === null ? 'unlesbar' : listeDatei;
  const lesung = typeof excel === 'object' ? leseExcelStand(excel.text, { fachlinie: f, jahr }) : null;
  const eintraege = [...(typeof liste === 'object' ? ausListe(liste.text, jahr) : []), ...ausExcel(lesung, liste)];
  const tage = new Map<Day, string[]>();
  // `sort` ist stabil, gleiche Plätze behalten die Reihenfolge von oben.
  for (const e of eintraege.sort((a, b) => a.rang - b.rang)) {
    const texte = tage.get(e.datum);
    if (texte) texte.push(e.text);
    else tage.set(e.datum, [e.text]);
  }
  return { tage, stand: standZeile(f, jahr, excel, lesung, liste) };
}
