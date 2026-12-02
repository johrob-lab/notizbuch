import type { JSX } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { SyncEngine } from '../sync/engine';

// Die Meldungen der App: Konfliktkopie und Fehler beim Abgleich (von der Engine), der Hinweis zum Start und Hinweise, die nur
// informieren. Am iPad und am Firmen-PC zeigt sie die Leiste oben (TopBar.tsx), am iPhone die Handy-Ansicht unter ihrem Kopf
// (handy/HandyApp.tsx). Die Liste gehört dem Bauteil, das diesen Haken aufruft: Zeichnet es sie an zwei Stellen, ist es dieselbe.

type Note = { id: number; text: string; alert: boolean; start?: boolean };

/** So lange steht ein Hinweis, der nur informiert. Meldungen über Fehler und Konflikte und der Hinweis zum Start bleiben, bis man sie schließt. */
const INFO_MS = 8000;
/** Ein Fehler beim Abgleich, der keine Datei betrifft. Es gibt ihn höchstens einmal, auch wenn er sich wiederholt. */
const FAILED_WITHOUT_FILE = 'Abgleich hat nicht geklappt. Neuer Versuch folgt.';

const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export type Meldungen = {
  /** Die Meldungen zum Zeichnen, `false`, solange es keine gibt. */
  liste: JSX.Element | false;
  /** Zeigt einen Text als Meldung. `alert`: Sie bleibt, bis man sie schließt, sonst verschwindet sie nach 8 Sekunden. */
  announce(text: string, alert: boolean): void;
};

/**
 * Die Meldungen, solange das Bauteil eingehängt ist: Es hört so lange auf die Meldungen der Engine (Konfliktkopie, Fehler beim
 * Abgleich), und sie bleiben, bis man sie schließt. Ein Hinweis, der nur informiert, verschwindet nach 8 Sekunden von selbst.
 * `startNotice` ist der Hinweis zum Start (zum Beispiel, dass der Zugang bald abläuft): Er steht wie jede Meldung da, bis man ihn
 * schließt, und kommt nicht wieder, solange sich sein Text nicht ändert. Ein neuer Text ersetzt den alten, `null` nimmt ihn weg.
 */
export function useMeldungen(engine: Pick<SyncEngine, 'onConflict' | 'onError'>, startNotice: string | null | undefined): Meldungen {
  const [notes, setNotes] = useState<Note[]>([]);
  const lastId = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const announce = useCallback((text: string, alert: boolean) => {
    const id = ++lastId.current;
    // Dieselbe Meldung nur einmal: Ein Fehler, der sich wiederholt, soll die Leiste nicht füllen.
    setNotes((list) => (list.some((n) => n.text === text) ? list : [...list, { id, text, alert }]));
    if (alert) return;
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setNotes((list) => list.filter((n) => n.id !== id));
    }, INFO_MS);
    timers.current.add(timer);
  }, []);
  useEffect(() => {
    const running = timers.current;
    return () => {
      for (const timer of running) clearTimeout(timer);
      running.clear();
    };
  }, []);

  // Der Hinweis zum Start läuft nur, wenn sich sein Text ändert (nicht bei jeder Seite): Wer ihn geschlossen hat, sieht ihn
  // beim Blättern nicht wieder. Ein neuer Text ersetzt den alten, auch wenn der noch offen ist.
  useEffect(() => {
    const id = ++lastId.current;
    setNotes((list) => {
      const rest = list.filter((n) => !n.start);
      if (startNotice) return [...rest, { id, text: startNotice, alert: false, start: true }];
      return rest.length === list.length ? list : rest;
    });
  }, [startNotice]);

  // Vor dem ersten Zeichnen und nicht danach: Die Engine ist beim Start schon am Abgleichen, und eine Meldung, die vor
  // dem Anmelden kommt, ginge verloren.
  useLayoutEffect(() => {
    const conflict = ({ copyPath }: { copyPath: string }) => announce(`Konfliktkopie angelegt: ${fileName(copyPath)}`, true);
    // Der Fehler kann beim Hochladen und beim Lesen kommen, darum heißt es „Abgleich“. Ohne Datei bleibt der Text allgemein.
    const failed = ({ path }: { path: string }) => announce(path ? `Abgleich hat nicht geklappt: ${fileName(path)}` : FAILED_WITHOUT_FILE, true);
    engine.onConflict = conflict;
    engine.onError = failed;
    return () => {
      if (engine.onConflict === conflict) engine.onConflict = undefined;
      if (engine.onError === failed) engine.onError = undefined;
    };
  }, [engine, announce]);

  const liste = notes.length > 0 && (
    <div class="meldungen">
      {notes.map((n) => (
        <div key={n.id} class="meldung" role={n.alert ? 'alert' : 'status'}>
          <span>{n.text}</span>
          <button type="button" class="tb" aria-label="Hinweis schließen" onClick={() => setNotes((list) => list.filter((x) => x.id !== n.id))}>
            ×
          </button>
        </div>
      ))}
    </div>
  );

  return { liste, announce };
}
