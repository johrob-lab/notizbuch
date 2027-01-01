import type { Day } from '../lib/dates';
import { dailyNotePath, PUNKTE_PATH } from '../lib/filenames';
import { setzePunkt, type PunktStand } from '../lib/punkte';
import type { SyncEngine } from '../sync/engine';
import { announceNoteWrite, noteQueue } from './noteQueue';

// Ein offener Punkt steht in der Liste der offenen Punkte und oft auch in einem Morgenbriefing, beide Male mit derselben Kennung
// `punkt:`. Ein Haken an der einen Stelle soll auch an der anderen stehen: Die Karte „Morgenbriefing“ setzt ihn dazu in der Liste, und
// die Liste setzt ihn im Briefing. Der Routine genügt er an einer Stelle. Darum wirft hier nichts, und ob ein Fehlschlag zu sehen ist,
// entscheidet, wer die Funktion ruft. Eine Datei, die es nicht gibt, entsteht nicht.

type Ziel = Pick<SyncEngine, 'lookupFresh' | 'write' | 'readOnly'>;
/** `nichts`: Datei oder Punkt fehlt, oder er steht schon so. `fehler`: Es ließ sich nicht lesen oder nicht schreiben. */
type Ergebnis = 'geschrieben' | 'nichts' | 'fehler';

/**
 * Setzt den Stand eines Punkts in der Datei `path`, in ihrer Warteschlange (so gelten die Aufrufe in ihrer Reihenfolge) und vom
 * neuesten Stand aus. Zwischen `lookupFresh` und `write` darf nichts warten: Läse dort jemand eine neuere Fassung, hielte die Engine
 * sie für den Ausgangspunkt dieser Änderung, und was darin neu ist, würde überschrieben.
 */
async function setze(engine: Ziel, path: string, id: string, stand: PunktStand): Promise<Ergebnis> {
  if (engine.readOnly) return 'fehler';
  try {
    const ergebnis = await noteQueue(engine, path)(async (): Promise<Ergebnis> => {
      const { text, unknown } = await engine.lookupFresh(path);
      if (unknown) return 'fehler';
      const neu = text === null ? null : setzePunkt(text, id, stand);
      if (neu === null) return 'nichts';
      await engine.write(path, neu, 'md');
      return 'geschrieben';
    });
    if (ergebnis === 'geschrieben') announceNoteWrite(engine, path);
    return ergebnis;
  } catch {
    return 'fehler';
  }
}

/** Ändert einen Punkt in der Liste, in ihrer Warteschlange und vom neuesten Stand aus. `nichts`: Es gibt ihn nicht oder er steht schon so. */
export function setzeInListe(engine: Ziel, id: string, stand: PunktStand): Promise<Ergebnis> {
  return setze(engine, PUNKTE_PATH, id, stand);
}

/** Setzt im Briefing dieses Tages denselben Haken. Fehlt Notiz oder Punkt, oder geht es nicht, geschieht nichts. */
export async function spiegleInsBriefing(engine: Ziel, tag: Day, id: string, erledigt: boolean): Promise<void> {
  await setze(engine, dailyNotePath(tag), id, { erledigt });
}
