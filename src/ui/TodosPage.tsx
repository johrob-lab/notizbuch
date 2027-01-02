import type { JSX } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';
import type { Day } from '../lib/dates';
import type { SyncEngine } from '../sync/engine';
import { PunkteListe } from './PunkteListe';

// Die Liste der offenen Punkte am iPad als eigene Seite (`#/todos`). Steht ein Thema in der Adresse (`#/todos/<Thema>`, dorthin führen
// die Themenknöpfe im Morgenbriefing), geht es auf und kommt ins Bild. Das gilt nur für einen neuen Tipp: Öffnet man aus der Liste einen
// Tag und geht zurück, ist es dieselbe Adresse, und die Liste soll dort stehen, wo sie war.
//
// Was neu ist, sagt der Verlauf des Browsers. Jeder Tipp auf einen Link legt einen Eintrag mit leerem `history.state` an. Die Seite
// vermerkt dort, dass sie das Thema gezeigt hat, und „zurück“ bringt den Eintrag samt Vermerk wieder. Der Vermerk überlebt auch ein
// Neuladen, die gemerkte Stelle der Liste aber nicht. Darum gilt nur ein Vermerk aus diesem Lauf der App.

/** Der Vermerk „Thema gezeigt“, in jedem Lauf der App ein anderer. */
const GEZEIGT = `Thema gezeigt ${Math.random()}`;

/** Die Seite „To-Dos“. `thema` ist das Thema aus der Adresse, leer ohne eines. */
export function TodosPage({ engine, heute, thema }: { engine: SyncEngine; heute: Day; thema: string }): JSX.Element {
  const [ziel, setZiel] = useState<{ thema: string; nr: number } | null>(null);
  // Vor dem ersten Bild (darum `useLayoutEffect`): Sonst stünde die Liste kurz an der alten Stelle.
  useLayoutEffect(() => {
    if (thema === '' || history.state === GEZEIGT) return;
    history.replaceState(GEZEIGT, '');
    setZiel((vorher) => ({ thema, nr: (vorher?.nr ?? 0) + 1 }));
  }, [thema]);
  return <PunkteListe engine={engine} heute={heute} ziel={ziel} />;
}
