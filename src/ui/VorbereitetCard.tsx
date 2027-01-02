import '@fontsource/caveat/latin-500.css';
import '@fontsource/caveat/latin-700.css';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { eigeneSchrift, schriftStapel } from '../handschrift/eigeneSchrift';
import { MEETING_LINE, type Rect } from '../pages/layouts';
import type { SyncEngine } from '../sync/engine';
import { cardStyle } from './cardStyle';
import { KartenHinweise } from './KartenHinweise';
import { useVorbereitet } from './useVorbereitet';
import { VorbereitetZeilen } from './VorbereitetZeilen';

// Die vorbereiteten Punkte einer Besprechung: Was Claude in der Tagesnotiz unter `## Besprechungen (vorbereitet)`
// für diese Besprechung eingetragen hat, steht hier in einer Handschrift auf den Linien der Seite, in der Farbe des blauen
// Stifts. Die Karte ist durchsichtig und lässt den Stift durch: Geschrieben wird überall wie sonst, nur die Kästchen fangen
// einen Tipp ab und haken die Zeile in der Tagesnotiz ab (wie in der Karte „Morgenbriefing“, gleiche Warteschlange). In die
// Datei der Seite kommt nichts davon, die Abendroutine tippt es also auch nicht ab. Lesen und Abhaken teilt sie mit der Karte
// hinter dem Knopf auf Tabellenseiten (`useVorbereitet`).
//
// Passt nicht alles auf Seite 1, geht es auf Seite 2 weiter (und so fort): Jede Seite zeigt denselben Text, um so viele Linien
// nach oben geschoben, wie die Seiten davor fassen. Punkte, die ganz auf einer anderen Seite stehen, sind dabei unsichtbar und nehmen
// keinen Tipp an. Die letzte Linie einer Seite bleibt frei für den Hinweis, dass es weitergeht.
//
// Hat das Blatt „Eigene Handschrift“ Zeichen und ist der Schalter dafür in den Einstellungen an, steht der Text in der eigenen
// Schrift, Zeichen, die das Blatt nicht hat, in der fertigen. Die eigene Schrift kommt erst einen Moment nach dem Start und wechselt,
// wenn sich das Blatt ändert.

type Props = {
  engine: SyncEngine;
  /** Name der Besprechung ohne Seitennummer, zum Beispiel `2026-10-29 0800 Thema`. */
  base: string;
  /** Die Nummer dieser Seite der Besprechung. */
  seite: number;
  rect: Rect;
};

export function VorbereitetCard({ engine, base, seite, rect }: Props) {
  const { block, phase, locked, hinweis, fehler, onToggle } = useVorbereitet(engine, base);
  const [fill, setFill] = useState<{ leer: boolean; mehr: boolean }>({ leer: false, mehr: false });
  const list = useRef<HTMLUListElement>(null);
  // Die eigene Schrift, `null` ohne: Dann gilt die fertige aus app.css.
  const familie = eigeneSchrift.stand.value.familie;

  // Jede Seite fasst alle Linien bis auf die letzte. Gemessen wird am ganzen Text (das Verschieben ändert `offsetTop` nicht):
  // Endet er vor dieser Seite, zeigt sie nichts (unsichtbar, nicht weg: sonst gäbe es nichts mehr zu messen); geht er über sie
  // hinaus, sagt die letzte Linie, dass es weitergeht. Unsichtbar sind auch die Punkte, die ganz davor oder ganz danach stehen: Der
  // Ausschnitt allein genügt nicht, unter der letzten Zeile ragen schon die Spitzen der nächsten herein, und ein Tipp dorthin hakte
  // sie ab.
  //
  // Eine andere Schrift bricht anders um: die eigene, und die fertige, die beim ersten Gebrauch erst nach der Karte kommt. Darum
  // misst die Karte neu, sobald sich die Größe eines Punkts ändert. Sonst fehlte einer auf beiden Seiten.
  const room = rect[3] - MEETING_LINE;
  const offset = (seite - 1) * room;
  useLayoutEffect(() => {
    const items = Array.from(list.current?.children ?? []) as HTMLElement[];
    const messen = () => {
      const end = Math.max(0, ...items.map((li) => li.offsetTop + li.offsetHeight));
      setFill({ leer: end <= offset + 1, mehr: end > offset + room + 1 });
      for (const li of items) {
        // Die Mitte seiner ersten und seiner letzten Linie: Die Zeilen stehen etwas höher als der Ausschnitt (app.css).
        const erste = li.offsetTop + MEETING_LINE / 2;
        const letzte = li.offsetTop + li.offsetHeight - MEETING_LINE / 2;
        li.style.visibility = letzte < offset || erste > offset + room ? 'hidden' : '';
      }
    };
    messen();
    const observer = new ResizeObserver(messen);
    for (const li of items) observer.observe(li);
    return () => observer.disconnect();
  }, [block, offset, room, familie]);

  if (!block || block.zeilen.length === 0) return null;

  // Auf Seite 1 darf die Schrift oben über die Karte hinaus (app.css, `erste-seite`), auf den Folgeseiten nicht.
  return (
    <section class={seite === 1 ? 'karte vorbereitet erste-seite' : 'karte vorbereitet'} aria-label="Vorbereitete Punkte" style={{ ...cardStyle(rect), ...(familie ? { fontFamily: schriftStapel(familie) } : {}), ...(fill.leer ? { visibility: 'hidden' } : {}) }}>
      <div class="zeilen" style={{ height: `${room}px` }}>
      <ul ref={list} style={offset > 0 ? { transform: `translateY(-${offset}px)` } : undefined}>
        <VorbereitetZeilen zeilen={block.zeilen} gesperrt={locked || phase !== 'bereit'} kaestchen="hand" onToggle={onToggle} />
      </ul>
      </div>
      {fill.mehr && <p class="mehr">weiter auf Seite {seite + 1}</p>}
      <KartenHinweise hinweis={hinweis} fehler={fehler} />
    </section>
  );
}
