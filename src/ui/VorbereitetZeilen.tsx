import type { VorbereitetZeile } from '../lib/vorbereitet';

// Die Zeilen der vorbereiteten Punkte, die beide Karten zeichnen (`VorbereitetCard` auf Notizseiten, `VorbereitetKnopf` auf
// Tabellenseiten): Titel, Aufgaben mit Kästchen und Text mit Punkt. Das `<ul>` darum bleibt in der Karte.

/** `hand`: das handgezeichnete Kästchen der Notizseiten. `glatt`: das glatte Kästchen der Karte hinter „Vorbereitet (n)“. */
export type Kaestchen = 'hand' | 'glatt';

type Props = {
  zeilen: VorbereitetZeile[];
  /** Alle Kästchen aus: Das Fenster liest nur, oder die Karte schreibt gerade. */
  gesperrt: boolean;
  kaestchen: Kaestchen;
  onToggle(line: number, source: string): void;
};

export function VorbereitetZeilen({ zeilen, gesperrt, kaestchen, onToggle }: Props) {
  return (
    <>
      {zeilen.map((zeile, index) => {
        if (zeile.art === 'aufgabe') {
          return (
            <li key={`${index}:${zeile.line}`} class={zeile.done ? 'aufgabe erledigt' : 'aufgabe'}>
              <button
                type="button"
                role="checkbox"
                class="haken"
                aria-checked={zeile.done}
                aria-label={zeile.text}
                disabled={gesperrt}
                onClick={() => onToggle(zeile.line, zeile.source)}
              >
                <svg viewBox="0 0 30 30" aria-hidden="true">
                  {kaestchen === 'hand' ? (
                    <>
                      <path class="kasten" d="M4 5.5 C10 4.2 19 4.6 26 5 C26.4 12 25.8 19 25.6 25.4 C18 26 11 25.6 4.4 25.8 C4 19 4.2 11 4 5.5 Z" />
                      {zeile.done && <path class="strich" d="M7.5 15.5 L13 21.5 L27 3.5" />}
                    </>
                  ) : (
                    <>
                      <rect class="kasten" x="4" y="4" width="22" height="22" rx="5" />
                      {zeile.done && <path class="strich" d="M8.5 15.5 L13 20 L22 9.5" />}
                    </>
                  )}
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
    </>
  );
}
