import type { Day } from '../lib/dates';
import { dailyNotePath, PUNKTE_PATH } from '../lib/filenames';
import { parsePunkte, punktOf, setzePunkt, type PunktStand } from '../lib/punkte';
import type { SyncEngine } from '../sync/engine';
import { announceNoteWrite, noteQueue } from './noteQueue';

// Ein offener Punkt steht in der Liste der offenen Punkte und oft auch in einem Morgenbriefing, beide Male mit derselben Kennung
// `punkt:`. Ein Haken an der einen Stelle soll auch an der anderen stehen: Die Karte „Morgenbriefing“ setzt ihn dazu in der Liste, und
// die Liste setzt ihn im Briefing. Der Routine genügt er an einer Stelle. Darum wirft hier nichts, und ob ein Fehlschlag zu sehen ist,
// entscheidet, wer die Funktion ruft. Eine Datei, die es nicht gibt, entsteht nicht.

type Ziel = Pick<SyncEngine, 'peek' | 'lookupFresh' | 'write' | 'readOnly'>;
/** `nichts`: Datei oder Punkt fehlt, oder er steht schon so. `fehler`: Es ließ sich nicht lesen oder nicht schreiben. */
type Ergebnis = 'geschrieben' | 'nichts' | 'fehler';
/** Wie es ausging, und die Fassung der Datei, die danach gilt. `null`: Es gibt sie nicht, oder es war ein Fehler. */
type Ausgang = { ergebnis: Ergebnis; text: string | null };
const FEHLER: Ausgang = { ergebnis: 'fehler', text: null };

/**
 * Setzt den Stand eines Punkts in der Datei `path`, in ihrer Warteschlange (so gelten die Aufrufe in ihrer Reihenfolge) und vom
 * neuesten Stand aus. Zwischen `lookupFresh` und `write` darf nichts warten: Läse dort jemand eine neuere Fassung, hielte die Engine
 * sie für den Ausgangspunkt dieser Änderung, und was darin neu ist, würde überschrieben.
 *
 * `lohnt` sieht vorher die Fassung auf dem Gerät. Sagt es nein, bleibt die Datei, wie sie ist (`nichts`), und GitHub wird nicht gefragt.
 *
 * Gemeldet wird (wie ein Schreiben), was eine offene Ansicht der Datei sonst nicht erführe: dass geschrieben wurde, und dass
 * `lookupFresh` einen neueren Stand geholt hat, gleich wie es danach ausgeht. Den meldet die Engine nicht, und ihre nächste Abfrage
 * auch nicht mehr, weil die Kopie dann schon stimmt. Was vorher auf dem Gerät lag, sagt `peek`. Lag dort nichts, holt schon `peek` die
 * Datei, und das gilt nicht als neu. Ohne Neues bleibt es still, sonst läsen offene Ansichten umsonst neu.
 */
async function setze(engine: Ziel, path: string, id: string, stand: PunktStand, lohnt: (kopie: string) => boolean = () => true): Promise<Ausgang> {
  if (engine.readOnly) return FEHLER;
  let neues = false;
  try {
    return await noteQueue(engine, path)(async (): Promise<Ausgang> => {
      const vorher = await engine.peek(path);
      if (vorher !== null && !lohnt(vorher)) return { ergebnis: 'nichts', text: vorher };
      const { text, unknown } = await engine.lookupFresh(path);
      if (unknown) return FEHLER;
      neues = text !== vorher;
      const neu = text === null ? null : setzePunkt(text, id, stand);
      if (neu === null) return { ergebnis: 'nichts', text };
      await engine.write(path, neu, 'md');
      neues = true;
      return { ergebnis: 'geschrieben', text: neu };
    });
  } catch {
    return FEHLER;
  } finally {
    try {
      if (neues) announceNoteWrite(engine, path);
    } catch {
      // Eine offene Ansicht ist an der Meldung gescheitert. Am Haken ändert das nichts.
    }
  }
}

/** Ändert einen Punkt in der Liste, in ihrer Warteschlange und vom neuesten Stand aus. `nichts`: Es gibt ihn nicht oder er steht schon so. */
export async function setzeInListe(engine: Ziel, id: string, stand: PunktStand): Promise<Ergebnis> {
  return (await setze(engine, PUNKTE_PATH, id, stand)).ergebnis;
}

/**
 * Wie `setzeInListe`, für einen Tipp in der Liste selbst: Ein Haken kommt auch ins Briefing. In welches, sagt die Fassung, in die
 * geschrieben wurde, nicht die, die noch zu sehen ist: Der erste Tipp am Morgen holt oft schon die neue, und die nennt das Briefing von
 * heute. Die Antwort wartet nicht darauf.
 */
export async function setzeAusDerListe(engine: Ziel, id: string, stand: PunktStand): Promise<Ergebnis> {
  const { ergebnis, text } = await setze(engine, PUNKTE_PATH, id, stand);
  const briefing = text === null ? null : parsePunkte(text).briefing;
  if (stand.erledigt !== undefined && briefing !== null) void spiegleInsBriefing(engine, briefing, id, stand.erledigt);
  return ergebnis;
}

/**
 * Setzt im Briefing dieses Tages denselben Haken. Fehlt Notiz oder Punkt, oder geht es nicht, geschieht nichts.
 *
 * Hat die Notiz auf dem Gerät den Punkt nicht, wird GitHub gar nicht erst gefragt. Das ist der Normalfall, das Briefing ist kurz: Bei
 * hängendem Netz stünde sonst jeder Haken aus der Liste 2 Sekunden in der Warteschlange der Notiz, und die Haken der Karte warteten
 * dahinter. Hat erst ein neueres Briefing den Punkt, fehlt ihm dort der Haken. Der Routine genügt der in der Liste.
 */
export async function spiegleInsBriefing(engine: Ziel, tag: Day, id: string, erledigt: boolean): Promise<void> {
  await setze(engine, dailyNotePath(tag), id, { erledigt }, (kopie) => kopie.split('\n').some((zeile) => punktOf(zeile) === id));
}
