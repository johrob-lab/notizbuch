import type { Stroke } from '../ink/types';
import { glyphenAusStrichen } from './glyphen';
import { baueSchrift } from './schrift';

// Baut die Schriftdatei abseits der Oberfläche: Ein volles Blatt braucht spürbar Rechenzeit.

/** `nr` zählt die Aufträge, die Antwort trägt dieselbe. */
export type BauAuftrag = { nr: number; striche: Stroke[] };
export type BauAntwort = { nr: number; datei: ArrayBuffer } | { nr: number; fehler: string };

self.onmessage = (e: MessageEvent<BauAuftrag>) => {
  const { nr, striche } = e.data;
  try {
    const datei = baueSchrift(glyphenAusStrichen(striche));
    const antwort: BauAntwort = { nr, datei };
    self.postMessage(antwort, { transfer: [datei] });
  } catch (fehler) {
    const antwort: BauAntwort = { nr, fehler: String(fehler) };
    self.postMessage(antwort);
  }
};
