import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { fundstellen, suchen, type Treffer } from '../../gehirn/suche';
import { formatDayLong, type Day } from '../../lib/dates';
import { LeseText } from '../LeseText';
import type { KopieHaken } from '../useKopie';
import { kopieZeile } from './handyText';

// Der Reiter „Suche“ am iPhone: die Suche aus „Frag Claude“ (src/gehirn/suche.ts) in der Kopie der Notizen, ohne KI. Gesucht wird erst
// beim Abschicken. Ein Tipp auf einen Treffer öffnet die Notiz zum Lesen, „Zurück zur Liste“ führt zur selben Liste an dieselbe Stelle.

type Ergebnis = { anfrage: string; treffer: Treffer[]; weitere: number; keineKopie: boolean };

/** Der Titel eines Treffers: bei einer Tagesnotiz der Tag, sonst der Dateiname ohne Endung. */
const titel = (t: Treffer): string => (t.tag ? formatDayLong(t.tag) : (t.path.split('/').pop() ?? t.path).replace(/\.[^.]*$/, ''));

/** Setzt die Stellen, die die Suche gefunden hat (`fundstellen`), in `<mark>`. */
function markiert(zeile: string, anfrage: string): ComponentChildren {
  const stellen = fundstellen(zeile, anfrage);
  if (stellen.length === 0) return zeile;
  const teile: ComponentChildren[] = [];
  let ab = 0;
  stellen.forEach(([von, bis], i) => {
    if (von > ab) teile.push(zeile.slice(ab, von));
    teile.push(<mark key={i}>{zeile.slice(von, bis)}</mark>);
    ab = bis;
  });
  if (ab < zeile.length) teile.push(zeile.slice(ab));
  return teile;
}

type Props = {
  kopie: KopieHaken;
  heute: Day;
  /** Der Reiter ist gerade dran. Ist er es nicht, bleibt er versteckt eingehängt: Suchwort, Liste und offene Notiz bleiben stehen. */
  aktiv: boolean;
  /** Der Bereich, in dem Liste und Notiz scrollen (am iPhone der Inhalt der Handy-Ansicht). Ohne ihn scrollt die Suche nicht selbst. */
  bereich?: { readonly current: HTMLElement | null };
};

export function SucheReiter({ kopie, heute, aktiv, bereich }: Props): JSX.Element {
  const [eingabe, setEingabe] = useState('');
  const [ergebnis, setErgebnis] = useState<Ergebnis | null>(null);
  const [offen, setOffen] = useState<Treffer | null>(null);
  // Wo die Liste stand, als ein Treffer aufging, und wohin der Bereich nach dem nächsten Zeichnen soll (`null`: bleibt, wo er ist).
  const listenStelle = useRef(0);
  const ziel = useRef<number | null>(null);

  // Wer die Suche öffnet, bekommt die Kopie auf den neuesten Stand: beim ersten Zeigen und jedes Mal, wenn der Reiter wieder dran ist.
  useEffect(() => {
    if (aktiv) void kopie.auffrischen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aktiv]);

  // Notiz und Liste teilen sich den Bereich, der scrollt: Die Notiz beginnt oben (den Abschnitt des Treffers rückt LeseText danach in
  // Sicht), und zurück steht die Liste wieder da, wo man sie verlassen hat.
  useLayoutEffect(() => {
    const el = bereich?.current;
    if (ziel.current === null || !el) return;
    el.scrollTop = ziel.current;
    ziel.current = null;
  }, [offen]);

  const oeffnen = (t: Treffer) => {
    listenStelle.current = bereich?.current?.scrollTop ?? 0;
    ziel.current = 0;
    setOffen(t);
  };

  const zurueck = () => {
    ziel.current = listenStelle.current;
    setOffen(null);
  };

  const sucheMit = (anfrage: string) => {
    const dateien = kopie.jetzt()?.dateien() ?? [];
    if (dateien.length === 0) {
      setErgebnis({ anfrage, treffer: [], weitere: 0, keineKopie: true });
      return;
    }
    const { treffer, weitere } = suchen(dateien, { text: anfrage }, heute);
    setErgebnis({ anfrage, treffer, weitere, keineKopie: false });
  };

  const abschicken = (e: Event) => {
    e.preventDefault();
    const anfrage = eingabe.trim();
    if (anfrage === '') return;
    sucheMit(anfrage);
  };

  // Steht „Noch keine Kopie“ da und die Kopie ist fertig geladen und hat Dateien, suchen wir mit der Anfrage von damals noch einmal,
  // ohne neuen Tipp. Solange sie lädt, bleibt die Meldung stehen (die Zeile oben zeigt den Fortschritt), sonst suchten wir in Teilen.
  useEffect(() => {
    if (ergebnis?.keineKopie && !kopie.laeuft && (kopie.jetzt()?.dateien().length ?? 0) > 0) sucheMit(ergebnis.anfrage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kopie.stand, kopie.laeuft]);

  if (offen) {
    return (
      <div class="suche-lesen">
        {/* Bleibt beim Scrollen oben stehen (app.css): Auch weit unten in einer langen Notiz ist der Weg zurück da. */}
        <div class="suche-lesen-kopf">
          <button type="button" class="knopf" onClick={zurueck}>
            ‹ Zurück zur Liste
          </button>
        </div>
        <h2>{titel(offen)}</h2>
        <LeseText pfad={offen.path} text={kopie.jetzt()?.text(offen.path) ?? null} abschnitt={offen.abschnitt} />
      </div>
    );
  }

  return (
    <div class="suche">
      <p class="suche-stand" role="status">
        {kopieZeile(kopie.stand, kopie.laeuft, Date.now())}
      </p>
      <form class="suche-form" onSubmit={abschicken}>
        <label>
          Suchen in deinen Notizen
          <input type="search" enterkeyhint="search" value={eingabe} onInput={(e) => setEingabe(e.currentTarget.value)} />
        </label>
        <button type="submit" class="knopf">
          Suchen
        </button>
      </form>
      {ergebnis?.keineKopie && <p>Noch keine Kopie deiner Notizen. Öffne die Suche einmal mit Netz.</p>}
      {ergebnis && !ergebnis.keineKopie && ergebnis.treffer.length === 0 && <p>Keine Treffer</p>}
      {ergebnis && ergebnis.treffer.length > 0 && (
        <ul class="suche-treffer">
          {ergebnis.treffer.map((t, i) => (
            <li key={`${t.path}#${t.abschnitt}#${i}`}>
              <button type="button" class="suche-treffer-knopf" onClick={() => oeffnen(t)}>
                <strong>{titel(t)}</strong>
                {t.zeilen.map((z, j) => (
                  <span key={j} class="suche-zeile">
                    {markiert(z, ergebnis.anfrage)}
                  </span>
                ))}
              </button>
            </li>
          ))}
        </ul>
      )}
      {ergebnis && ergebnis.weitere > 0 && <p>{`${ergebnis.weitere} weitere Treffer. Mit mehr Wörtern wird die Suche genauer.`}</p>}
    </div>
  );
}
