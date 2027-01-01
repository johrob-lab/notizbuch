import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'preact/hooks';
import { PUNKTE_PATH } from '../lib/filenames';
import { parsePunkte, type PunkteListe, type PunktStand } from '../lib/punkte';
import type { SyncEngine } from '../sync/engine';
import type { Meldung } from './KartenHinweise';
import { lastAnswer } from './lastAnswers';
import { setzeInListe, spiegleInsBriefing } from './punkteSpiegel';
import { FAILED } from './texts';
import { OHNE_NETZ, UNLESBAR, useVaultText } from './useVaultText';

// Was die Liste der offenen Punkte zeigt: der gelesene Text der Datei und darüber die Tipps, die er noch nicht enthält. Ein Tipp geht
// durch den Spiegel (`punkteSpiegel.ts`) in die Datei, danach wird sie neu gelesen. Das dauert, bei hängendem Netz bis 2 Sekunden, und
// beim Ausmisten kommen viele Tipps schnell hintereinander. Darum zeigt sich jeder sofort und bleibt stehen, bis der Text von danach da
// ist. Zerlegt wird der Text nur, wenn er neu ist, nicht bei jedem Tipp.

/** So lange steht die Meldung, dass etwas nicht geklappt hat, außer es kommt vorher der nächste Tipp. */
const NOTICE_MS = 8000;

/**
 * Ein Tipp. `fertigBei` fehlt, solange er unterwegs ist. Steht er in der Datei (oder stand er schon dort), ist es der Text, der bis dahin
 * gelesen war: Jeder andere ist danach gelesen.
 */
type Tipp = { id: string; neu: PunktStand; fertigBei?: string | null };

type Stand = 'laedt' | 'fehlt' | 'ohneNetz' | 'unlesbar' | PunkteListe;

/** Die Liste mit den Tipps darauf, ein späterer gilt vor einem früheren. Ein Punkt ohne Tipp bleibt dasselbe Objekt (siehe `Zeile`). */
function mitTipps(liste: PunkteListe, tipps: readonly Tipp[]): PunkteListe {
  if (tipps.length === 0) return liste;
  const neu = new Map<string, PunktStand>();
  for (const tipp of tipps) neu.set(tipp.id, { ...neu.get(tipp.id), ...tipp.neu });
  const abschnitte = liste.abschnitte.map((abschnitt) => ({
    ...abschnitt,
    punkte: abschnitt.punkte.map((punkt) => (neu.has(punkt.id) ? { ...punkt, ...neu.get(punkt.id) } : punkt)),
  }));
  return { ...liste, abschnitte };
}

/**
 * Die Liste mit allem, was schon angetippt, aber noch nicht gelesen ist. `gelesen` ist sie ohne die Tipps: für jeden neu gelesenen Text
 * ein neues Objekt, `null` ohne Liste. `setze` schreibt Liste und Briefing.
 */
export function usePunkte(engine: SyncEngine): { stand: Stand; gelesen: PunkteListe | null; setze(id: string, neu: PunktStand): void; fehler: Meldung | null } {
  const text = useVaultText(engine, PUNKTE_PATH, { ohneNetz: true });
  const gelesen = useMemo(() => (typeof text === 'string' ? parsePunkte(text) : null), [text]);
  const [tipps, setTipps] = useState<readonly Tipp[]>([]);
  const [fehler, setFehler] = useState<Meldung | null>(null);

  // Ist die Datei neu gelesen, seit ein Tipp in ihr steht, gilt, was der Text sagt, und der Tipp fällt weg. Was noch unterwegs ist, bleibt
  // darüber stehen. Kommt kein neuer Text (die Datei hatte den Tipp schon, oder zwei Tipps heben sich auf), ändern die fertigen Tipps
  // nichts: Sie sagen dasselbe wie die Datei.
  useLayoutEffect(() => {
    const ueberholt = (tipp: Tipp) => tipp.fertigBei !== undefined && tipp.fertigBei !== text;
    setTipps((jetzt) => (jetzt.some(ueberholt) ? jetzt.filter((tipp) => !ueberholt(tipp)) : jetzt));
  }, [text]);

  useEffect(() => {
    if (!fehler) return;
    const timer = setTimeout(() => setFehler(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [fehler]);

  const briefing = gelesen?.briefing ?? null;
  const setze = useCallback(
    (id: string, neu: PunktStand) => {
      const tipp: Tipp = { id, neu };
      setFehler(null);
      setTipps((jetzt) => [...jetzt, tipp]);
      void setzeInListe(engine, id, neu).then((ergebnis) => {
        if (ergebnis === 'fehler') {
          setTipps((jetzt) => jetzt.filter((anderer) => anderer !== tipp));
          setFehler({ text: FAILED });
          return;
        }
        // An der Anzeige ändert das nichts, darum wird nicht neu gezeichnet.
        tipp.fertigBei = lastAnswer(engine, PUNKTE_PATH) ?? null;
        if (neu.erledigt !== undefined && briefing !== null) void spiegleInsBriefing(engine, briefing, id, neu.erledigt);
      });
    },
    [engine, briefing],
  );

  const stand = useMemo<Stand>(() => {
    if (gelesen) return mitTipps(gelesen, tipps);
    if (text === undefined) return 'laedt';
    if (text === OHNE_NETZ) return 'ohneNetz';
    return text === UNLESBAR ? 'unlesbar' : 'fehlt';
  }, [text, gelesen, tipps]);

  return { stand, gelesen, setze, fehler };
}
