// Die zwei Meldezeilen unter den Karten (Morgenbriefing, Vorbereitet auf Notizseiten und hinter dem Knopf): ein Hinweis in der
// Statuszeile, ein Fehler in der Alarmzeile. Die Meldungen bleiben im Baum, auch wenn sie leer sind: Eine Meldung, die erst später
// erscheint, liest die Sprachausgabe nur dann vor.

export function KartenHinweise({ notice }: { notice: { text: string; alert: boolean } | null }) {
  return (
    <>
      <p class="karten-hinweis" role="status">
        {notice && !notice.alert ? notice.text : ''}
      </p>
      <p class="karten-hinweis fehler" role="alert">
        {notice?.alert ? notice.text : ''}
      </p>
    </>
  );
}
