import type { ReadonlySignal } from '@preact/signals';
import type { View } from '../ink/gestures';
import { sperrenMonatsname } from '../lib/sperren';
import { SPERREN_GEOMETRIE, SPERREN_KOPF } from '../pages/sperren';
import { cardStyle } from './cardStyle';

/**
 * Oberkante der stehenden Monatskästchen in Seiteneinheiten, oder null, solange die Kästchen des Blatts oben noch zu sehen sind.
 * Sie liegen am oberen Rand der Bühne, höchstens bis über dem letzten Tag ihres Monats.
 */
export function stehenderKopfOben(ansicht: View | null, tage: number): number | null {
  if (!ansicht || ansicht.s <= 0) return null;
  const oben = -ansicht.y / ansicht.s;
  if (oben <= SPERREN_KOPF.oben) return null;
  const g = SPERREN_GEOMETRIE;
  return Math.min(oben, g.zeile0 + tage * g.zeilenhoehe - SPERREN_KOPF.hoehe);
}

/** Die zwei Monatskästchen der Sperrenseite, die beim Scrollen oben stehen bleiben. Ohne Eingabe: Finger und Stift gehen hindurch. */
export function MonatsKoepfe(p: { monate: readonly [string, string]; ansicht: ReadonlySignal<View | null> }) {
  const ansicht = p.ansicht.value; // das Signal zeichnet die Komponente bei jeder neuen Ansicht neu
  const g = SPERREN_GEOMETRIE;
  return (
    <>
      {p.monate.map((monat, c) => {
        const jahr = Number(monat.slice(0, 4));
        const tage = new Date(Date.UTC(jahr, Number(monat.slice(5, 7)), 0)).getUTCDate();
        const oben = stehenderKopfOben(ansicht, tage);
        if (oben === null) return null;
        return (
          <div key={monat} class="monatskopf" aria-hidden="true" style={cardStyle([g.spalten[c], oben, g.breite, SPERREN_KOPF.hoehe])}>
            {`${sperrenMonatsname(monat)} ${jahr}`}
          </div>
        );
      })}
    </>
  );
}
