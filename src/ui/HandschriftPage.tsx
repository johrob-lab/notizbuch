import type { JSX } from 'preact';
import { useMemo, useRef } from 'preact/hooks';
import { blattGeaendert, eigeneSchrift, schriftStapel } from '../handschrift/eigeneSchrift';
import type { Page } from '../ink/types';
import { HANDSCHRIFT_PFAD } from '../lib/filenames';
import { VORSCHAU_SATZ, VORSCHAU_TEXT } from '../pages/handschrift';
import { handschriftLayout } from '../pages/layouts';
import { cardStyle } from './cardStyle';
import { PageView, type PageProps } from './PageView';

// Das Alphabet-Blatt „Eigene Handschrift“: eine Seite zum Schreiben wie jede andere, ein Kästchen je Zeichen. Jede Änderung der
// Striche geht an die eigene Schrift, die daraus kurz danach neu entsteht. Unten steht die Vorschau: der Probesatz in der eigenen
// Schrift oder, solange es keine gibt, in der fertigen. Das Blatt geht nie an Claude: kein „Frag Claude“, kein „Prüfen“ und im
// Menü des Lassos kein „Als Text kopieren“ und kein „Claude fragen“.

/** Der Probesatz in Schrift, Größe und Farbe der vorbereiteten Punkte. Er lässt Stift und Finger durch. */
function Vorschau() {
  const familie = eigeneSchrift.stand.value.familie;
  return (
    <section class="karte vorschau-handschrift" aria-label="Vorschau eigene Handschrift" style={{ ...cardStyle(VORSCHAU_TEXT), ...(familie ? { fontFamily: schriftStapel(familie) } : {}) }}>
      <p>{VORSCHAU_SATZ}</p>
    </section>
  );
}

export function HandschriftPage({ ask: _ask, ki: _ki, pruefen: _pruefen, ...rest }: PageProps): JSX.Element {
  // Ein Layout für die ganze Zeit, die die Seite offen ist: Ein neues baute die Fläche neu.
  const layout = useMemo(() => handschriftLayout(), []);
  // Beim Aufbau zeigt die Fläche die leere Seite, bevor sie die Datei gelesen hat (und wenn das nicht gelingt, bleibt es dabei).
  // Das ist kein leeres Blatt: Die Schrift ginge weg und entstünde neu, ohne dass sich etwas geändert hat. Eine leere Seite zählt
  // darum erst, wenn vorher eine mit Strichen da war. Das Blatt aus der Datei kennt die Schrift schon (`useEigeneSchrift`).
  const mitStrichen = useRef(false);
  const onStrokes = (page: Page) => {
    if (!page.strokes.length && !mitStrichen.current) return;
    mitStrichen.current = true;
    blattGeaendert(page.strokes);
  };
  return <PageView {...rest} layout={layout} path={HANDSCHRIFT_PFAD} overlay={<Vorschau />} onStrokes={onStrokes} />;
}
