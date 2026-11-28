// Schlüssel für eine Menge von Strichen. Diese Datei hat absichtlich keine Imports: `svg.ts` nutzt sie, und `layouts.ts`
// nutzt `svg.ts`. Jeder Import hier könnte einen Kreis schließen.

/** Die `id`s sortiert und mit einem Leerzeichen verbunden. Dieselbe Menge ergibt denselben Schlüssel, egal in welcher Reihenfolge. */
export function strichSchluessel(ids: readonly string[]): string {
  return [...ids].sort().join(' ');
}
