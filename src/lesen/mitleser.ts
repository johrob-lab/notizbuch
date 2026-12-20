import { signal, type Signal } from '@preact/signals';
import { schluesselUmziehen, umbauRect, type Herkunft, type Umzug } from '../ink/lasso';
import { istSchrift } from '../ink/pens';
import { fieldIndex, parsePage } from '../ink/svg';
import type { Page, Stroke } from '../ink/types';
import { FAILURE_TEXT, type KiFailure, type Usage } from '../ki/claude';
import { costCents } from '../ki/cost';
import { nextFullHour, todayVienna } from '../lib/dates';
import type { KiModel } from '../lib/settings';
import type { SyncEngine } from '../sync/engine';
import { noteQueue } from '../ui/noteQueue';
import { serialQueue } from '../ui/serialQueue';
import { leseAnfrage, leseZeile, type LeseAntwort, type Lesung } from './anfrage';
import { zeilenBild } from './bild';
import { markenAus, woerterDerLesung, wortSchluessel, type Marke } from './marken';
import { kontextText } from './regeln';
import { strichSchluessel } from './schluessel';
import type { GeleseneZeile, LeseSpeicher, SeitenEintrag, SeitenKontext, WarteEintrag, Zeitraum } from './speicher';
import { schreibeWort, WOERTERBUCH_PFAD, woerterAus } from './woerterbuch';
import { strichBox, vereinigt, zeilenVon, zeitplanSchluessel, type LeseFeld, type Zeile } from './zeilen';

// Der Mitleser entscheidet, wann eine Zeile an Claude geht, schickt eine Anfrage nach der anderen, behält Wartendes über einen
// Neustart, legt die Lesungen je Seite ab und zählt die Kosten. Er hat keine Oberfläche: Eine offene Seite meldet sich an und gibt ihm
// jeden neuen Strich, und sie zeigt, was er gelesen hat. Ein Strich stellt nur Zeitgeber. Zeilen, Bilder und Anfragen entstehen erst,
// wenn sie fällig sind und der Stift ruht (`SeitenQuelle.ruht`), nie während geschrieben wird. Was er weiß, hält er im Speicher des
// Programms und schreibt es nebenher in den `LeseSpeicher`, einen Zugriff nach dem anderen. Auf das Schreiben wartet nur `ignorieren`.

/** Feste Werte des Mitlesens. */
export const LESEN = {
  /** Nach einem Strich auf einer anderen Zeile geht eine wartende Zeile spätestens so bald. */
  andereZeileMs: 1000,
  /** So lange Ruhe nach dem letzten Strich einer Zeile, dann geht sie. */
  ruheMs: 4000,
  /** So lange bis zum nächsten Versuch: ohne Netz, nach einer Störung oder Überlastung bei Claude und wenn der Speicher nicht lädt. */
  nochmalMs: 60000,
  /** Höchstens so viele Anfragen in einer Stunde, die Sicherung gegen Kosten. */
  jeStunde: 200,
  /** Der Stift ruht, wenn kein Strich im Gang ist und der letzte mindestens so lange her ist. Erst dann entstehen Zeilen und Bilder. */
  stiftRuhtMs: 500,
  /** Ruht der Stift nicht, sieht der Mitleser nach so langer Zeit wieder nach. */
  stiftWarteMs: 250,
  /** So oft darf Claude bei derselben Zeile gestört oder überlastet sein (ohne Netz zählt nicht), dann bleibt sie ungeprüft. */
  versuche: 5,
  /** So viele Ablehnungen (falsche Form) in Folge, dann pausiert das Prüfen. */
  ablehnungen: 5,
};

/** Der Text der Pause nach `ablehnungen` Ablehnungen in Folge. */
export const ABLEHNUNG_TEXT = 'Claude nimmt die Zeilen gerade nicht an. Schalte „Prüfen“ aus und wieder ein oder starte die App neu.';

const STUNDE_MS = 3_600_000;

/** Ob „Prüfen“ an ist und ob es pausiert (falscher Schlüssel, Guthaben aufgebraucht, Stunde voll), mit dem Text für den Knopf. */
export type PruefenZustand = { an: boolean; pause: { grund: KiFailure | 'stunde' | 'ablehnung'; text: string } | null };
/**
 * Was eine offene Seite dem Mitleser gibt: ihre Striche, wie sie gerade sind, ihre Felder und die Angaben zur Seite. `ruht` sagt, ob
 * der Stift auf ihr ruht (siehe `stiftRuht`): Solange er auf einer angemeldeten Seite nicht ruht, entstehen keine Zeilen und keine
 * Bilder, auch nicht für andere Seiten. Ohne `ruht` ruht er immer.
 */
export type SeitenQuelle = { page: () => Page; felder: LeseFeld[]; kontext: () => SeitenKontext; ruht?: () => boolean };

/**
 * Ob der Stift auf einer Seite ruht: Kein Strich ist im Gang (`imGang`), und der letzte endete vor mindestens `stiftRuhtMs`
 * (`zuletzt`, `null`, wenn es noch keinen gab). `jetzt` und `zuletzt` in Millisekunden derselben Uhr.
 */
export function stiftRuht(imGang: boolean, zuletzt: number | null, jetzt: number): boolean {
  return !imGang && (zuletzt === null || jetzt - zuletzt >= LESEN.stiftRuhtMs);
}

/** Eine Seite, aus der Zeilen werden: ihre Striche, Felder und Angaben. */
type Stand = { strokes: readonly Stroke[]; felder: readonly LeseFeld[]; kontext: SeitenKontext };
/** Die Ids der Striche, die beim Senden auf der Seite einer Zeile sind, und ob sie von der offenen Seite kommen (`#stricheDa`). */
type StricheDa = { ids: ReadonlySet<string>; offen: boolean };
/** Wartende Striche einer Zeile (eines Zeitplan-Schlüssels), wann sie fällig sind und der Zeitgeber dafür. */
type Plan = { ids: Set<string>; faellig: number; timer?: ReturnType<typeof setTimeout> };
/** Fällig gewordene Striche einer Seite, die noch zu Zeilen werden. `stand` hat nur, was beim Abmelden fällig wurde. */
type Faellig = { path: string; ids: Set<string>; stand?: Stand };
/**
 * Ein neuer Strich aus der Herkunft eines Umzugs (siehe `#sperreUm`): seine neue Zeit `t`, die Zeit `alt` seines Quellstrichs, ob sie
 * beim Umzug freigegeben war, und der Pfad der Seite des Quellstrichs.
 */
type Sperre = { t: number; alt: number; frei: boolean; pfad: string };
/**
 * Eine Zeile in der Warteschlange mit allem für die Anfrage, `label` ist der Name ihres Feldes. `seite` sind die Ids der Striche, die
 * auf der Seite waren, als die Zeile entstand: Beim Senden zählt dieser Stand nur, wenn sich die Seite nicht finden lässt (`#stricheDa`).
 * `eintrag` ist der geladene Eintrag ihrer Seite: Eine Zeile kommt erst in die Schlange, wenn er sich laden ließ, so beruhen Text
 * darüber und Speichern nie auf einem leeren Ersatz. `epoche` zählt das Ausschalten: Was davor kam, gilt danach nicht mehr.
 * `stoerungen` zählt, wie oft Claude bei ihr gestört oder überlastet war (`unavailable`), nur im Programm.
 */
type Auftrag = {
  path: string;
  zeile: Zeile;
  schluessel: string;
  striche: Stroke[];
  seite: ReadonlySet<string>;
  label: string;
  kontext: SeitenKontext;
  eintrag: SeitenEintrag;
  epoche: number;
  stoerungen: number;
};

const gleich = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((w, i) => w === b[i]);
const teilen = (a: Zeile, b: Zeile) => {
  const ids = new Set(a.striche);
  return b.striche.some((id) => ids.has(id));
};

/** Die gelesene Zeile aus einer Lesung von Claude. */
const gelesenAus = (a: Auftrag, lesung: Lesung): GeleseneZeile => ({
  schluessel: a.schluessel,
  feld: a.zeile.feld,
  box: a.zeile.box,
  striche: a.zeile.striche,
  text: lesung.zeile,
  woerter: woerterDerLesung(a.zeile, lesung),
  marken: markenAus(a.zeile, lesung),
});

/**
 * Eine Zeile ohne Lesung (falsche Form oder zu oft gestört): kein Text, keine Marken, die Wörter so, wie die App sie schneidet. So
 * bleibt eine Bestätigung eines Worts, das sich nicht änderte, und die Zeile geht nie wieder an Claude.
 */
const ohneLesung = (a: Auftrag): GeleseneZeile => ({
  schluessel: a.schluessel,
  feld: a.zeile.feld,
  box: a.zeile.box,
  striche: a.zeile.striche,
  text: '',
  woerter: a.zeile.woerter.map((w) => wortSchluessel(w)),
  marken: [],
});

/**
 * Die Zeile des Auftrags, gekürzt auf die Striche, deren Ids in `da` sind (siehe `#gehtNoch`, nur für eine Seite, die nicht offen ist):
 * Ein Wort ohne Strich fällt weg, die Rahmen der übrigen Wörter und der Zeile umfassen nur noch, was bleibt. `null`, wenn kein Strich
 * bleibt.
 */
function gekuerzt(a: Auftrag, da: ReadonlySet<string>): Pick<Auftrag, 'zeile' | 'striche' | 'schluessel'> | null {
  const striche = a.striche.filter((s) => da.has(s.id));
  if (!striche.length) return null;
  const rahmen = new Map(striche.map((s) => [s.id, strichBox(s)]));
  const woerter = a.zeile.woerter.flatMap((w) => {
    const ids = w.striche.filter((id) => rahmen.has(id));
    return ids.length ? [{ striche: ids, box: vereinigt(ids.map((id) => rahmen.get(id)!)) }] : [];
  });
  const ids = striche.map((s) => s.id);
  return { zeile: { ...a.zeile, striche: ids, box: vereinigt([...rahmen.values()]), woerter }, striche, schluessel: strichSchluessel(ids) };
}

export class Mitleser {
  readonly zustand: Signal<PruefenZustand>;
  readonly woerterbuch = signal<string[]>([]);

  readonly #engine: Pick<SyncEngine, 'peek' | 'lookupFresh' | 'write'>;
  readonly #speicher: LeseSpeicher;
  readonly #key: string;
  readonly #model: KiModel;
  readonly #lesen: typeof leseZeile;
  readonly #bild: typeof zeilenBild;
  readonly #jetzt: () => number;
  /** Alle Schreibzugriffe nacheinander, in der Reihenfolge, in der sie entstehen: Der spätere Stand gewinnt immer. */
  readonly #schreiben = serialQueue();

  #gestartet = false;
  #gestoppt = false;
  /** Zählt das Ausschalten und `stop()`: Was davor fällig oder unterwegs war, kommt danach nicht wieder in die Schlange. */
  #epoche = 0;
  #zeitraeume: Zeitraum[] = [];
  /** Der Zeitraum, den jeder Strich verlängert, `null` bei „Prüfen“ aus. */
  #laufend: Zeitraum | null = null;
  /** Erst nach dem Laden wird die Liste gespeichert, sonst überschriebe der neue Zeitraum die alten. */
  #zeitraeumeGeladen = false;

  readonly #quellen = new Map<string, SeitenQuelle>();
  /**
   * Die Ids der Striche einer Seite beim Abmelden, bis sie sich wieder anmeldet und solange von ihr noch etwas vorgemerkt ist. Die Engine
   * hat die neuesten Striche vielleicht noch nicht: Beim Kürzen vor dem Senden zählen auch diese (`#stricheDa`).
   */
  readonly #abgemeldet = new Map<string, ReadonlySet<string>>();
  /** Felder und Angaben je Seite, für den Wartestand im Speicher und zum Lesen einer Seite, die nicht offen ist. */
  readonly #seitenInfo = new Map<string, { felder: LeseFeld[]; kontext: SeitenKontext }>();
  readonly #plaene = new Map<string, Map<string, Plan>>();
  #faellig: Faellig[] = [];
  #wandelt = false;
  /** Ließ sich ein Eintrag nicht laden, versucht es dieser Zeitgeber noch einmal, falls bis dahin nichts anderes fällig wird. */
  #wandelTimer?: ReturnType<typeof setTimeout>;
  #schlange: Auftrag[] = [];
  #imFlug: { auftrag: Auftrag; abbruch: AbortController } | null = null;
  #laeuft = false;
  /**
   * Nach `offline` oder `unavailable` wartet die Schlange `nochmalMs`, ohne Netz geht es mit `online()` auch früher weiter. Der Zeitgeber
   * gilt auch ohne Netz: Safari bricht eine Anfrage beim Wechsel in den Hintergrund ab, und danach kommt kein `online`.
   */
  #warten: { grund: 'offline' | 'unavailable'; timer: ReturnType<typeof setTimeout> } | null = null;
  #stundenTimer?: ReturnType<typeof setTimeout>;
  /** Die Anfragen der laufenden Stunde, `nr` ist `Math.floor(jetzt / STUNDE_MS)`. Nur im Programm: Ein Neustart beginnt bei null. */
  #stunde = { nr: -1, zahl: 0 };
  /** Wie viele Antworten in falscher Form (Ablehnungen) in Folge kamen, eine Lesung setzt auf null. Nur im Programm. */
  #ablehnungen = 0;

  /**
   * Die geladenen Einträge der Seiten, im Programm geändert und von hier gespeichert. Hier steht nur, was sich laden ließ: Ein leerer
   * Ersatz überschriebe beim nächsten Speichern alle Lesungen und ignorierten Wörter der Seite.
   */
  readonly #eintraege = new Map<string, SeitenEintrag>();
  /** Ladevorgänge, die gerade laufen: Gleichzeitige Zugriffe teilen sich einen. Ein gescheiterter fällt heraus, der nächste lädt neu. */
  readonly #laden = new Map<string, Promise<SeitenEintrag>>();
  /**
   * Gesperrte Zeiten je Seite, die nicht in ihren Eintrag kamen, weil er sich nicht laden ließ (siehe `#sperre`). Sie gelten schon, und
   * `#eintrag` nimmt sie beim nächsten Laden in den Eintrag auf und speichert ihn. Dieses Laden stößt `#ladeSpaeter` an, auch für eine
   * Seite, die niemand öffnet.
   */
  readonly #ungespeichert = new Map<string, Set<number>>();
  /** Lädt die Einträge der Seiten mit Sperren aus `#ungespeichert` noch einmal (`#ladeSpaeter`). */
  #ladeTimer?: ReturnType<typeof setTimeout>;
  /** Die Sperren nach den Umzügen, eine nach der anderen (`#sperreUm`), solange eine noch nicht fertig ist. Bis dahin entstehen keine Zeilen. */
  #sperren: Promise<void> | null = null;
  readonly #zeilenSignale = new Map<string, Signal<GeleseneZeile[]>>();
  readonly #ignoriertSignale = new Map<string, Signal<ReadonlySet<string>>>();
  /** Zählt „Ins Wörterbuch“: Ein Lesen der Datei, das davor begann, kennt das neue Wort vielleicht nicht und ändert die Liste nicht. */
  #buchStand = 0;

  constructor(o: {
    engine: Pick<SyncEngine, 'peek' | 'lookupFresh' | 'write'>;
    speicher: LeseSpeicher;
    key: string;
    model: KiModel;
    an: boolean;
    lesen?: typeof leseZeile;
    bild?: typeof zeilenBild;
    jetzt?: () => number;
  }) {
    this.#engine = o.engine;
    this.#speicher = o.speicher;
    this.#key = o.key;
    this.#model = o.model;
    this.#lesen = o.lesen ?? leseZeile;
    this.#bild = o.bild ?? zeilenBild;
    this.#jetzt = o.jetzt ?? (() => Date.now());
    this.zustand = signal<PruefenZustand>({ an: o.an, pause: null });
  }

  /**
   * Liest Zeiträume, Wartendes und Wörterbuch. Mit „Prüfen“ an beginnt ein neuer Zeitraum, und alles Wartende wird sofort fällig, auch
   * für Seiten, die nicht offen sind. Mit „Prüfen“ aus wird Wartendes vergessen.
   */
  async start(): Promise<void> {
    if (this.#gestartet || this.#gestoppt) return;
    this.#gestartet = true;
    if (this.zustand.value.an) this.#beginneZeitraum();
    const epoche = this.#epoche;
    let geladen: Zeitraum[] | null = null;
    let wartend = new Map<string, WarteEintrag>();
    try {
      [geladen, wartend] = await Promise.all([this.#speicher.zeitraeume(), this.#speicher.wartend()]);
    } catch {
      // Ohne lesbaren Speicher gilt nur, was ab jetzt entsteht. Die alten Zeiträume werden dann nicht überschrieben.
    }
    if (this.#gestoppt) return;
    if (geladen) {
      this.#zeitraeume = [...geladen, ...this.#zeitraeume];
      this.#zeitraeumeGeladen = true;
      this.#merkeZeitraeume();
    }
    for (const [path, e] of wartend) {
      if (epoche === this.#epoche && this.zustand.value.an) {
        if (!this.#seitenInfo.has(path)) this.#seitenInfo.set(path, { felder: e.felder, kontext: e.kontext });
        this.#faellig.push({ path, ids: new Set(e.striche) });
      } else {
        // „Prüfen“ ist aus oder wurde inzwischen ausgeschaltet: Vorgemerktes von früher geht nie mehr.
        this.#merkeWartend(path);
      }
    }
    void this.#wandle();
    await this.#frischesWoerterbuch();
  }

  /** Hält alles an und bricht eine laufende Anfrage ab, ihre Antwort zählt nicht. Was vorgemerkt ist, bleibt für den nächsten Mitleser. */
  stop(): void {
    if (this.#gestoppt) return;
    this.#gestoppt = true;
    this.#epoche++;
    for (const plaene of this.#plaene.values()) for (const p of plaene.values()) clearTimeout(p.timer);
    clearTimeout(this.#warten?.timer);
    clearTimeout(this.#wandelTimer);
    clearTimeout(this.#ladeTimer);
    clearTimeout(this.#stundenTimer);
    this.#imFlug?.abbruch.abort();
  }

  /**
   * Meldet eine offene Seite an. Die Abmeldung macht alle wartenden Zeilen der Seite sofort fällig, mit den Strichen, die sie in diesem
   * Moment hat: Die Engine hat die letzten vielleicht noch nicht. Aus demselben Grund bleiben diese Striche zum Kürzen vor dem Senden
   * stehen (`#abgemeldet`), solange von der Seite noch etwas vorgemerkt ist.
   */
  anmelden(path: string, quelle: SeitenQuelle): () => void {
    this.#quellen.set(path, quelle);
    this.#abgemeldet.delete(path);
    return () => {
      if (this.#quellen.get(path) !== quelle) return;
      this.#quellen.delete(path);
      if (this.#gestoppt || !this.zustand.value.an) return;
      const stand: Stand = { strokes: quelle.page().strokes, felder: quelle.felder, kontext: quelle.kontext() };
      for (const f of this.#faellig) if (f.path === path) f.stand ??= stand;
      const ids = new Set<string>();
      for (const p of this.#plaene.get(path)?.values() ?? []) {
        clearTimeout(p.timer);
        for (const id of p.ids) ids.add(id);
      }
      this.#plaene.delete(path);
      if (ids.size) this.#faellig.push({ path, ids, stand });
      if (this.#vorgemerkt(path).size) this.#abgemeldet.set(path, new Set(stand.strokes.map((s) => s.id)));
      void this.#wandle();
    };
  }

  /**
   * Ein neuer Strich der angemeldeten Seite (von `onStrokeDone`). Er verlängert den laufenden Zeitraum, merkt seine `id` unter dem
   * Zeitplan-Schlüssel seiner Zeile vor, setzt diese Zeile auf `ruheMs` und alle anderen wartenden Zeilen der Seite auf höchstens
   * `andereZeileMs`. Außerhalb der Felder und bei einer Zeichnung ändert er an den Zeiten nichts. Bei „Prüfen“ aus tut er nichts.
   * Ein Textmarker tut nie etwas: Eine Markierung geht nie an Claude und verlängert auch den Zeitraum nicht, sie ist keine Schrift.
   */
  strich(path: string, s: Stroke): void {
    if (!istSchrift(s)) return;
    const quelle = this.#quellen.get(path);
    if (this.#gestoppt || !this.zustand.value.an || !quelle) return;
    if (this.#laufend && s.t > this.#laufend.bis) {
      this.#laufend.bis = s.t;
      this.#merkeZeitraeume();
    }
    const schluessel = zeitplanSchluessel(s, quelle.felder);
    if (schluessel === null) return;
    const jetzt = this.#jetzt();
    let plaene = this.#plaene.get(path);
    if (!plaene) this.#plaene.set(path, (plaene = new Map()));
    for (const [k, p] of plaene) if (k !== schluessel && p.faellig > jetzt + LESEN.andereZeileMs) this.#stelle(path, k, p, jetzt + LESEN.andereZeileMs);
    let plan = plaene.get(schluessel);
    if (!plan) plaene.set(schluessel, (plan = { ids: new Set(), faellig: 0 }));
    plan.ids.add(s.id);
    this.#stelle(path, schluessel, plan, jetzt + LESEN.ruheMs);
    this.#seitenInfo.set(path, { felder: quelle.felder, kontext: quelle.kontext() });
    this.#merkeWartend(path);
  }

  /**
   * Die gelesenen Zeilen der Seite. Beginnt leer und füllt sich, sobald der Eintrag aus dem Speicher geladen ist. Ließ er sich nicht
   * laden, versucht es der nächste Aufruf noch einmal. Derselbe Pfad gibt immer dasselbe Signal.
   */
  zeilen(path: string): Signal<GeleseneZeile[]> {
    let s = this.#zeilenSignale.get(path);
    if (!s) this.#zeilenSignale.set(path, (s = signal(this.#eintraege.get(path)?.zeilen ?? [])));
    this.#ladeFuerAnzeige(path);
    return s;
  }

  /** Die Schlüssel der ignorierten Wörter der Seite, wie `zeilen` aus dem Speicher. */
  ignoriert(path: string): Signal<ReadonlySet<string>> {
    let s = this.#ignoriertSignale.get(path);
    if (!s) this.#ignoriertSignale.set(path, (s = signal<ReadonlySet<string>>(new Set(this.#eintraege.get(path)?.ignoriert))));
    this.#ladeFuerAnzeige(path);
    return s;
  }

  /**
   * Merkt das Wort der Marke an genau dieser Stelle (seine Striche) als ignoriert, im Speicher der Seite. Lässt sich der Eintrag der
   * Seite nicht laden, wirft es, und nichts ändert sich.
   */
  async ignorieren(path: string, m: Marke): Promise<void> {
    const e = await this.#eintrag(path);
    const schluessel = wortSchluessel(m);
    if (e.ignoriert.includes(schluessel)) return;
    e.ignoriert = [...e.ignoriert, schluessel];
    const s = this.#ignoriertSignale.get(path);
    if (s) s.value = new Set(e.ignoriert);
    await this.#merkeSeite(path, e);
  }

  /**
   * Das Lasso hat Striche der Seite umgebaut: `u.ids` sagt, welche alte `id` welche neue wurde, `u.umbau`, wohin sie kamen. Ein Strich,
   * der auf sich selbst zeigt, blieb gleich (umgefärbt, er hatte die Farbe aber schon): Er steht nur dabei, damit gelesene Zeilen und
   * Wörter ganz mitgehen, von denen nur ein Teil neu ist. Was von der Seite noch aufs Lesen wartet, zieht gleich mit, auch im Wartestand.
   * So wird eine wartende Zeile am neuen Ort gelesen, wie sie es am alten worden wäre:
   * - Bei „Prüfen“ an reicht der laufende Zeitraum bis jetzt plus 1 ms je neuem Strich. Ein Strich, der in ein anderes Feld kam, hat die
   *   Zeit der Aktion und gälte sonst als nicht freigegeben.
   * - Striche mit Zeitgeber warten mit der neuen `id` unter dem Schlüssel ihrer Zeile am neuen Ort (`#planeUm`), fällige bekommen die
   *   neuen Ids dazu. Die alten Ids bleiben dabei für Rückgängig.
   * - Eine Zeile in der Warteschlange mit einem neuen Strich wird mit den neuen Ids wieder fällig und am neuen Ort gebaut. Eine
   *   Anfrage, die schon unterwegs ist, geht mit den alten Strichen.
   * - Alte Schrift bleibt gesperrt: Jeder neue Strich aus `u.herkunft` sperrt seine neue Zeit auf dieser Seite, wenn die Zeit seines
   *   Quellstrichs nicht freigegeben oder auf dessen Seite gesperrt ist (`#sperreUm`), auch auf einer Seite, die nie angemeldet war
   *   (Sperren- und Tabellenseiten lesen nicht mit). Beim Einfügen ist `u.ids` leer, dann geschieht nur das.
   * Dann kommt im geladenen Eintrag der Seite jede gelesene Zeile, deren Striche alle umgezogen sind, als Kopie dazu (`#ziehUm`). Die
   * alten bleiben, bis das nächste Lesen der Seite sie wegräumt. Gilt auch bei „Prüfen“ aus. Gefragt wird nur nach Zeilen, die ohnehin
   * aufs Lesen warteten.
   */
  umziehen(path: string, u: Umzug): void {
    if (this.#gestoppt) return;
    // Für das Wartende zählen nur die neuen Striche: Einer, der auf sich selbst zeigt, wartet weiter, wie er wartete.
    const neue: Umzug = { ...u, ids: new Map([...u.ids].filter(([alt, neu]) => alt !== neu)) };
    if (this.#laufend) {
      const bis = this.#jetzt() + neue.ids.size;
      if (bis > this.#laufend.bis) {
        this.#laufend.bis = bis;
        this.#merkeZeitraeume();
      }
    }
    // Erst jetzt, mit dem Zeitraum bis jetzt: Eine alte Zeit aus dem laufenden Zeitraum gilt so als freigegeben.
    if (u.herkunft?.size) this.#sperreUm(path, u.herkunft);
    let dazu = this.#planeUm(path, neue);
    const ergaenze = (ids: Set<string>) => {
      for (const id of [...ids]) {
        const neu = neue.ids.get(id);
        if (neu === undefined || ids.has(neu)) continue;
        ids.add(neu);
        dazu = true;
      }
    };
    for (const f of this.#faellig) if (f.path === path) ergaenze(f.ids);
    const wieder = new Set<string>();
    const bleibt: Auftrag[] = [];
    for (const a of this.#schlange) {
      if (a.path === path && a.zeile.striche.some((id) => neue.ids.has(id))) for (const id of a.zeile.striche) wieder.add(id);
      else bleibt.push(a);
    }
    if (wieder.size) {
      this.#schlange = bleibt;
      ergaenze(wieder);
      this.#faellig.push({ path, ids: wieder });
    }
    if (dazu) this.#merkeWartend(path);
    // Erst die Lesungen, dann das Fällige: So kopiert `#ziehUm` eine gelesene Zeile, bevor das nächste Lesen der Seite die alte wegräumt.
    void this.#ziehUm(path, u);
    if (wieder.size) void this.#wandle();
  }

  /** Nimmt den Text der Marke sofort ins Wörterbuch auf und schreibt ihn in die Datei. Wirft, wenn das Schreiben scheitert. */
  async insWoerterbuch(m: Marke): Promise<void> {
    const wort = m.text.trim();
    if (!wort) return;
    this.#buchStand++;
    if (!this.woerterbuch.value.some((w) => w.toLowerCase() === wort.toLowerCase())) this.woerterbuch.value = [...this.woerterbuch.value, wort];
    await schreibeWort(this.#engine, wort, todayVienna(new Date(this.#jetzt())));
  }

  /**
   * „Prüfen“ an oder aus. Aus beendet den laufenden Zeitraum jetzt und vergisst Wartendes und Warteschlange (auch im Speicher), eine
   * laufende Anfrage darf fertig werden.
   */
  setzeAn(an: boolean): void {
    if (this.#gestoppt || an === this.zustand.value.an) return;
    this.zustand.value = { ...this.zustand.value, an };
    if (an) {
      // Von früher geht nichts: Es gab nichts mehr vorzumerken, und der neue Zeitraum gibt nur frei, was ab jetzt entsteht.
      this.#beginneZeitraum();
      this.#ablehnungen = 0;
      if (this.zustand.value.pause?.grund === 'ablehnung') this.zustand.value = { ...this.zustand.value, pause: null };
      return;
    }
    this.#epoche++;
    // Nach einem Schritt des Lassos reicht der Zeitraum einige Millisekunden über jetzt hinaus (siehe `umziehen`). Ein Strich, der in
    // dieser Zeit bei „Prüfen“ aus beginnt, gälte sonst als freigegeben.
    const jetzt = this.#jetzt();
    if (this.#laufend && this.#laufend.bis > jetzt) {
      this.#laufend.bis = jetzt;
      this.#merkeZeitraeume();
    }
    this.#laufend = null;
    const pfade = new Set([...this.#plaene.keys(), ...this.#faellig.map((f) => f.path), ...this.#schlange.map((a) => a.path)]);
    if (this.#imFlug) pfade.add(this.#imFlug.auftrag.path);
    for (const plaene of this.#plaene.values()) for (const p of plaene.values()) clearTimeout(p.timer);
    this.#plaene.clear();
    this.#faellig = [];
    this.#schlange = [];
    clearTimeout(this.#warten?.timer);
    this.#warten = null;
    clearTimeout(this.#wandelTimer);
    this.#wandelTimer = undefined;
    for (const path of pfade) this.#merkeWartend(path);
  }

  /** Das Netz ist wieder da: Eine Zeile, die ohne Netz wartet, geht jetzt und nicht erst nach `nochmalMs`. */
  online(): void {
    if (this.#warten?.grund !== 'offline') return;
    clearTimeout(this.#warten.timer);
    this.#warten = null;
    void this.#weiter();
  }

  // ---------- Zeiten und Wartestand ----------

  #beginneZeitraum(): void {
    const jetzt = this.#jetzt();
    this.#laufend = { von: jetzt, bis: jetzt };
    this.#zeitraeume.push(this.#laufend);
    this.#merkeZeitraeume();
  }

  /**
   * Ob die Zeit `t` in einem Zeitraum liegt, in dem „Prüfen“ an war. Gemeint ist der Beginn eines Strichs, der bleibt auch beim
   * Teil-Radieren gleich. Nur das prüft sie. Ob die Zeit auf ihrer Seite gesperrt ist (`#gesperrt`), prüft der Weg, der fragt: Für jeden
   * Strich einer Zeile prüft `#auftraegeVon` beides. Für den Quellstrich eines Umzugs fragt `#sperreUm` hier, und `#sperre` prüft danach
   * die Sperre auf seiner Seite. An Claude geht ein Strich nur, wenn seine Zeit freigegeben und nicht gesperrt ist.
   */
  #freigegeben(t: number): boolean {
    return this.#zeitraeume.some((z) => z.von <= t && t <= z.bis);
  }

  /**
   * Die gesperrten Zeiten der Seite mit dem Eintrag `e`, auch die, die noch nicht darin stehen. Ein Strich mit einer davon geht nie an
   * Claude, und er sperrt seine ganze Zeile. Gesperrt wird eine Zeit, nicht eine Id: So bleibt ein Strich gesperrt, der die Zeit behält
   * und eine neue Id bekommt (umgefärbt, im selben Feld verschoben, ein Stück beim Teil-Radieren, Rückgängig und Wiederholen). Der Preis:
   * Ein neuer Stiftstrich, der auf dieser Seite genau in einer gesperrten Millisekunde beginnt, gilt auch als gesperrt. Das geht nur
   * kurz nach einer Aktion des Lassos, die viele Striche sperrte (sie haben die Zeit der Aktion plus 1 ms je Strich), und mit dem Lasso
   * schreibt der Stift nicht.
   */
  #gesperrt(path: string, e: SeitenEintrag): Set<number> {
    return new Set([...(e.gesperrt ?? []), ...(this.#ungespeichert.get(path) ?? [])]);
  }

  /**
   * Alte Schrift bleibt gesperrt, wo das Lasso sie hinbringt (siehe `umziehen`): Ein neuer Strich aus `herkunft` sperrt seine neue Zeit
   * (`Herkunft.neuT`) auf der Seite `path`, wenn die Zeit seines Quellstrichs nicht freigegeben ist oder auf dessen Seite gesperrt ist.
   * Die Seite muss dafür nicht angemeldet sein. Die Sperren entstehen eine nach der anderen (`#sperren`), so sieht eine Sperre die vorige,
   * und `#auftraegeVon` wartet auf sie: Lädt der Eintrag der Quellseite erst, geht in der Zwischenzeit keine Zeile mit dem neuen Strich
   * hinaus.
   */
  #sperreUm(path: string, herkunft: ReadonlyMap<string, Herkunft>): void {
    const liste: Sperre[] = [...herkunft.values()].map((h) => ({ t: h.neuT, alt: h.t, frei: this.#freigegeben(h.t), pfad: h.pfad }));
    const kette = (this.#sperren ?? Promise.resolve()).then(() => this.#sperre(path, liste)).catch(() => undefined);
    this.#sperren = kette;
    void kette.then(() => {
      if (this.#sperren === kette) this.#sperren = null;
    });
  }

  /**
   * Sperrt die neuen Zeiten aus `liste`, die es brauchen (siehe `#sperreUm`), im Eintrag der Seite `path` und speichert ihn. Lässt sich
   * der Eintrag einer Quellseite nicht laden, wird gesperrt: Nichts geht an Claude, was nicht sicher freigegeben ist. Lässt sich der
   * Eintrag der Seite nicht laden, gilt die Sperre trotzdem (`#ungespeichert`), und `#ladeSpaeter` versucht es noch einmal. Gespeichert
   * wird auch nach `stop()`: Eine Sperre bleibt für den nächsten Mitleser.
   */
  async #sperre(path: string, liste: readonly Sperre[]): Promise<void> {
    const zu = new Set<number>();
    for (const x of liste) {
      let gesperrt = !x.frei;
      if (!gesperrt) {
        try {
          gesperrt = this.#gesperrt(x.pfad, await this.#eintrag(x.pfad)).has(x.alt);
        } catch {
          gesperrt = true;
        }
      }
      if (gesperrt) zu.add(x.t);
    }
    if (!zu.size) return;
    let e: SeitenEintrag;
    try {
      e = await this.#eintrag(path);
    } catch {
      let offen = this.#ungespeichert.get(path);
      if (!offen) this.#ungespeichert.set(path, (offen = new Set()));
      for (const t of zu) offen.add(t);
      this.#ladeSpaeter();
      return;
    }
    if (this.#nimmSperren(e, zu)) void this.#merkeSeite(path, e);
  }

  /**
   * Lädt nach `nochmalMs` die Einträge der Seiten, deren Sperren noch nicht gespeichert sind (`#ungespeichert`), und wieder, bis es
   * klappt: Dann nimmt `#eintrag` die Sperren auf und speichert sie, auch für eine Seite, die nie offen ist. So überstehen sie einen
   * Neustart. Es läuft höchstens ein Zeitgeber, `stop()` hält ihn an.
   */
  #ladeSpaeter(): void {
    if (this.#gestoppt || this.#ladeTimer !== undefined) return;
    this.#ladeTimer = setTimeout(() => {
      this.#ladeTimer = undefined;
      for (const path of this.#ungespeichert.keys()) this.#eintrag(path).catch(() => this.#ladeSpaeter());
    }, LESEN.nochmalMs);
  }

  /** Nimmt die Zeiten `zu` in die gesperrten Zeiten des Eintrags auf. `true`, wenn eine neu dazukam. */
  #nimmSperren(e: SeitenEintrag, zu: Iterable<number>): boolean {
    const alt = e.gesperrt ?? [];
    const dazu = [...zu].filter((t) => !alt.includes(t));
    if (dazu.length) e.gesperrt = [...alt, ...dazu];
    return dazu.length > 0;
  }

  /**
   * Wartet, bis der Stift auf allen angemeldeten Seiten ruht (`SeitenQuelle.ruht`), und sieht dazu alle `stiftWarteMs` nach. So
   * entstehen Zeilen und Bilder nie, während geschrieben wird. `false`, wenn der Mitleser inzwischen gestoppt ist.
   */
  async #stiftRuhig(): Promise<boolean> {
    const ruht = () => [...this.#quellen.values()].every((q) => q.ruht?.() ?? true);
    while (!this.#gestoppt && !ruht()) await new Promise<void>((resolve) => setTimeout(resolve, LESEN.stiftWarteMs));
    return !this.#gestoppt;
  }

  #stelle(path: string, schluessel: string, plan: Plan, faellig: number): void {
    clearTimeout(plan.timer);
    plan.faellig = faellig;
    plan.timer = setTimeout(() => {
      const plaene = this.#plaene.get(path);
      if (plaene?.get(schluessel) !== plan) return;
      plaene.delete(schluessel);
      if (!plaene.size) this.#plaene.delete(path);
      this.#faellig.push({ path, ids: plan.ids });
      void this.#wandle();
    }, faellig - this.#jetzt());
  }

  /**
   * Die Zeitgeber der Seite nach einem Umzug (siehe `umziehen`): Jeder umgezogene Strich wartet mit seiner neuen `id` unter dem
   * Zeitplan-Schlüssel, den er am neuen Ort hat, bis zum Zeitpunkt seines Plans. Wartet dort schon ein Plan, gilt der spätere der beiden
   * Zeitpunkte. Die alte `id` bleibt im alten Plan, für Rückgängig. So löst Weiterschreiben am neuen Ort für den alten Plan nicht die
   * Regel für eine andere Zeile aus. Hat der Strich am neuen Ort keinen Schlüssel (außerhalb der Felder, eine Zeichnung) oder fehlt er
   * auf der Seite, bleibt die neue `id` im alten Plan. `true`, wenn eine neue `id` dazukam.
   */
  #planeUm(path: string, u: Umzug): boolean {
    const plaene = this.#plaene.get(path);
    if (!plaene) return false;
    const quelle = this.#quellen.get(path);
    let nachId: Map<string, Stroke> | null = null;
    const neuerStrich = (id: string) => (nachId ??= new Map((quelle?.page().strokes ?? []).map((s) => [s.id, s]))).get(id);
    let dazu = false;
    for (const [k, p] of [...plaene]) {
      for (const id of [...p.ids]) {
        const neu = u.ids.get(id);
        if (neu === undefined) continue;
        const s = neuerStrich(neu);
        const ziel = (quelle && s ? zeitplanSchluessel(s, quelle.felder) : null) ?? k;
        let q = plaene.get(ziel);
        if (!q) plaene.set(ziel, (q = { ids: new Set(), faellig: 0 }));
        if (q.ids.has(neu)) continue;
        q.ids.add(neu);
        if (p.faellig > q.faellig) this.#stelle(path, ziel, q, p.faellig);
        dazu = true;
      }
    }
    return dazu;
  }

  /**
   * Was von einer Seite noch nicht gelesen ist: Striche mit Zeitgeber, fällige, und alle Striche der Zeilen in der Warteschlange und in
   * der laufenden Anfrage. So übersteht eine Zeile ohne Netz einen Neustart, bis ihre Antwort da ist.
   */
  #vorgemerkt(path: string): Set<string> {
    const ids = new Set<string>();
    for (const p of this.#plaene.get(path)?.values() ?? []) for (const id of p.ids) ids.add(id);
    for (const f of this.#faellig) if (f.path === path) for (const id of f.ids) ids.add(id);
    const auftraege = [...this.#schlange];
    if (this.#imFlug && this.#imFlug.auftrag.epoche === this.#epoche) auftraege.push(this.#imFlug.auftrag);
    for (const a of auftraege) if (a.path === path) for (const id of a.zeile.striche) ids.add(id);
    return ids;
  }

  #merkeWartend(path: string): void {
    const ids = this.#vorgemerkt(path);
    // Wartet von der Seite nichts mehr, braucht es ihre Striche vom Abmelden nicht mehr.
    if (!ids.size) this.#abgemeldet.delete(path);
    const info = this.#seitenInfo.get(path);
    const eintrag: WarteEintrag | null = ids.size && info ? { striche: [...ids], felder: info.felder, kontext: info.kontext } : null;
    void this.#schreibe(() => this.#speicher.setzeWartend(path, eintrag));
  }

  #merkeZeitraeume(): void {
    if (!this.#zeitraeumeGeladen) return;
    const liste = this.#zeitraeume.map((z) => ({ ...z }));
    void this.#schreibe(() => this.#speicher.setzeZeitraeume(liste));
  }

  /** Speichert den Eintrag der Seite ganz. Nur mit einem geladenen Eintrag (`#eintrag`): Er ersetzt im Speicher alles zur Seite. */
  #merkeSeite(path: string, e: SeitenEintrag): Promise<void> {
    const kopie: SeitenEintrag = { zeilen: e.zeilen, ignoriert: e.ignoriert };
    if (e.gesperrt?.length) kopie.gesperrt = e.gesperrt;
    return this.#schreibe(() => this.#speicher.setzeSeite(path, kopie));
  }

  /** Ein Schreibzugriff in der Reihe. Scheitert er, bleibt der Stand im Programm, und der nächste Zugriff schreibt ihn mit. */
  #schreibe(arbeit: () => Promise<void>): Promise<void> {
    return this.#schreiben(arbeit).catch(() => undefined);
  }

  /**
   * Was zur Seite gehört, einmal aus dem Speicher geladen und danach hier geändert. Scheitert das Laden, wirft es, und nichts wird
   * gemerkt: Der nächste Zugriff lädt neu.
   */
  #eintrag(path: string): Promise<SeitenEintrag> {
    const geladen = this.#eintraege.get(path);
    if (geladen) return Promise.resolve(geladen);
    let laden = this.#laden.get(path);
    if (!laden) {
      laden = this.#speicher.seite(path).then((e) => {
        // Gesperrte Zeiten, die nicht gespeichert werden konnten, kommen jetzt dazu (siehe `#sperre`).
        const offen = this.#ungespeichert.get(path);
        this.#ungespeichert.delete(path);
        const dazu = offen !== undefined && this.#nimmSperren(e, offen);
        this.#eintraege.set(path, e);
        this.#zeige(path, e);
        if (dazu) void this.#merkeSeite(path, e);
        return e;
      });
      this.#laden.set(path, laden);
      const fertig = () => void this.#laden.delete(path);
      laden.then(fertig, fertig);
    }
    return laden;
  }

  /** Lädt den Eintrag für die Signale der Seite, solange er fehlt. Scheitert das Laden, bleiben sie, wie sie sind, bis zum nächsten Aufruf. */
  #ladeFuerAnzeige(path: string): void {
    if (!this.#eintraege.has(path)) this.#eintrag(path).catch(() => undefined);
  }

  /** Füllt die Signale, die es für die Seite schon gibt, mit dem gerade geladenen Eintrag. */
  #zeige(path: string, e: SeitenEintrag): void {
    const zeilen = this.#zeilenSignale.get(path);
    if (zeilen && e.zeilen.length) zeilen.value = e.zeilen;
    const ignoriert = this.#ignoriertSignale.get(path);
    if (ignoriert && e.ignoriert.length) ignoriert.value = new Set(e.ignoriert);
  }

  /**
   * Die Lesungen ziehen mit (siehe `umziehen`), sobald der Eintrag der Seite geladen ist. Eine gelesene Zeile, deren Striche alle
   * umgezogen sind, kommt als Kopie dazu: mit den neuen Ids, Rahmen und Marken nach dem Umbau und dem Feld ihres neuen Orts. Das ist das
   * Feld der Seite, in dem die Mitte ihres neuen Rahmens liegt (dieselbe Regel wie für einen Strich), liegt sie in keinem, bleibt das
   * alte. So geht sie dort als Zeile darüber mit. Ein ignoriertes Wort, dessen Striche alle umgezogen sind, kommt mit den neuen Ids
   * dazu, auch wenn seine Zeile nur zum Teil mitging. Eine Zeile oder ein Wort, dessen Striche alle auf sich selbst zeigen, steht schon
   * da. Lässt sich der Eintrag nicht laden, ziehen die Lesungen nicht mit: Am neuen Ort fehlen dann nur die Marken, bis Claude die Zeile
   * neu liest.
   */
  async #ziehUm(path: string, u: Umzug): Promise<void> {
    let e: SeitenEintrag;
    try {
      e = await this.#eintrag(path);
    } catch {
      return;
    }
    if (this.#gestoppt) return;
    const neu = (id: string) => u.ids.get(id) ?? id;
    const felder = this.#quellen.get(path)?.felder ?? this.#seitenInfo.get(path)?.felder ?? [];
    const zeilen = e.zeilen
      .filter((z) => z.striche.every((id) => u.ids.has(id)) && z.striche.some((id) => neu(id) !== id))
      .map((z): GeleseneZeile => {
        const striche = z.striche.map(neu);
        const box = umbauRect(z.box, u.umbau);
        // Die Ecken des Rahmens als Punkte: Ihre Mitte ist die Mitte des Rahmens.
        const [x, y, w, h] = box;
        const i = fieldIndex(felder, [
          { x, y, w: 0 },
          { x: x + w, y: y + h, w: 0 },
        ]);
        return {
          ...z,
          schluessel: strichSchluessel(striche),
          feld: i < 0 ? z.feld : felder[i].id,
          striche,
          box,
          woerter: z.woerter.map((w) => schluesselUmziehen(w, u.ids) ?? w),
          marken: z.marken.map((m) => ({ ...m, striche: m.striche.map(neu), box: umbauRect(m.box, u.umbau) })),
        };
      });
    const ignoriert = e.ignoriert.flatMap((k) => {
      const n = schluesselUmziehen(k, u.ids);
      return n === null || e.ignoriert.includes(n) ? [] : [n];
    });
    if (zeilen.length) {
      e.zeilen = [...e.zeilen, ...zeilen];
      const s = this.#zeilenSignale.get(path);
      if (s) s.value = e.zeilen;
    }
    if (ignoriert.length) {
      e.ignoriert = [...e.ignoriert, ...ignoriert];
      const s = this.#ignoriertSignale.get(path);
      if (s) s.value = new Set(e.ignoriert);
    }
    if (zeilen.length || ignoriert.length) void this.#merkeSeite(path, e);
  }

  // ---------- Fällig: aus Strichen werden Zeilen ----------

  /**
   * Macht aus fälligen Strichen Zeilen in der Warteschlange, eine Seite nach der anderen, in der Reihenfolge, in der sie fällig wurden,
   * und erst, wenn der Stift ruht. Lässt sich der Eintrag einer Seite nicht laden, bleibt alles fällig und vorgemerkt und kommt beim
   * nächsten Fälligen dran, spätestens nach `nochmalMs`: Ohne Eintrag ließe sich weder prüfen, ob eine Zeile schon gelesen ist, noch
   * etwas speichern.
   */
  async #wandle(): Promise<void> {
    if (this.#wandelt) return;
    this.#wandelt = true;
    try {
      while (this.#faellig.length && !this.#gestoppt) {
        const f = this.#faellig[0];
        let eintrag: SeitenEintrag;
        try {
          eintrag = await this.#eintrag(f.path);
        } catch {
          if (this.#faellig.includes(f)) this.#wandleSpaeter();
          return;
        }
        // Die Striche der Seite werden erst jetzt geholt: So gehört auch ein Strich dazu, der während des Wartens fertig wurde.
        if (!(await this.#stiftRuhig())) return;
        if (!this.#faellig.includes(f)) continue; // inzwischen ausgeschaltet
        let auftraege: Auftrag[] = [];
        try {
          auftraege = await this.#auftraegeVon(f, eintrag);
        } catch {
          // Die Seite lässt sich nicht lesen: Es gibt nichts zu prüfen.
        }
        if (this.#gestoppt) return;
        const i = this.#faellig.indexOf(f);
        if (i < 0) continue; // inzwischen ausgeschaltet
        this.#faellig.splice(i, 1);
        for (const a of auftraege) this.#einreihen(a);
        this.#merkeWartend(f.path);
        void this.#weiter();
      }
    } finally {
      this.#wandelt = false;
    }
  }

  /** Ein neuer Versuch nach `nochmalMs`, falls bis dahin nichts anderes fällig wird. Es läuft höchstens einer. */
  #wandleSpaeter(): void {
    if (this.#gestoppt || this.#wandelTimer !== undefined) return;
    this.#wandelTimer = setTimeout(() => {
      this.#wandelTimer = undefined;
      void this.#wandle();
    }, LESEN.nochmalMs);
  }

  /**
   * Die Zeilen, die einen der fälligen Striche enthalten. Die Seite kommt von der angemeldeten Quelle, sonst aus der Abmeldung, sonst aus
   * der Engine. Weg fällt eine Zeile, die schon gelesen ist oder schon wartet, und eine mit einem Strich, der nicht freigegeben ist oder
   * dessen Zeit gesperrt ist. Das steht erst fest, wenn die Sperren der Umzüge fertig sind (`#sperren`): Gewartet wird auch nach dem Holen
   * der Seite, und bis zur Prüfung kommt kein `await` mehr. `eintrag` ist der geladene Eintrag der Seite.
   */
  async #auftraegeVon(f: Faellig, eintrag: SeitenEintrag): Promise<Auftrag[]> {
    while (this.#sperren) await this.#sperren;
    const stand = this.#offeneSeite(f.path) ?? f.stand ?? (await this.#gespeicherteSeite(f.path));
    // Während die Engine las, kann ein Schritt des Lassos eine Sperre angestoßen haben. Von hier bis zur Prüfung steht kein `await` mehr.
    while (this.#sperren) await this.#sperren;
    if (!stand) return [];
    const nachId = new Map(stand.strokes.map((s) => [s.id, s]));
    // Eine Lesung, von deren Strichen keiner mehr auf der Seite ist (ganz radiert), gibt es nicht mehr: Sie geht nicht als Zeile darüber mit.
    // Weggeräumt wird nur, wenn der Stand einen der fälligen Striche kennt. Kennt er keinen, ist er vielleicht noch die Fläche der vorigen
    // Seite (kurz nach einem Seitenwechsel), und aus ihm geht ohnehin keine Anfrage.
    const kenntFaellige = [...f.ids].some((id) => nachId.has(id));
    const uebrig = kenntFaellige ? eintrag.zeilen.filter((z) => z.striche.some((id) => nachId.has(id))) : eintrag.zeilen;
    if (uebrig.length !== eintrag.zeilen.length) {
      eintrag.zeilen = uebrig;
      const sig = this.#zeilenSignale.get(f.path);
      if (sig) sig.value = uebrig;
      void this.#merkeSeite(f.path, eintrag);
    }
    const gelesen = new Set(eintrag.zeilen.map((z) => z.schluessel));
    const gesperrt = this.#gesperrt(f.path, eintrag);
    const seite = new Set(nachId.keys());
    const auftraege: Auftrag[] = [];
    for (const zeile of zeilenVon(stand.strokes, stand.felder)) {
      if (!zeile.striche.some((id) => f.ids.has(id))) continue;
      const schluessel = strichSchluessel(zeile.striche);
      if (gelesen.has(schluessel) || this.#unterwegs(f.path, schluessel)) continue;
      const striche = zeile.striche.map((id) => nachId.get(id)!);
      // Ein einziger Strich von vorher (bei „Prüfen“ aus, vor dem Update) sperrt die ganze Zeile, auch später. Ebenso einer, den das
      // Lasso aus solcher Schrift hierher brachte (gesperrte Zeit).
      if (!striche.every((s) => this.#freigegeben(s.t) && !gesperrt.has(s.t))) continue;
      const label = stand.felder.find((x) => x.id === zeile.feld)?.label ?? '';
      auftraege.push({ path: f.path, zeile, schluessel, striche, seite, label, kontext: stand.kontext, eintrag, epoche: this.#epoche, stoerungen: 0 });
    }
    return auftraege;
  }

  #offeneSeite(path: string): Stand | null {
    const q = this.#quellen.get(path);
    return q ? { strokes: q.page().strokes, felder: q.felder, kontext: q.kontext() } : null;
  }

  /**
   * Eine Seite, die nicht offen ist, aus der Engine. Nur mit `peek`: `read` bände die Seite dieses Fensters an den gelesenen Text, und
   * eine Sitzung, die dieselbe Seite schon offen hat, schriebe dann auf einer Grundlage, die sie nie gelesen hat.
   */
  async #gespeicherteSeite(path: string): Promise<Stand | null> {
    const info = this.#seitenInfo.get(path);
    const text = info ? await this.#engine.peek(path) : null;
    return info && text !== null ? { strokes: parsePage(text).strokes, felder: info.felder, kontext: info.kontext } : null;
  }

  /**
   * Die Ids der Striche, die jetzt auf der Seite der Zeile sind (siehe `#gehtNoch`): von der angemeldeten Seite (`offen`), aus der auch
   * `#auftraegeVon` baut. Sonst die aus der Engine und die vom Abmelden der Seite (`#abgemeldet`) zusammen: Die Engine hat die neuesten
   * vielleicht noch nicht, und was die Seite beim Abmelden hatte, nimmt sie der Zeile nicht weg. Ohne beides (die Engine hat die Seite
   * nicht oder kann sie nicht lesen, und Striche vom Abmelden gibt es nicht, etwa nach einem Neustart) gilt der Stand vom Bau der Zeile
   * (`Auftrag.seite`).
   */
  async #stricheDa(a: Auftrag): Promise<StricheDa> {
    const offen = this.#offeneSeite(a.path);
    if (offen) return { ids: new Set(offen.strokes.map((s) => s.id)), offen: true };
    const abgemeldet = this.#abgemeldet.get(a.path);
    let gespeichert: Stand | null = null;
    try {
      gespeichert = await this.#gespeicherteSeite(a.path);
    } catch {
      // Die Seite lässt sich nicht lesen.
    }
    if (!gespeichert && !abgemeldet) return { ids: a.seite, offen: false };
    return { ids: new Set([...(gespeichert?.strokes.map((s) => s.id) ?? []), ...(abgemeldet ?? [])]), offen: false };
  }

  /**
   * Ob die Zeile `a` vorn in der Schlange jetzt geht, mit den Strichen, die auf ihrer Seite sind (`da`). Seit sie gebaut wurde, kann
   * einer weg sein: radiert, nach dem Ziehen zurückgenommen oder beim Teil-Radieren in Stücke mit neuen Ids zerfallen. Dann geht sie
   * nicht, wie sie gebaut wurde:
   * - Von einer offenen Seite auch nicht gekürzt: An der Stelle des Strichs können jetzt seine Stücke stehen, ohne sie läse Claude ein
   *   Wort mit einer Lücke. Ihre übrigen Striche werden wieder fällig, und `#auftraegeVon` baut die Zeile von der Seite neu, mit allen
   *   Prüfungen von Freigabe und Sperren, aus derselben Seite wie `#stricheDa` (`#offeneSeite`), nie aus der Engine: Die neue Zeile hat
   *   beim Senden alle Striche da, wenn sich die Seite nicht inzwischen wieder ändert. So wird keine Zeile ohne Ende neu gebaut.
   * - Sonst (die Seite ist nicht offen, aus ihr lässt sich nichts neu bauen) wird sie auf die Striche gekürzt, die da sind (`gekuerzt`).
   *   Bleibt keiner, oder ist der Rest eine Zeile, die schon gelesen ist, geht sie nicht.
   * Geht sie nicht, nimmt `#weiter` sie ohne Anfrage und ohne Kosten aus der Schlange.
   */
  #gehtNoch(a: Auftrag, da: StricheDa): boolean {
    if (a.zeile.striche.every((id) => da.ids.has(id))) return true;
    if (da.offen) {
      const ids = new Set(a.zeile.striche.filter((id) => da.ids.has(id)));
      if (ids.size) {
        this.#faellig.push({ path: a.path, ids });
        // Gebaut wird erst nach einem `await`: Dann ist diese Zeile schon aus der Schlange.
        void this.#wandle();
      }
      return false;
    }
    const rest = gekuerzt(a, da.ids);
    if (!rest || a.eintrag.zeilen.some((z) => z.schluessel === rest.schluessel)) return false;
    a.zeile = rest.zeile;
    a.striche = rest.striche;
    a.schluessel = rest.schluessel;
    return true;
  }

  /** Ob diese Zeile (gleiche Striche) schon in der Warteschlange steht oder gerade gefragt wird. */
  #unterwegs(path: string, schluessel: string): boolean {
    const gleicheZeile = (a: Auftrag) => a.path === path && a.schluessel === schluessel;
    return this.#schlange.some(gleicheZeile) || (this.#imFlug !== null && gleicheZeile(this.#imFlug.auftrag));
  }

  /** Reiht eine Zeile hinten ein. Wartet noch eine ältere Fassung derselben Zeile (ein gemeinsamer Strich), fällt die weg. */
  #einreihen(a: Auftrag): void {
    this.#schlange = this.#schlange.filter((b) => b.path !== a.path || !teilen(a.zeile, b.zeile));
    this.#schlange.push(a);
  }

  // ---------- Die Warteschlange: eine Anfrage nach der anderen ----------

  #darfSenden(): boolean {
    const z = this.zustand.value;
    return !this.#gestoppt && z.an && z.pause === null && this.#warten === null;
  }

  /**
   * Schickt die Zeilen der Warteschlange nacheinander, höchstens eine Anfrage zur selben Zeit. Ein Bild entsteht erst, wenn der Stift ruht
   * und die Striche der Zeile noch auf ihrer Seite sind (`#gehtNoch`).
   */
  async #weiter(): Promise<void> {
    if (this.#laeuft) return;
    this.#laeuft = true;
    try {
      for (let a = this.#schlange[0]; a && this.#darfSenden(); a = this.#schlange[0]) {
        if (!(await this.#stiftRuhig())) return;
        // Während des Wartens kann die Zeile ersetzt oder „Prüfen“ ausgeschaltet worden sein.
        if (this.#schlange[0] !== a || !this.#darfSenden()) continue;
        if (this.#stundeVoll()) return;
        let body: Record<string, unknown> | null = null;
        try {
          const da = await this.#stricheDa(a);
          // Ebenso, während die Engine las. Dann ändert `#gehtNoch` nichts: Nach dem Ausschalten würde sonst Altes wieder fällig.
          if (this.#schlange[0] !== a || !this.#darfSenden()) continue;
          if (this.#gehtNoch(a, da)) body = await this.#anfrage(a, da.ids);
        } catch {
          // Ohne Bild oder Text keine Anfrage: Die Zeile fällt weg.
        }
        // Während Bild und Wörterbuch entstanden, kann die Zeile ersetzt oder „Prüfen“ ausgeschaltet worden sein.
        if (this.#schlange[0] !== a || !this.#darfSenden()) continue;
        this.#schlange.shift();
        if (body === null) {
          this.#merkeWartend(a.path);
          continue;
        }
        const abbruch = new AbortController();
        this.#imFlug = { auftrag: a, abbruch };
        let antwort: LeseAntwort;
        try {
          antwort = await this.#lesen({ key: this.#key, body, n: a.zeile.woerter.length, signal: abbruch.signal });
        } catch {
          antwort = { ok: false, grund: 'unavailable', usage: null };
        }
        if (abbruch.signal.aborted) return; // `stop()`: Die Antwort zählt nicht.
        // Gezählt wird nach der Antwort, und ein Versuch ohne Netz kostet nichts.
        if (!(!antwort.ok && antwort.grund === 'offline')) this.#stunde.zahl++;
        this.#nimmAntwort(a, antwort);
        this.#imFlug = null;
        this.#merkeWartend(a.path);
      }
    } finally {
      this.#laeuft = false;
    }
  }

  /** Sind in der laufenden Stunde schon `jeStunde` Anfragen gegangen, pausiert das Prüfen bis zur vollen Stunde und geht dann von selbst weiter. */
  #stundeVoll(): boolean {
    const jetzt = this.#jetzt();
    const nr = Math.floor(jetzt / STUNDE_MS);
    if (this.#stunde.nr !== nr) this.#stunde = { nr, zahl: 0 };
    if (this.#stunde.zahl < LESEN.jeStunde) return false;
    const text = `Mehr als ${LESEN.jeStunde} Zeilen in dieser Stunde, weiter um ${nextFullHour(new Date(jetzt))}`;
    this.zustand.value = { ...this.zustand.value, pause: { grund: 'stunde', text } };
    clearTimeout(this.#stundenTimer);
    this.#stundenTimer = setTimeout(() => {
      this.#stundenTimer = undefined;
      if (this.zustand.value.pause?.grund !== 'stunde') return;
      this.zustand.value = { ...this.zustand.value, pause: null };
      void this.#weiter();
    }, (nr + 1) * STUNDE_MS - jetzt);
    return true;
  }

  /**
   * Der Körper der Anfrage, `null` ohne Bild. `da` sind die Ids der Striche, die jetzt auf der Seite sind (`#stricheDa`). Wörterbuch und
   * Zeilen darüber kommen erst jetzt, so sind sie so neu wie möglich.
   */
  async #anfrage(a: Auftrag, da: ReadonlySet<string>): Promise<Record<string, unknown> | null> {
    const bild = await this.#bild(a.zeile, a.striche);
    if (bild === null) return null;
    const woerterbuch = await this.#frischesWoerterbuch();
    // Die Zeilen darüber im selben Feld, von oben nach unten. Eine ältere Lesung derselben Zeile gehört nicht dazu, ebenso eine, von
    // deren Strichen einer jetzt nicht auf der Seite ist (`da`): Ihr Text stimmt nicht mehr, oder sie ist das Original einer umgefärbten
    // Zeile, das für Rückgängig bleibt (siehe `umziehen`). Derselbe Text geht nur einmal mit, an seiner untersten Stelle.
    const darueber = a.eintrag.zeilen
      .filter(
        (z) =>
          z.feld === a.zeile.feld &&
          z.box[1] < a.zeile.box[1] &&
          z.text.trim() !== '' &&
          z.striche.every((id) => da.has(id)) &&
          !z.striche.some((id) => a.zeile.striche.includes(id)),
      )
      .sort((x, y) => x.box[1] - y.box[1])
      .map((z) => z.text.trim());
    const einmal = darueber.filter((text, i) => darueber.lastIndexOf(text) === i);
    const kontext = kontextText({ ...a.kontext, feld: a.label }, einmal, a.zeile.woerter.length);
    return leseAnfrage({ model: this.#model, woerterbuch, kontext, bild });
  }

  /**
   * Eine gelesene Zeile (auch eine in falscher Form, ohne Text und Marken: Sie geht nie wieder) wird abgelegt und gezählt. Ohne Netz
   * und bei Schlüssel oder Guthaben kommt sie wieder vorn in die Schlange, bei einer Störung ans Ende, damit sie die anderen nicht
   * aufhält, und nach `versuche` Störungen bleibt sie ungeprüft: Sie wird ohne Lesung abgelegt wie eine in falscher Form, aber nicht
   * gezählt. Das alles nicht, wenn sie vor dem letzten Ausschalten kam oder eine neuere Fassung schon wartet. Ohne Netz und bei einer
   * Störung wartet die Schlange danach `nochmalMs` (ohne Netz bis höchstens `online()`), auch wenn der nächste Versuch wieder scheitert:
   * So entsteht nie eine Schleife von Anfragen.
   */
  #nimmAntwort(a: Auftrag, antwort: LeseAntwort): void {
    if (antwort.ok || antwort.grund === 'form') {
      this.#ablehnungen = antwort.ok ? 0 : this.#ablehnungen + 1;
      if (this.#ablehnungen >= LESEN.ablehnungen && this.zustand.value.pause === null) {
        this.zustand.value = { ...this.zustand.value, pause: { grund: 'ablehnung', text: ABLEHNUNG_TEXT } };
      }
      this.#legeAb(a, antwort.ok ? gelesenAus(a, antwort.lesung) : ohneLesung(a));
      this.#zaehle(antwort.usage);
      return;
    }
    const grund = antwort.grund;
    if (grund === 'key' || grund === 'credit') this.zustand.value = { ...this.zustand.value, pause: { grund, text: FAILURE_TEXT[grund] } };
    if (a.epoche !== this.#epoche) return;
    const neuere = this.#schlange.some((b) => b.path === a.path && teilen(a.zeile, b.zeile));
    if (grund === 'unavailable') {
      a.stoerungen++;
      // Wartet schon eine neuere Fassung, geht sie an ihrer Stelle.
      if (!neuere && a.stoerungen < LESEN.versuche) this.#schlange.push(a);
      else if (!neuere) this.#legeAb(a, ohneLesung(a));
    } else if (!neuere) this.#schlange.unshift(a);
    if (grund === 'offline' || grund === 'unavailable') {
      clearTimeout(this.#warten?.timer);
      const timer = setTimeout(() => {
        this.#warten = null;
        void this.#weiter();
      }, LESEN.nochmalMs);
      this.#warten = { grund, timer };
    }
  }

  /**
   * Legt die neue Lesung im geladenen Eintrag der Seite ab und speichert ihn ganz. Ältere Lesungen der Seite, die einen Strich mit ihr
   * teilen, gehören zu einer früheren Fassung und fallen weg.
   */
  #legeAb(a: Auftrag, gelesen: GeleseneZeile): void {
    const e = a.eintrag;
    const neu = new Set(gelesen.striche);
    e.zeilen = [...e.zeilen.filter((z) => !z.striche.some((id) => neu.has(id))), gelesen];
    const s = this.#zeilenSignale.get(a.path);
    if (s) s.value = e.zeilen;
    void this.#merkeSeite(a.path, e);
  }

  #zaehle(usage: Usage | null): void {
    const jetzt = this.#jetzt();
    const monat = todayVienna(new Date(jetzt)).slice(0, 7);
    const cents = usage ? costCents(this.#model, usage) : 0;
    void this.#schreibe(() => this.#speicher.zaehle(monat, cents));
  }

  /**
   * Das Wörterbuch frisch aus der Engine, durch die Warteschlange der Datei: Ein Lesen nach „Ins Wörterbuch“ sieht das neue Wort. Kam
   * seit Beginn des Lesens ein Wort dazu, bleibt die Liste, wie sie ist. Lässt sich die Datei nicht lesen, gilt die bisherige Liste.
   * Gelesen wird mit `peek`, das bindet nichts. Änderungen aus Obsidian bringt die Abfrage der Engine in die Kopie.
   */
  async #frischesWoerterbuch(): Promise<string[]> {
    const stand = this.#buchStand;
    let liste: string[];
    try {
      liste = woerterAus(await noteQueue(this.#engine, WOERTERBUCH_PFAD)(() => this.#engine.peek(WOERTERBUCH_PFAD)));
    } catch {
      return this.woerterbuch.value;
    }
    if (stand !== this.#buchStand) return this.woerterbuch.value;
    if (!gleich(liste, this.woerterbuch.value)) this.woerterbuch.value = liste;
    return liste;
  }
}
