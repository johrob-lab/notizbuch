import { signal } from '@preact/signals';
import type { AblageInhalt } from '../ink/lasso';
import { ablageAus, ablageText } from '../lib/ablage';
import type { SyncEngine } from '../sync/engine';

// Das Kopierte des Lassos: sofort im Signal, dazu im Speicherbereich `meta` abgelegt, damit es einen Neustart überlebt.

export const ablage = signal<AblageInhalt | null>(null);

/** Die Engine, für die das Signal gilt, und ein Zähler, der jedes Setzen und jeden Wechsel zählt (für späte Antworten). */
let geladenFuer: object | null = null;
let stand = 0;

/** Liest die Ablage einmal je Engine. Eine Antwort gilt nur, wenn inzwischen weder eine andere Engine noch `merkeAblage` dran war. */
export async function ladeAblage(engine: Pick<SyncEngine, 'readAblage'>): Promise<void> {
  if (geladenFuer === engine) return;
  geladenFuer = engine;
  const mein = ++stand;
  ablage.value = null;
  let roh: string | null = null;
  try {
    roh = await engine.readAblage();
  } catch {
    roh = null;
  }
  if (mein !== stand) return;
  ablage.value = ablageAus(roh);
}

/** Zeigt die Kopie sofort und legt sie ab. Ein Fehler beim Schreiben wird geschluckt, das Signal bleibt. */
export async function merkeAblage(engine: Pick<SyncEngine, 'writeAblage'>, a: AblageInhalt): Promise<void> {
  stand++;
  ablage.value = a;
  try {
    await engine.writeAblage(ablageText(a));
  } catch {
    // Das Kopierte bleibt für diese Sitzung sichtbar, nur der Neustart verliert es.
  }
}
