import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { STALE_NOTICE, tickLine } from '../lib/briefingEdit';
import { dailyNotePath } from '../lib/filenames';
import { splitBase, vorbereitetFuer, type VorbereitetBlock } from '../lib/vorbereitet';
import type { SyncEngine } from '../sync/engine';
import { normalizePath } from '../sync/paths';
import type { Meldung } from './KartenHinweise';
import { announceNoteWrite, noteQueue, onNoteWrite } from './noteQueue';
import { retryCues } from './retryCues';
import { FAILED } from './texts';

// Die vorbereiteten Punkte einer Besprechung für beide Ansichten: die Handschrift auf Notizseiten (`VorbereitetCard`) und die Karte
// hinter dem Knopf im Kopf von Tabellenseiten (`VorbereitetKnopf`). Der Haken liest die Tagesnotiz der Besprechung, liest neu, wenn
// ein anderes Gerät sie ändert oder jemand auf diesem Gerät sie schreibt, und hakt eine Zeile ab: wie in der Karte „Morgenbriefing“,
// durch dieselbe Warteschlange. Ließ sich die Notiz nicht lesen, gibt es einen neuen Versuch, sobald es Sinn hat (`retryCues`).

const NOTICE_MS = 8000;

/** Was beide Ansichten von den vorbereiteten Punkten wissen müssen. */
export type Vorbereitet = {
  /** Der Block dieser Besprechung, `null` ohne (auch solange die Tagesnotiz nicht gelesen ist). */
  block: VorbereitetBlock | null;
  phase: 'laden' | 'bereit' | 'fehler';
  /** Im zweiten Fenster eines Geräts (die Engine liest nur) hakt nichts ab. */
  locked: boolean;
  /** Was die Ansicht nach einem Haken sagt: die Zeile hat sich geändert (`hinweis`), oder das Schreiben ist gescheitert (`fehler`). */
  hinweis: Meldung | null;
  fehler: Meldung | null;
  /** Hakt die Zeile `line` der Tagesnotiz ab oder wieder auf, wenn sie dort noch `source` heißt. */
  onToggle(line: number, source: string): void;
};

export function useVorbereitet(engine: SyncEngine, base: string): Vorbereitet {
  const day = splitBase(base)?.day ?? null;
  const path = day === null ? null : dailyNotePath(day);
  const locked = engine.readOnly;
  const [text, setText] = useState<string | null>(null);
  const [phase, setPhase] = useState<'laden' | 'bereit' | 'fehler'>('laden');
  const [hinweis, setHinweis] = useState<Meldung | null>(null);
  const [fehler, setFehler] = useState<Meldung | null>(null);
  const gone = useRef(false);

  const reload = () => {
    if (path === null) return Promise.resolve();
    return noteQueue(engine, path)(async () => {
      try {
        const { text: latest, unknown } = await engine.lookup(path);
        if (gone.current) return;
        if (unknown) {
          setPhase((now) => (now === 'bereit' ? now : 'fehler'));
          return;
        }
        setText(latest);
        setPhase('bereit');
      } catch {
        if (!gone.current) setPhase((now) => (now === 'bereit' ? now : 'fehler'));
      }
    });
  };

  useEffect(() => {
    gone.current = false;
    void reload();
    if (path === null) return;
    const stop = engine.addRemoteChangeListener((paths) => {
      if (paths.some((changed) => normalizePath(changed) === path)) void reload();
    });
    const stopWrites = onNoteWrite(engine, (written) => written === path && void reload());
    return () => {
      gone.current = true;
      stop();
      stopWrites();
    };
    // `reload` hängt nur von `engine` und `path` ab.
  }, [engine, path]);

  useEffect(() => {
    if (phase !== 'fehler') return;
    return retryCues(() => void reload());
  }, [phase, engine, path]);

  // Jede Meldung hat ihre eigene Uhr.
  useEffect(() => {
    if (!hinweis) return;
    const timer = setTimeout(() => setHinweis(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [hinweis]);

  useEffect(() => {
    if (!fehler) return;
    const timer = setTimeout(() => setFehler(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [fehler]);

  const block = useMemo(() => vorbereitetFuer(text, base), [text, base]);

  const onToggle = (line: number, source: string) => {
    if (path === null || locked || phase !== 'bereit') return;
    const optimistic = text === null ? null : tickLine(text, line, source);
    if (optimistic?.ok) setText(optimistic.text);
    void noteQueue(engine, path)(async () => {
      try {
        const { text: latest, unknown } = await engine.lookupFresh(path);
        if (unknown) throw new Error('offline');
        const result = tickLine(latest, line, source);
        if (!result.ok) {
          if (!gone.current) {
            setText(latest);
            setHinweis({ text: STALE_NOTICE });
          }
          return;
        }
        await engine.write(path, result.text, 'md');
        if (!gone.current) setText(result.text);
        announceNoteWrite(engine, path);
      } catch {
        if (gone.current) return;
        setFehler({ text: FAILED });
        try {
          const { text: latest, unknown } = await engine.lookup(path);
          if (!unknown && !gone.current) setText(latest);
        } catch {
          // Was die Ansicht zeigt, bleibt.
        }
      }
    });
  };

  return { block, phase, locked, hinweis, fehler, onToggle };
}
