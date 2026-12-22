import { signal, type ReadonlySignal } from '@preact/signals';
import type { Stroke } from '../ink/types';
import { zeichenStriche } from '../pages/handschrift';

// Zustand und Ablauf der eigenen Schrift: wann gebaut wird und welche Schrift gilt. Ohne Browser, das Bauen und Laden
// kommt von außen (`SchriftBauer`).

/** `familie` ist die geladene Schrift (sonst `null`), `anzahl` die Zeichen auf dem Blatt (`null`, solange es nicht gelesen ist). */
export type SchriftStand = { familie: string | null; anzahl: number | null; fehler: string | null };

export const SCHRIFT_FEHLER = 'Die eigene Schrift geht gerade nicht.';

/** So lange nach der letzten Änderung des Blatts beginnt der Neubau. */
export const BAU_PAUSE_MS = 500;

export type SchriftBauer = {
  bauen(striche: readonly Stroke[]): Promise<ArrayBuffer>;
  /** Gibt das Entfernen der geladenen Schrift zurück. */
  laden(familie: string, datei: ArrayBuffer): Promise<() => void>;
};

export type Schrift = {
  readonly stand: ReadonlySignal<SchriftStand>;
  setzeBlatt(striche: readonly Stroke[] | 'unlesbar'): void;
  setzeAn(an: boolean): void;
  /** Vergisst Blatt und Schrift. Der Schalter bleibt, wie er ist. */
  zuruecksetzen(): void;
};

/** `schluessel` sind die sortierten Ids der Striche in den Kästchen: Gleicher Schlüssel, gleiche Schrift. */
type Blatt = { striche: Stroke[]; schluessel: string; anzahl: number };

export function createSchrift(bauer: SchriftBauer): Schrift {
  const stand = signal<SchriftStand>({ familie: null, anzahl: null, fehler: null });
  let an = false;
  let blatt: Blatt | 'unlesbar' | null = null;
  let geladen: { familie: string; entfernen: () => void } | null = null;
  // Der Schlüssel, dessen Ergebnis gilt (geladen oder gescheitert): Er wird nicht noch einmal gebaut.
  let fertig: string | null = null;
  let gescheitert = false;
  let pause: ReturnType<typeof setTimeout> | null = null;
  let baut = false;
  // Zählt die Rücksetzungen: Ein Bau von davor zählt nicht mehr.
  let runde = 0;
  let ladungen = 0;

  const melde = () => {
    const next: SchriftStand = {
      familie: geladen?.familie ?? null,
      anzahl: blatt === null || blatt === 'unlesbar' ? null : blatt.anzahl,
      fehler: blatt === 'unlesbar' || gescheitert ? SCHRIFT_FEHLER : null,
    };
    const now = stand.peek();
    if (next.familie !== now.familie || next.anzahl !== now.anzahl || next.fehler !== now.fehler) stand.value = next;
  };

  const entferne = () => {
    geladen?.entfernen();
    geladen = null;
  };

  /** Das Blatt, aus dem jetzt eine Schrift entstehen soll, sonst `null`. */
  const gewollt = (): Blatt | null => (an && blatt !== null && blatt !== 'unlesbar' && blatt.anzahl > 0 ? blatt : null);

  const stoppePause = () => {
    if (pause !== null) clearTimeout(pause);
    pause = null;
  };

  const starte = () => {
    stoppePause();
    pause = setTimeout(() => {
      pause = null;
      void baue();
    }, BAU_PAUSE_MS);
  };

  async function baue(): Promise<void> {
    const ziel = gewollt();
    // Immer nur ein Bau: Der laufende holt das am Ende nach.
    if (baut || !ziel || ziel.schluessel === fertig) return;
    baut = true;
    const start = runde;
    const gilt = () => start === runde && gewollt()?.schluessel === ziel.schluessel;
    // Was gerade läuft, für die Meldung in der Konsole, wenn es scheitert.
    let schritt: 'bauen' | 'laden' = 'bauen';
    try {
      const datei = await bauer.bauen(ziel.striche);
      if (gilt()) {
        schritt = 'laden';
        const familie = `Eigene Handschrift ${++ladungen}`;
        const entfernen = await bauer.laden(familie, datei);
        if (gilt()) {
          // Erst die neue ist da, dann geht die alte.
          entferne();
          geladen = { familie, entfernen };
          fertig = ziel.schluessel;
          gescheitert = false;
        } else entfernen();
      }
    } catch (fehler) {
      // Die Ursache (beim Bauen der Text aus dem Worker) zum Nachsehen am iPad.
      console.warn(`Die eigene Schrift ließ sich nicht ${schritt}.`, fehler);
      if (gilt()) {
        entferne();
        fertig = ziel.schluessel;
        gescheitert = true;
      }
    }
    baut = false;
    melde();
    // Läuft die Pause einer neueren Änderung noch, baut sie. Sonst ist sie während dieses Baus abgelaufen.
    if (pause === null) void baue();
  }

  const ohneSchrift = () => {
    stoppePause();
    entferne();
    fertig = null;
    gescheitert = false;
  };

  return {
    stand,
    setzeBlatt(striche) {
      if (striche === 'unlesbar') {
        blatt = 'unlesbar';
        ohneSchrift();
      } else {
        const je = zeichenStriche(striche);
        const inKaestchen = [...je.values()].flat();
        const schluessel = inKaestchen
          .map((s) => s.id)
          .sort()
          .join(' ');
        if (blatt !== null && blatt !== 'unlesbar' && blatt.schluessel === schluessel) return;
        blatt = { striche: inKaestchen, schluessel, anzahl: je.size };
        if (je.size === 0) ohneSchrift();
        else if (an) starte();
      }
      melde();
    },
    setzeAn(neu) {
      if (neu === an) return;
      an = neu;
      if (!an) ohneSchrift();
      else if (gewollt()) starte();
      melde();
    },
    zuruecksetzen() {
      runde++;
      blatt = null;
      ohneSchrift();
      melde();
    },
  };
}
