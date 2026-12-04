import '@fontsource/caveat/latin-500.css';
import '@fontsource/caveat/latin-700.css';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { MEETING_LINE, type Rect } from '../pages/layouts';
import type { SyncEngine } from '../sync/engine';
import { cardStyle } from './cardStyle';
import { useVorbereitet } from './useVorbereitet';

// Die vorbereiteten Punkte einer Besprechung: Was Claude in der Tagesnotiz unter `## Besprechungen (vorbereitet)`
// für diese Besprechung eingetragen hat, steht hier in einer Handschrift auf den Linien der Seite, in der Farbe des blauen
// Stifts. Die Karte ist durchsichtig und lässt den Stift durch: Geschrieben wird überall wie sonst, nur die Kästchen fangen
// einen Tipp ab und haken die Zeile in der Tagesnotiz ab (wie in der Karte „Morgenbriefing“, gleiche Warteschlange). In die
// Datei der Seite kommt nichts davon, die Abendroutine tippt es also auch nicht ab. Lesen und Abhaken teilt sie mit der Karte
// hinter dem Knopf auf Tabellenseiten (`useVorbereitet`).
//
// Passt nicht alles auf Seite 1, geht es auf Seite 2 weiter (und so fort): Jede Seite zeigt denselben Text, um so viele Linien
// nach oben geschoben, wie die Seiten davor fassen. Die letzte Linie einer Seite bleibt frei für den Hinweis, dass es weitergeht.

type Props = {
  engine: SyncEngine;
  /** Name der Besprechung ohne Seitennummer, zum Beispiel `2026-10-29 0800 Thema`. */
  base: string;
  /** Die Nummer dieser Seite der Besprechung. */
  seite: number;
  rect: Rect;
};

export function VorbereitetCard({ engine, base, seite, rect }: Props) {
  const { block, phase, locked, notice, onToggle } = useVorbereitet(engine, base);
  const [fill, setFill] = useState<{ leer: boolean; mehr: boolean }>({ leer: false, mehr: false });
  const list = useRef<HTMLUListElement>(null);

  // Jede Seite fasst alle Linien bis auf die letzte. Gemessen wird am ganzen Text (das Verschieben ändert `offsetTop` nicht):
  // Endet er vor dieser Seite, zeigt sie nichts (unsichtbar, nicht weg: sonst gäbe es nichts mehr zu messen); geht er über sie
  // hinaus, sagt die letzte Linie, dass es weitergeht.
  const room = rect[3] - MEETING_LINE;
  const offset = (seite - 1) * room;
  useLayoutEffect(() => {
    const items = Array.from(list.current?.children ?? []) as HTMLElement[];
    const end = Math.max(0, ...items.map((li) => li.offsetTop + li.offsetHeight));
    setFill({ leer: end <= offset + 1, mehr: end > offset + room + 1 });
  }, [block, rect, offset, room]);

  if (!block || block.zeilen.length === 0) return null;

  return (
    <section class="karte vorbereitet" aria-label="Vorbereitete Punkte" style={{ ...cardStyle(rect), ...(fill.leer ? { visibility: 'hidden' } : {}) }}>
      <div class="zeilen" style={{ height: `${room}px` }}>
      <ul ref={list} style={offset > 0 ? { transform: `translateY(-${offset}px)` } : undefined}>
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
                    <path class="kasten" d="M4 5.5 C10 4.2 19 4.6 26 5 C26.4 12 25.8 19 25.6 25.4 C18 26 11 25.6 4.4 25.8 C4 19 4.2 11 4 5.5 Z" />
                    {zeile.done && <path class="strich" d="M7.5 15.5 L13 21.5 L27 3.5" />}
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
      </div>
      {fill.mehr && <p class="mehr">weiter auf Seite {seite + 1}</p>}
      <p class="karten-hinweis" role="status">
        {notice && !notice.alert ? notice.text : ''}
      </p>
      <p class="karten-hinweis fehler" role="alert">
        {notice?.alert ? notice.text : ''}
      </p>
    </section>
  );
}
