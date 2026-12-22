import { useEffect } from 'preact/hooks';
import type { Stroke } from '../ink/types';
import { parsePage } from '../ink/svg';
import { HANDSCHRIFT_PFAD } from '../lib/filenames';
import type { SyncEngine } from '../sync/engine';
import { normalizePath } from '../sync/paths';
import { retryCues } from '../ui/retryCues';
import type { BauAntwort, BauAuftrag } from './schriftBau.worker';
import { createSchrift, type Schrift, type SchriftBauer } from './schriftStand';

// Die Browserseite der eigenen Schrift: der Worker, der baut, die `FontFace`, und der Haken, der das Blatt liest.

/** Der Schriftstapel ohne eigene Schrift. */
export const FERTIGE_SCHRIFT = "'Caveat', 'Bradley Hand', 'Segoe Print', cursive";

export function schriftStapel(familie: string): string {
  return `'${familie}', ${FERTIGE_SCHRIFT}`;
}

type Offen = { ja: (datei: ArrayBuffer) => void; nein: (fehler: Error) => void };

export function browserBauer(): SchriftBauer {
  let worker: Worker | null = null;
  const offen = new Map<number, Offen>();
  let nr = 0;

  const starte = (): Worker => {
    const neu = new Worker(new URL('./schriftBau.worker.ts', import.meta.url), { type: 'module' });
    neu.addEventListener('message', (e: MessageEvent<BauAntwort>) => {
      const antwort = e.data;
      const auftrag = offen.get(antwort.nr);
      offen.delete(antwort.nr);
      if ('datei' in antwort) auftrag?.ja(antwort.datei);
      else auftrag?.nein(new Error(antwort.fehler));
    });
    neu.addEventListener('error', () => {
      // Alle offenen scheitern, der nächste Bau beginnt mit einem neuen Worker.
      neu.terminate();
      worker = null;
      for (const auftrag of offen.values()) auftrag.nein(new Error('Der Worker der Schrift ist gescheitert.'));
      offen.clear();
    });
    return neu;
  };

  return {
    bauen(striche) {
      return new Promise((ja, nein) => {
        const ziel = (worker ??= starte());
        const auftrag: BauAuftrag = { nr: ++nr, striche: [...striche] };
        offen.set(auftrag.nr, { ja, nein });
        ziel.postMessage(auftrag);
      });
    },
    async laden(familie, datei) {
      // Lehnt der Browser die Datei ab, scheitert `load`: Das geht als Fehler weiter.
      const face = new FontFace(familie, datei, { weight: '500', style: 'normal' });
      await face.load();
      document.fonts.add(face);
      return () => void document.fonts.delete(face);
    },
  };
}

export const eigeneSchrift: Schrift = createSchrift(browserBauer());

/**
 * Zählt jedes Lesen des Blatts und jede Meldung seiner Seite. Die Antwort eines Lesens gilt nur, wenn seit seinem Beginn nichts
 * Neueres kam: kein späteres Lesen und kein Strich auf dem Blatt.
 */
let neueste = 0;

/** Die Seite des Blatts meldet hier ihre Striche, so wie sie gerade sind. Ein Lesen, das vorher begann, zählt danach nicht mehr. */
export function blattGeaendert(striche: readonly Stroke[]): void {
  neueste++;
  eigeneSchrift.setzeBlatt(striche);
}

/** Die Striche aus der Datei des Blatts, `'unlesbar'`, wenn sie keines ist. */
function blattAus(text: string): Stroke[] | 'unlesbar' {
  const seite = parsePage(text);
  return seite.kind === 'handschrift' ? seite.strokes : 'unlesbar';
}

/**
 * Hält die eigene Schrift aktuell, solange die App läuft: Liest das Blatt, liest neu, wenn ein anderes Gerät es ändert, und
 * gibt den Schalter weiter. Ohne `engine` gilt keine Schrift.
 */
export function useEigeneSchrift(engine: SyncEngine | null, an: boolean): void {
  useEffect(() => eigeneSchrift.setzeAn(an), [an]);

  useEffect(() => {
    if (!engine) {
      eigeneSchrift.zuruecksetzen();
      return;
    }
    let aktuell = true;
    let stopCues: (() => void) | null = null;
    const lesen = async () => {
      const meine = ++neueste;
      let blatt: Stroke[] | 'unlesbar' | null;
      try {
        // Nur `peekLookup`: `read` und `lookup` bänden die offene Seite an das Blatt.
        const { text, unknown } = await engine.peekLookup(HANDSCHRIFT_PFAD);
        if (text !== null) blatt = blattAus(text);
        else blatt = unknown ? null : [];
      } catch (fehler) {
        // Die Ursache (etwa eine Datei, die keine Seite des Notizbuchs ist, oder ein Fehler beim Holen) zum Nachsehen am iPad.
        console.warn('Das Blatt „Eigene Handschrift“ ließ sich nicht lesen.', fehler);
        blatt = 'unlesbar';
      }
      // Kam seit dem Beginn Neueres (ein späteres Lesen oder ein Strich auf dem Blatt), gilt diese Antwort nicht mehr.
      if (!aktuell || meine !== neueste) return;
      if (blatt === null) {
        // Ohne Netz und ohne Kopie: nichts ändern, später noch einmal fragen.
        stopCues ??= retryCues(() => void lesen());
        return;
      }
      stopCues?.();
      stopCues = null;
      eigeneSchrift.setzeBlatt(blatt);
    };
    const pfad = normalizePath(HANDSCHRIFT_PFAD);
    const stop = engine.addRemoteChangeListener((paths) => {
      if (paths.some((changed) => normalizePath(changed) === pfad)) void lesen();
    });
    void lesen();
    return () => {
      aktuell = false;
      stopCues?.();
      stop();
      eigeneSchrift.zuruecksetzen();
    };
  }, [engine]);
}
