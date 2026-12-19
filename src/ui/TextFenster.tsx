import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { GestureFilter } from '../ink/gestures';
import { FAILURE_TEXT } from '../ki/claude';
import type { AuswahlAntwort } from '../lesen/auswahlLesen';
import { watchHand } from './palmGuard';
import { schluckeKlickNachStift, useActivation, type Pressable } from './pointerBits';
import { AUSWAHL_OHNE_BILD, AUSWAHL_ZU_GROSS } from './texts';
import { unterDieLeiste } from './unterDerLeiste';
import { textKopieren } from './zwischenablage';

// Das Fenster zu „Als Text kopieren“: Claude liest die Auswahl, der Text steht in einem Feld zum Ausbessern, „Kopieren“ legt ab, was im
// Feld steht. Es liegt außerhalb der Bühne, ein Stiftstrich darauf wird nie Tinte, vor der aufliegenden Hand schützt dasselbe Tor wie
// die Seite (`watchHand`, wie bei „Frag Claude“). Die Knöpfe lösen wie die des Menüs der Auswahl aus (`useActivation`, synchron beim
// Abheben): Nur so darf die Zwischenablage noch im Tipp beschrieben werden.

/** Das Ergebnis des Lesens: die Antwort von Claude oder, dass das Bild der Auswahl gar nicht erst entstand. */
export type LeseErgebnis = AuswahlAntwort | { ok: false; grund: 'bild' };

const TEXT_FORM = 'Claude hat keinen Text gefunden.';
const TEXT_KOPIERT = 'Der Text ließ sich nicht kopieren.';

/** Der Satz zu einem Fehler des Lesens. */
export function fehlerText(grund: Exclude<LeseErgebnis, { ok: true }>['grund']): string {
  if (grund === 'bild') return AUSWAHL_OHNE_BILD;
  if (grund === 'zuGross') return AUSWAHL_ZU_GROSS;
  if (grund === 'form') return TEXT_FORM;
  return FAILURE_TEXT[grund];
}

/** Ein Knopf des Fensters und was er tut. `zeiger`: Ein Zeiger hat ihn ausgelöst (Stift, Finger, Maus), nicht die Tastatur. */
type Knopf = Pressable & { run(zeiger: boolean): void };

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
  const root = useRef<HTMLDivElement>(null);
  const [stand, setStand] = useState<LeseErgebnis | null>(null);
  const [kopierFehler, setKopierFehler] = useState(false);
  const feld = useRef<HTMLTextAreaElement>(null);
  // Wer das Fenster zeichnet, darf `lesen` und die Rückrufe später ändern, ohne dass neu gelesen wird.
  const leser = useRef(lesen);
  leser.current = lesen;
  // Was auf dem Fenster geschieht, fragt immer das Tor, das gerade gilt.
  const filterNow = useRef(filter);
  filterNow.current = filter;

  // Die Hand, die beim Schreiben aufliegt, setzt den Fokus nicht ins Feld (am iPad bliebe die Tastatur zu), und ein Stift auf dem
  // Fenster meldet sich beim Tor wie auf der Seite.
  useLayoutEffect(() => watchHand(root.current!, () => filterNow.current), []);
  // Unter der Leiste, auch wenn sie umbricht; ohne Leiste (Vollbild) bleibt es bei der Oberkante aus dem Stilblatt.
  useLayoutEffect(() => unterDieLeiste(root.current!), []);

  useEffect(() => {
    const abbruch = new AbortController();
    const zeigen = (e: LeseErgebnis) => {
      if (!abbruch.signal.aborted) setStand(e);
    };
    // Scheitert das Lesen unerwartet, steht wie bei „Frag Claude“ „nicht erreichbar“ da, statt dass „Claude liest …“ stehen bleibt.
    void leser.current(abbruch.signal).then(zeigen, () => zeigen({ ok: false, grund: 'unavailable' }));
    return () => abbruch.abort();
  }, []);

  /**
   * Das Fenster geht durch einen Knopf zu. Nach dem Tipp eines Zeigers schickt der Browser noch einen Klick an dieselbe Stelle: Ist das
   * Fenster dann weg, träfe er, was darunter liegt (eine Karte, einen Tag). Darum erreicht er niemanden (`schluckeKlickNachStift`, wie
   * bei der Leiste). Die Tastatur klickt ohne Zeiger, danach kommt nichts.
   */
  const zu = (zeiger: boolean, dann: () => void) => {
    if (zeiger) schluckeKlickNachStift();
    dann();
  };
  // Der Aufruf an die Zwischenablage steht im selben Zug wie der Tipp: Vorher wird nichts abgewartet.
  // Solange kopiert wird und nachdem es klappte, tut ein weiterer Tipp nichts (sonst ginge der Text zweimal ab und das Fenster zweimal zu).
  const kopiert = useRef(false);
  const kopieren = (zeiger: boolean) => {
    if (kopiert.current) return;
    kopiert.current = true;
    const text = feld.current?.value ?? '';
    void textKopieren(text).then((ok) => {
      if (ok) zu(zeiger, onKopiert);
      else {
        kopiert.current = false;
        setKopierFehler(true);
      }
    });
  };
  // Stift, Finger und Maus lösen beim Abheben aus (`onPointerUp`), die Tastatur mit einem Klick ohne Zeiger (siehe `useActivation`).
  const vomZeiger = useRef(false);
  const press = useActivation<Knopf>(filter, (b) => b.run(vomZeiger.current));
  const knopf = (b: Knopf) => {
    const ereignisse = press(b);
    return {
      ...ereignisse,
      onPointerUp: (e: PointerEvent) => {
        vomZeiger.current = true;
        try {
          ereignisse.onPointerUp(e);
        } finally {
          vomZeiger.current = false;
        }
      },
    };
  };
  const schliessen = (zeiger: boolean) => zu(zeiger, onSchliessen);

  return (
    <div ref={root} class="text-fenster" role="dialog" aria-label="Als Text">
      <h2>Als Text</h2>
      {stand === null && <p role="status">Claude liest …</p>}
      {stand?.ok === true && (
        <>
          <textarea ref={feld} class="text-feld" aria-label="Text" rows={8} defaultValue={stand.text} />
          {stand.unsicher.length > 0 && <p class="text-pruefen">Bitte prüfen: {stand.unsicher.join(', ')}</p>}
          {stand.kosten !== null && <p class="frag-kosten">{stand.kosten}</p>}
          {kopierFehler && <p role="alert">{TEXT_KOPIERT}</p>}
          <div class="text-knoepfe">
            <button type="button" class="knopf" {...knopf({ key: 'abbrechen', run: schliessen })}>
              Abbrechen
            </button>
            <button type="button" class="knopf primaer" {...knopf({ key: 'kopieren', run: kopieren })}>
              Kopieren
            </button>
          </div>
        </>
      )}
      {stand?.ok === false && (
        <>
          <p role="alert">{fehlerText(stand.grund)}</p>
          <div class="text-knoepfe">
            <button type="button" class="knopf" {...knopf({ key: 'schliessen', run: schliessen })}>
              Schließen
            </button>
          </div>
        </>
      )}
      {stand === null && (
        <div class="text-knoepfe">
          <button type="button" class="knopf" {...knopf({ key: 'abbrechen', run: schliessen })}>
            Abbrechen
          </button>
        </div>
      )}
    </div>
  );
}
