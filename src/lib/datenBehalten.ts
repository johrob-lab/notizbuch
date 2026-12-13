/**
 * Bittet den Browser einmal, die Daten dieser App zu behalten (Safari räumt sonst ungenutzte Seiten nach einiger Zeit ab).
 * Wartet nicht auf die Antwort, weil Safari unter Umständen nachfragt und die App auch ohne Antwort läuft. Wirft nie, auch nicht,
 * wenn `persist` sofort einen Fehler wirft, und lässt kein abgelehntes Versprechen unbehandelt.
 */
export function datenBehalten(): void {
  try {
    Promise.resolve(navigator.storage?.persist?.()).catch(() => undefined);
  } catch {
    // Der Browser kann nicht oder will nicht: Die App läuft trotzdem.
  }
}
