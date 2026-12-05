import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { GestureFilter } from '../ink/gestures';
import { knopfText } from '../lib/vorbereitet';
import type { SyncEngine } from '../sync/engine';
import { watchHand } from './palmGuard';
import { useVorbereitet } from './useVorbereitet';

// Die vorbereiteten Punkte auf einer Tabellenseite der Besprechung. Die Handschrift der Notizseiten (`VorbereitetCard`) läge hier
// quer über Spalten und Zeilen der Tabelle, darum steht im Kopf neben „Für Excel herunterladen“ ein Knopf: „Vorbereitet (n)“ mit n
// offenen Aufgaben, „Vorbereitet ✓“, wenn alle abgehakt sind, nur „Vorbereitet“ ohne Aufgaben, ohne vorbereitete Punkte kein Knopf.
// Ein Tipp öffnet eine Karte mit allen Punkten der Besprechung in normaler Schrift, auf jeder Tabellenseite gleich. Ihre Kästchen
// haken ab wie die Handschrift (`useVorbereitet`: Tagesnotiz, gleiche Warteschlange). „Schließen“, ein zweiter Tipp auf den Knopf
// oder Escape (in der Karte oder am Knopf) schließen sie, nach „Schließen“ und Escape in der Karte geht der Fokus zurück an den Knopf.
//
// Die Karte hängt unter dem Kopf über der Bühne (app.css). Sie liegt nicht auf der Schreibfläche: Wo sie liegt, schreibt der Stift
// nicht. Die Hand, die beim Schreiben auf ihr aufliegt, hält das Tor der Seite ab wie im Fenster „Frag Claude“ (`watchHand`): Was
// der Browser aus ihrem Tipp macht, hakt nichts ab.

type Props = {
  engine: SyncEngine;
  /** Name der Besprechung ohne Seitennummer, zum Beispiel `2026-10-29 0800 Thema`. */
  base: string;
  /** Das Tor gegen Handballen der Seite (`KopfTools.filter`). */
  filter: GestureFilter;
};

export function VorbereitetKnopf({ engine, base, filter }: Props) {
  const { block, phase, locked, notice, onToggle } = useVorbereitet(engine, base);
  const [offen, setOffen] = useState(false);
  const id = useId();
  const knopf = useRef<HTMLButtonElement>(null);
  const karte = useRef<HTMLElement>(null);
  // Was auf der Karte geschieht, fragt immer das Tor, das gerade gilt.
  const filterNow = useRef(filter);
  filterNow.current = filter;
  const text = knopfText(block);
  const zeigt = offen && text !== null;

  useLayoutEffect(() => {
    const el = karte.current;
    if (!el) return;
    return watchHand(el, () => filterNow.current);
  }, [zeigt]);

  if (text === null || !block) return null;

  const schliessen = () => {
    setOffen(false);
    knopf.current?.focus();
  };

  return (
    <>
      <button
        ref={knopf}
        type="button"
        class="knopf"
        aria-expanded={zeigt}
        aria-controls={zeigt ? id : undefined}
        onClick={() => setOffen((jetzt) => !jetzt)}
        onKeyDown={(e) => {
          // Escape am Knopf schließt die offene Karte, der Fokus bleibt auf dem Knopf.
          if (e.key !== 'Escape' || e.defaultPrevented || !zeigt) return;
          e.preventDefault();
          setOffen(false);
        }}
      >
        {text}
      </button>
      {zeigt && (
        <section
          ref={karte}
          id={id}
          class="vorbereitet-karte"
          aria-label="Vorbereitete Punkte"
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            e.preventDefault();
            schliessen();
          }}
        >
          <ul>
            {block.zeilen.map((zeile, index) => {
              if (zeile.art === 'aufgabe') {
                return (
                  <li key={`${index}:${zeile.line}`} class={zeile.done ? 'aufgabe erledigt' : 'aufgabe'}>
                    <button
                      type="button"
                      role="checkbox"
                      class="haken"
                      aria-checked={zeile.done}
                      aria-label={zeile.text}
                      disabled={locked || phase !== 'bereit'}
                      onClick={() => onToggle(zeile.line, zeile.source)}
                    >
                      <svg viewBox="0 0 30 30" aria-hidden="true">
                        <rect class="kasten" x="4" y="4" width="22" height="22" rx="5" />
                        {zeile.done && <path class="strich" d="M8.5 15.5 L13 20 L22 9.5" />}
                      </svg>
                    </button>
                    <span>{zeile.text}</span>
                  </li>
                );
              }
              return (
                <li key={`${index}:${zeile.art}`} class={zeile.art}>
                  {zeile.art === 'text' && <span class="punkt" aria-hidden="true" />}
                  <span>{zeile.text}</span>
                </li>
              );
            })}
          </ul>
          <p class="karten-hinweis" role="status">
            {notice && !notice.alert ? notice.text : ''}
          </p>
          <p class="karten-hinweis fehler" role="alert">
            {notice?.alert ? notice.text : ''}
          </p>
          <div class="vorbereitet-knoepfe">
            <button type="button" class="knopf" onClick={schliessen}>
              Schließen
            </button>
          </div>
        </section>
      )}
    </>
  );
}
