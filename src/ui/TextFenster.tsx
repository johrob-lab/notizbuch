import { useEffect, useRef, useState } from 'preact/hooks';
import type { GestureFilter } from '../ink/gestures';
import { FAILURE_TEXT } from '../ki/claude';
import type { AuswahlAntwort } from '../lesen/auswahlLesen';
import { useActivation, type Pressable } from './pointerBits';
import { textKopieren } from './zwischenablage';

// Das Fenster zu „Als Text kopieren“: Claude liest die Auswahl, der Text steht in einem Feld zum Ausbessern, „Kopieren“ legt ab, was im
// Feld steht. Es liegt außerhalb der Bühne, ein Stiftstrich darauf wird nie Tinte. Die Knöpfe lösen wie die des Menüs der Auswahl aus
// (`useActivation`, synchron beim Abheben): Nur so darf die Zwischenablage noch im Tipp beschrieben werden.

/** Das Ergebnis des Lesens: die Antwort von Claude oder, dass das Bild der Auswahl gar nicht erst entstand. */
export type LeseErgebnis = AuswahlAntwort | { ok: false; grund: 'bild' };

const TEXT_BILD = 'Das Bild der Auswahl ließ sich nicht erstellen.';
const TEXT_FORM = 'Claude hat keinen Text gefunden.';
const TEXT_KOPIERT = 'Der Text ließ sich nicht kopieren.';

/** Der Satz zu einem Fehler des Lesens. */
export function fehlerText(grund: Exclude<LeseErgebnis, { ok: true }>['grund']): string {
  if (grund === 'bild') return TEXT_BILD;
  if (grund === 'form') return TEXT_FORM;
  return FAILURE_TEXT[grund];
}

type Knopf = Pressable & { run(): void };

type Props = {
  /** Liest die Auswahl. Das Signal bricht ab, wenn das Fenster zugeht. */
  lesen(signal: AbortSignal): Promise<LeseErgebnis>;
  filter: GestureFilter;
  /** Das Fenster geht zu (Abbrechen, Schließen oder nach dem Kopieren). */
  onSchliessen(): void;
  /** Der Text liegt in der Zwischenablage. */
  onKopiert(): void;
};

export function TextFenster({ lesen, filter, onSchliessen, onKopiert }: Props) {
  const [stand, setStand] = useState<LeseErgebnis | null>(null);
  const [kopierFehler, setKopierFehler] = useState(false);
  const feld = useRef<HTMLTextAreaElement>(null);
  // Wer das Fenster zeichnet, darf `lesen` und die Rückrufe später ändern, ohne dass neu gelesen wird.
  const leser = useRef(lesen);
  leser.current = lesen;

  useEffect(() => {
    const abbruch = new AbortController();
    void leser.current(abbruch.signal).then((e) => {
      if (!abbruch.signal.aborted) setStand(e);
    });
    return () => abbruch.abort();
  }, []);

  // Der Aufruf an die Zwischenablage steht im selben Zug wie der Tipp: Vorher wird nichts abgewartet.
  const kopieren = () => {
    const text = feld.current?.value ?? '';
    void textKopieren(text).then((ok) => {
      if (ok) onKopiert();
      else setKopierFehler(true);
    });
  };
  const press = useActivation<Knopf>(filter, (b) => b.run());

  return (
    <div class="text-fenster" role="dialog" aria-label="Als Text">
      <h2>Als Text</h2>
      {stand === null && <p role="status">Claude liest …</p>}
      {stand?.ok === true && (
        <>
          <textarea ref={feld} class="text-feld" aria-label="Text" rows={8} defaultValue={stand.text} />
          {stand.unsicher.length > 0 && <p class="text-pruefen">Bitte prüfen: {stand.unsicher.join(', ')}</p>}
          {stand.kosten !== null && <p class="frag-kosten">{stand.kosten}</p>}
          {kopierFehler && <p role="alert">{TEXT_KOPIERT}</p>}
          <div class="text-knoepfe">
            <button type="button" class="knopf" {...press({ key: 'abbrechen', run: onSchliessen })}>
              Abbrechen
            </button>
            <button type="button" class="knopf primaer" {...press({ key: 'kopieren', run: kopieren })}>
              Kopieren
            </button>
          </div>
        </>
      )}
      {stand?.ok === false && (
        <>
          <p role="alert">{fehlerText(stand.grund)}</p>
          <div class="text-knoepfe">
            <button type="button" class="knopf" {...press({ key: 'schliessen', run: onSchliessen })}>
              Schließen
            </button>
          </div>
        </>
      )}
      {stand === null && (
        <div class="text-knoepfe">
          <button type="button" class="knopf" {...press({ key: 'abbrechen', run: onSchliessen })}>
            Abbrechen
          </button>
        </div>
      )}
    </div>
  );
}
