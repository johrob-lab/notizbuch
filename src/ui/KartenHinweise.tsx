// Die zwei Meldezeilen unter den Karten (Morgenbriefing, Vorbereitet auf Notizseiten und hinter dem Knopf): ein Hinweis in der
// Statuszeile, ein Fehler in der Alarmzeile. Hinweis und Fehler stehen unabhängig voneinander da: Eine neue Meldung der einen Art
// verdrängt die der anderen nicht. Beide Zeilen bleiben im Baum, auch wenn sie leer sind: Eine Meldung, die erst später erscheint,
// liest die Sprachausgabe nur dann vor.

/** Eine Meldung der Karte. Ein neues Objekt mit gleichem Text lässt die Uhr der Karte neu laufen. */
export type Meldung = { text: string };

export function KartenHinweise({ hinweis, fehler }: { hinweis: Meldung | null; fehler: Meldung | null }) {
  return (
    <>
      <p class="karten-hinweis" role="status">
        {hinweis?.text ?? ''}
      </p>
      <p class="karten-hinweis fehler" role="alert">
        {fehler?.text ?? ''}
      </p>
    </>
  );
}
