// Was über der Seite liegt und Berührungen abfängt: Läuft der Stift beim Schreiben oder Radieren hinein, endet der Strich oder das
// Radieren an seinem Rand (siehe `InkSurface`). Der Stift ist eingefangen, seine Bewegungen kommen auch über einer Karte bei der
// Schreibfläche an. Darum fragt sie bei jedem Stiftpunkt, was an dieser Stelle zuoberst liegt.

/**
 * Was als Karte über der Seite zählt: die Karten der Tagesseite (auch das Morgenbriefing in der Großansicht), die Karte
 * „Vorbereitet“ unter dem Kopf einer Tabellenseite, das Fenster „Frag Claude“ und die Wortkarte beim Mitlesen. Die Handschrift der
 * vorbereiteten Punkte auf Notizseiten (`.karte.vorbereitet`) zählt nicht: Dort schreibt man weiter, auch quer über ihre Kästchen,
 * die als einziges in ihr Zeiger annehmen.
 */
export const DECKT = '.karte:not(.vorbereitet), .vorbereitet-karte, .frag-fenster, .wortkarte';

/**
 * Liegt an dieser Stelle des Bildschirms (Punkte wie `clientX` und `clientY`) zuoberst etwas nach `DECKT`? Eine Abfrage mit
 * `elementFromPoint`, kein Messen von Rechtecken. Was keine Zeiger annimmt (`pointer-events: none`) oder unsichtbar ist, liegt für
 * sie nicht dort.
 */
export function verdeckt(x: number, y: number): boolean {
  return document.elementFromPoint(x, y)?.closest(DECKT) != null;
}
