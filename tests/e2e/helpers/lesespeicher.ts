import type { Page } from '@playwright/test';
import type { SeitenEintrag } from '../../../src/lesen/speicher';

// Der Speicher des Mitlesens, die IndexedDB `notizbuch-lesen`, aus Sicht der Tests. Die App legt sie an: Die Hilfen öffnen sie nur.

/** Schreibt den Eintrag einer Seite (Pfad der Datei) in den Speicher des Mitlesens. */
export const legeLesungAb = (page: Page, pfad: string, eintrag: SeitenEintrag) =>
  page.evaluate(
    ([p, e]) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('notizbuch-lesen');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('seiten', 'readwrite');
          tx.objectStore('seiten').put(e, p);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    [pfad, eintrag] as const,
  );

/** Wie viele gelesene Zeilen die Seite (Pfad der Datei) im Speicher des Mitlesens hat, nur gelesen. */
export const gelesenGespeichert = (page: Page, pfad: string) =>
  page.evaluate(
    (p) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('notizbuch-lesen');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const request = db.transaction('seiten', 'readonly').objectStore('seiten').get(p);
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
          request.onsuccess = () => {
            db.close();
            resolve(request.result?.zeilen.length ?? 0);
          };
        };
      }),
    pfad,
  );

/** Der Zähler des Mitlesens für einen Monat (`2026-10`), nur gelesen. */
export const zaehlerIn = (page: Page, monat: string) =>
  page.evaluate(
    (m) =>
      new Promise<{ zeilen: number; cents: number } | null>((resolve, reject) => {
        const open = indexedDB.open('notizbuch-lesen');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const request = db.transaction('zaehler').objectStore('zaehler').get(m);
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
          request.onsuccess = () => {
            db.close();
            resolve(request.result ?? null);
          };
        };
      }),
    monat,
  );
