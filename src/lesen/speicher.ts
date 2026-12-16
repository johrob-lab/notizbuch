import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Rect } from '../pages/layouts';
import type { Marke } from './marken';
import type { LeseKontext } from './regeln';
import type { LeseFeld } from './zeilen';

// Was das Mitlesen auf diesem iPad behält: die Lesungen und „Ignorieren“ je Seite, die vorgemerkten Striche, die Zeiträume, in denen
// „Prüfen“ an war, und den Zähler für die Kosten je Monat. Eine eigene IndexedDB: Nichts davon kommt ins Vault oder in die Seitendatei.

/**
 * Eine gelesene Zeile. `schluessel` ist `strichSchluessel(striche)`, `text` der Text der ganzen Zeile, wie Claude ihn las (leer, wenn
 * die Antwort nicht in der festen Form war), `woerter` die Schlüssel ihrer Wörter.
 */
export type GeleseneZeile = { schluessel: string; feld: string; box: Rect; text: string; striche: string[]; woerter: string[]; marken: Marke[] };
/**
 * Was zu einer Seite gehört: ihre gelesenen Zeilen, die Schlüssel der ignorierten Wörter und die gesperrten Zeiten. Gesperrt ist die
 * neue Zeit eines Strichs, den das Lasso aus alter Schrift (nicht freigegeben oder selbst gesperrt) auf diese Seite oder in ein anderes
 * Feld gebracht hat: Ein Strich mit dieser Zeit geht nie an Claude, auch wenn sie in einem Zeitraum liegt. Ältere Einträge haben das
 * Feld nicht, und ohne gesperrte Zeit fehlt es.
 */
export type SeitenEintrag = { zeilen: GeleseneZeile[]; ignoriert: string[]; gesperrt?: number[] };
/** Die Angaben zur Seite für Claude, ohne das Feld: Das hängt an der Zeile. */
export type SeitenKontext = Omit<LeseKontext, 'feld'>;
/** Die vorgemerkten Striche einer Seite, mit Feldern und Angaben, damit sie auch ohne offene Seite gelesen werden können. */
export type WarteEintrag = { striche: string[]; felder: LeseFeld[]; kontext: SeitenKontext };
/** Ein Zeitraum, in dem „Prüfen“ an war, in Millisekunden seit 1970 (beide Grenzen gehören dazu). */
export type Zeitraum = { von: number; bis: number };
export type Zaehler = { zeilen: number; cents: number };

interface LeseDB extends DBSchema {
  /** Schlüssel ist der Pfad der Seite. */
  seiten: { key: string; value: SeitenEintrag };
  /** Schlüssel ist der Pfad der Seite. */
  wartend: { key: string; value: WarteEintrag };
  /** Schlüssel ist der Monat, zum Beispiel `2026-11`. */
  zaehler: { key: string; value: Zaehler };
  /** Ein Eintrag unter `ZEITRAEUME`. */
  meta: { key: string; value: Zeitraum[] };
}

type Db = IDBPDatabase<LeseDB>;

const VORGABE = 'notizbuch-lesen';
const ZEITRAEUME = 'zeitraeume';

function verbinde(name: string): Promise<Db> {
  return openDB<LeseDB>(name, 1, {
    upgrade(db) {
      db.createObjectStore('seiten');
      db.createObjectStore('wartend');
      db.createObjectStore('zaehler');
      db.createObjectStore('meta');
    },
  });
}

export class LeseSpeicher {
  #db: Db;
  readonly #name: string;
  /** Ein Neuöffnen, das gerade läuft: Gleichzeitige Zugriffe teilen sich einen Versuch. */
  #neu: Promise<void> | null = null;

  private constructor(name: string, db: Db) {
    this.#name = name;
    this.#db = db;
  }

  static async open(name: string): Promise<LeseSpeicher> {
    return new LeseSpeicher(name, await verbinde(name));
  }

  /**
   * Führt `arbeit` mit der Verbindung aus. Safari beendet sie gern, wenn die App im Hintergrund war, dann scheitert jeder Zugriff mit
   * `InvalidStateError`: Der Speicher öffnet neu und versucht es noch einmal. Das ist sicher, weil jeder Zugriff hier ganze Werte
   * schreibt oder nur liest, außer `zaehle`, und dessen erster Versuch scheitert, bevor er etwas zählt.
   */
  async #mit<T>(arbeit: (db: Db) => Promise<T>): Promise<T> {
    const db = this.#db;
    try {
      return await arbeit(db);
    } catch (fehler) {
      if ((fehler as { name?: unknown } | null)?.name !== 'InvalidStateError') throw fehler;
      if (this.#db === db) {
        this.#neu ??= verbinde(this.#name)
          .then((neu) => {
            this.#db = neu;
            try {
              db.close();
            } catch {
              // war schon zu
            }
          })
          .finally(() => {
            this.#neu = null;
          });
        await this.#neu;
      }
      return arbeit(this.#db);
    }
  }

  /** Was zur Seite gehört, leer, wenn es nichts gibt. `gesperrt` nur mit gesperrten Zeiten. */
  async seite(path: string): Promise<SeitenEintrag> {
    const e = await this.#mit((db) => db.get('seiten', path));
    const eintrag: SeitenEintrag = { zeilen: e?.zeilen ?? [], ignoriert: e?.ignoriert ?? [] };
    if (e?.gesperrt?.length) eintrag.gesperrt = e.gesperrt;
    return eintrag;
  }

  async setzeSeite(path: string, e: SeitenEintrag): Promise<void> {
    await this.#mit((db) => db.put('seiten', e, path));
  }

  /** Alle vorgemerkten Seiten, Schlüssel ist der Pfad. */
  wartend(): Promise<Map<string, WarteEintrag>> {
    return this.#mit(async (db) => {
      const tx = db.transaction('wartend');
      const [pfade, eintraege] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll(), tx.done]);
      return new Map(pfade.map((path, i) => [path, eintraege[i]]));
    });
  }

  /** Merkt die Striche der Seite vor, `null` löscht den Eintrag. */
  async setzeWartend(path: string, e: WarteEintrag | null): Promise<void> {
    await this.#mit(async (db) => {
      if (e) await db.put('wartend', e, path);
      else await db.delete('wartend', path);
    });
  }

  /** Eine gelesene Zeile mehr in diesem Monat und was sie kostete, in einem Zug gelesen und geschrieben. */
  zaehle(monat: string, cents: number): Promise<void> {
    return this.#mit(async (db) => {
      const tx = db.transaction('zaehler', 'readwrite');
      const alt = (await tx.store.get(monat)) ?? { zeilen: 0, cents: 0 };
      await Promise.all([tx.store.put({ zeilen: alt.zeilen + 1, cents: alt.cents + cents }, monat), tx.done]);
    });
  }

  async zaehler(monat: string): Promise<Zaehler> {
    return (await this.#mit((db) => db.get('zaehler', monat))) ?? { zeilen: 0, cents: 0 };
  }

  async zeitraeume(): Promise<Zeitraum[]> {
    return (await this.#mit((db) => db.get('meta', ZEITRAEUME))) ?? [];
  }

  async setzeZeitraeume(liste: Zeitraum[]): Promise<void> {
    await this.#mit((db) => db.put('meta', liste, ZEITRAEUME));
  }
}

/** Öffnet den Speicher des Mitlesens. */
export function openLeseSpeicher(name = VORGABE): Promise<LeseSpeicher> {
  return LeseSpeicher.open(name);
}
