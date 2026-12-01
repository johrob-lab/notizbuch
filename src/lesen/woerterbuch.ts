import { todayVienna, type Day } from '../lib/dates';
import type { SyncEngine } from '../sync/engine';
import { announceNoteWrite, noteQueue } from '../ui/noteQueue';

// Das Wörterbuch fürs Mitlesen: eine Notiz im Vault mit einer Zeile `- Wort` oder `- Wort: Erklärung` je Eintrag. Die App liest sie vor
// jeder Prüfung und hängt mit „Ins Wörterbuch“ ein Wort an, von Hand ändern ist erlaubt. Reine Textarbeit bis auf `schreibeWort`.

export const WOERTERBUCH_PFAD = '07 Anhänge/Notizbuch/_Wörterbuch.md';

/** Der Text unter der Überschrift einer neuen Datei: wofür sie da ist, dass man sie ändern darf und in welcher Form. */
const ERKLAERUNG =
  'Namen und Abkürzungen, die das Notizbuch beim Mitlesen nie als Fehler markiert und die die Abendroutine beim Abtippen genau so ' +
  'schreibt. Du darfst hier jederzeit ergänzen und löschen, je Zeile `- Wort` oder `- Wort: Erklärung`.';

/** Der Kopf einer neuen Datei: Frontmatter, Überschrift und die Erklärung. Er enthält selbst keinen Eintrag. */
function kopf(heute: Day): string {
  return ['---', 'tags: [notizbuch]', `date: ${heute}`, '---', '# Wörterbuch', '', ERKLAERUNG].join('\n');
}

/** Ein Eintrag beginnt am Zeilenanfang mit einem Strich und Leerraum. Eingerückte Zeilen gehören zu einem Eintrag darüber. */
const EINTRAG = /^-\s+(.*)$/;
/** Die Erklärung beginnt am ersten Doppelpunkt vor Leerraum oder am Zeilenende: So bleibt eine Uhrzeit wie 7:30 ganz. */
const ERKLAERUNG_AB = /:(?:\s|$)/;

/**
 * Die Wörter der Datei: aus jeder Zeile `- X` oder `- X: Erklärung` das `X`, getrimmt, in der Reihenfolge der Datei. Frontmatter,
 * Überschriften, Text und Leerzeilen zählen nicht. Ohne Datei keine Wörter.
 */
export function woerterAus(text: string | null): string[] {
  if (!text) return [];
  const zeilen = text.split(/\r?\n/);
  let start = 0;
  if (zeilen[0].trim() === '---') {
    // Frontmatter nur, wenn sie auch endet. Darin stehen Listen wie `- notizbuch`, die keine Wörter sind.
    const ende = zeilen.findIndex((z, i) => i > 0 && z.trim() === '---');
    if (ende > 0) start = ende + 1;
  }
  const woerter: string[] = [];
  for (const zeile of zeilen.slice(start)) {
    const eintrag = EINTRAG.exec(zeile)?.[1];
    if (eintrag === undefined) continue;
    const ab = eintrag.search(ERKLAERUNG_AB);
    const wort = (ab < 0 ? eintrag : eintrag.slice(0, ab)).trim();
    if (wort) woerter.push(wort);
  }
  return woerter;
}

/**
 * Das Wörterbuch mit `- wort` als letzter Zeile. Nach einem Eintrag geht die Liste direkt weiter, nach Überschrift oder Text trennt eine
 * Leerzeile, Leerzeilen am Ende fallen weg. Ohne Datei (`null`) kommt der Kopf davor. `null` heißt: nichts zu schreiben, weil das
 * Wort leer ist oder schon drin steht (ohne Unterschied bei Groß- und Kleinschreibung). Leerraum im Wort wird ein Leerzeichen, so bleibt
 * es eine Zeile.
 */
export function mitWort(text: string | null, wort: string, heute: Day): string | null {
  const neu = wort.replace(/\s+/g, ' ').trim();
  const klein = neu.toLowerCase();
  if (!neu || woerterAus(text).some((w) => w.toLowerCase() === klein)) return null;
  const eol = text?.includes('\r\n') ? '\r\n' : '\n';
  const davor = (text ?? kopf(heute)).trimEnd();
  if (!davor) return `- ${neu}${eol}`;
  const letzte = davor.slice(davor.lastIndexOf('\n') + 1);
  return `${davor}${eol}${EINTRAG.test(letzte) ? '' : eol}- ${neu}${eol}`;
}

/**
 * Hängt `wort` ans Wörterbuch, in der Warteschlange der Datei wie jede Änderung an einer Notiz (`noteQueue`) und vom neuesten Stand aus
 * (`lookupFresh`). Steht es schon drin, bleibt die Datei, wie sie ist. Wirft, wenn sich nicht sagen lässt, ob es die Datei gibt (kein
 * Netz und keine Kopie auf dem Gerät): Sonst entstünde neben ihr eine zweite.
 */
export async function schreibeWort(engine: Pick<SyncEngine, 'lookupFresh' | 'write'>, wort: string, heute: Day = todayVienna()): Promise<void> {
  const geschrieben = await noteQueue(engine, WOERTERBUCH_PFAD)(async () => {
    const { text, unknown } = await engine.lookupFresh(WOERTERBUCH_PFAD);
    if (unknown) throw new Error('offline');
    const neu = mitWort(text, wort, heute);
    if (neu === null) return false;
    await engine.write(WOERTERBUCH_PFAD, neu, 'md');
    return true;
  });
  if (geschrieben) announceNoteWrite(engine, WOERTERBUCH_PFAD);
}
