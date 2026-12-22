import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Box } from '../ink/bounds';
import { SIDES, viewFor, type Side } from '../ink/chain';
import { GestureFilter, TAP_SLOP_PX, type Pt2, type View } from '../ink/gestures';
import { LASSO_HINWEIS } from '../ink/lasso';
import { meterLabel, type MeterSummary } from '../ink/meter';
import { InkSurface, type NeighborPage } from '../ink/surface';
import { serializePage } from '../ink/svg';
import type { FieldBox, InkColor, Page, Stroke } from '../ink/types';
import { auswahlPng, auswahlPngBase64 } from '../lib/auswahlBild';
import { leseAuswahl } from '../lesen/auswahlLesen';
import type { KiModel, VollbildWerkzeuge } from '../lib/settings';
import { bildKopieren } from './zwischenablage';
import { effect, useSignal, type ReadonlySignal, type Signal } from '@preact/signals';
import { FuellerPanel, fuellerPanel } from './FuellerPanel';
import { historieNach, type Historie } from './historie';
import { inkPrefs } from './inkPrefs';
import { inkTools } from './inkTools';
import { noteDayOf, pageHeader, pageLabel } from '../ki/pageInfo';
import { todayVienna, type Day } from '../lib/dates';
import { calendarTargets, tapTargetAt, tapTargets, todayMarks, type Layout } from '../pages/layouts';
import type { SyncEngine } from '../sync/engine';
import { normalizePath } from '../sync/paths';
import type { AskHooks } from './ask';
import { watchCards } from './cardGestures';
import { placeLayer } from './cardStyle';
import { offerHandoff, takeHandoff, updateHandoff, type Handoff } from './handoff';
import { ablage, ladeAblage, merkeAblage } from './lassoAblage';
import { EinfuegenMenue, LassoMenue } from './LassoMenue';
import { knopfFuer, schutzstreifenVon } from './leisteTreffer';
import { useMitlesen, type PruefenHooks } from './Lesemarken';
import type { Neighbors, NeighborSpec } from './neighbors';
import { PageSession, previewStrokes, type Phase } from './pageSession';
import { capturePointer, schluckeKlickNachStift, useActivation } from './pointerBits';
import { QuickSwitch } from './QuickSwitch';
import { retryCues } from './retryCues';
import { routeHash, type Route } from './router';
import { pruefenTitel } from './toolActions';
import { TextFenster } from './TextFenster';
import { Icon, Toolbar } from './Toolbar';
import { checkForUpdate, reloadApp } from '../lib/appUpdate';
import { ToolTab } from './ToolTab';
import { ToolWheel } from './ToolWheel';

// Eine Seite zum Schreiben, ganz gleich ob Tag, Woche oder Monat: Das Layout sagt, welche Felder und welchen Hintergrund
// sie hat. Lesen, Speichern und fremde Änderungen übernimmt `PageSession`, diese Datei verbindet sie mit der Schreibfläche
// und der Werkzeugleiste. Der Stand des Abgleichs und die Meldungen zeigt die Leiste oben (`TopBar`).

/** Was jede Seite von der App bekommt, gleich welchen Typs. */
export type PageProps = {
  engine: SyncEngine;
  /** Nur ansehen (Firmen-PC): keine Werkzeuge, es wird nie geschrieben. */
  readOnly: boolean;
  /** Glättung des Stifts (σ) und Vorhersage aus den Einstellungen. */
  sigma: number;
  prediction: boolean;
  /** Zeile mit der Messung der Schreibverzögerung über der Seite, siehe `Settings.messung`. */
  messung?: boolean;
  /** Ort des Schnellwechsels, siehe `Settings.quickSwitchPos`. */
  quickSwitchPos?: [number, number];
  onQuickSwitchMove(pos: [number, number]): void;
  /** Im Vollbild: womit man die Werkzeuge erreicht. Dann zeigt die Seite weder Werkzeugleiste noch Kopfdaten noch den Ersatzknopf „Ganze Seite“. Sonst `null`. */
  vollbild?: VollbildWerkzeuge | null;
  /** Wohin ‹ und › im Vollbild führen, mit ihrer Beschriftung, und ob es dorthin einen Schritt gibt: dieselben Ziele wie in der Leiste oben. */
  nav?: { back: Route; forward: Route; labels: [string, string]; canBack: boolean; canForward: boolean };
  /** Schaltet das Vollbild aus (der Knopf „Vollbild aus“ im Rad). */
  onVollbildAus?(): void;
  /**
   * „Frag Claude“, nur am iPad mit Schlüssel (siehe `App`): Die Seite meldet sich an, sobald sie gelesen ist, und ihr Knopf in
   * Werkzeugleiste, Rad und Lasche öffnet das Fenster. Ohne diese Angabe gibt es den Knopf nicht.
   */
  ask?: AskHooks;
  /**
   * Mitlesen, nur wo es „Frag Claude“ gibt (siehe `App`): Auf Tag, Woche, Monat und Besprechung ohne Tabelle meldet sich die Seite
   * beim Mitleser an, sobald sie gelesen ist, gibt ihm jeden neuen Strich und zeigt seine Marken (siehe `useMitlesen`).
   */
  pruefen?: PruefenHooks;
  /** Schlüssel und Modell für „Als Text kopieren“, nur wo es „Frag Claude“ gibt (siehe `App`). Ohne diese Angabe gibt es den Knopf nicht. */
  ki?: { key: string; model: KiModel };
  /**
   * Nur am Firmen-PC (siehe `App`): Die Maus zieht einen Rahmen, der Handschrift auswählt, statt die Seite zu verschieben (siehe
   * `SurfaceOptions.rahmen`), das Menü der Auswahl bietet nur das Kopieren, und Escape beendet die Auswahl.
   */
  rahmen?: boolean;
};

/** Was das Formular über einer Seite mit Kopfdaten von der Seite bekommt. */
export type KopfTools = {
  /** Die Kopfdaten, wie sie jetzt gelten. */
  meta: Record<string, string>;
  /** Solange die Seite nicht gelesen ist (`bereit`), lässt sich der Kopf nicht ändern: Sonst entstünde neben einer Seite, die man noch nicht sieht, eine zweite. */
  phase: Phase;
  /**
   * Ändert die genannten Kopfdaten: auf dem Bildschirm, im Hintergrund und in der Datei. Die Seite bleibt dieselbe, ihre
   * Striche und ihr Verlauf für Rückgängig auch, ebenso ein Strich, der gerade entsteht.
   */
  edit(patch: Record<string, string>): void;
  /** Die Seite, wie sie jetzt ist, mit allen Strichen und den neuesten Kopfdaten. */
  current(): Page;
  /** Die Seite wird gelöscht: Von ihr wird nichts mehr gespeichert. Endet, wenn kein Speichern mehr läuft. */
  retire(): Promise<void>;
  /**
   * Das Tor gegen Handballen der Seite. Was das Formular über die Bühne legt und Zeiger annimmt (die Karte der vorbereiteten Punkte
   * auf Tabellenseiten), fragt dasselbe Tor: Die Hand, die beim Schreiben aufliegt, löst dort nichts aus.
   */
  filter: GestureFilter;
};

/** Eine Seite, deren Kopfdaten man ändern kann (die Besprechung): Sie bekommt ein Formular über der Fläche. */
export type Kopf = {
  /** Ergänzt eine Seite um das, was ihr fehlt: Kopfdaten aus dem Namen der Besprechung, den Schlüssel aus ihrem Dateinamen. */
  complete(page: Page): Page;
  /** Felder und Hintergrund zu bestimmten Kopfdaten: Der Hintergrund der Datei zeigt sie. */
  layoutFor(meta: Record<string, string>): { fields: FieldBox[]; background: string };
  /** Das Formular. */
  form(tools: KopfTools): ComponentChildren;
};

type Props = PageProps & {
  /**
   * Felder und Hintergrund dieser Seite. Eine andere Seite ist ein neues `PageView` (die App setzt dafür den `key`):
   * Jede Seite schreibt nur mit ihren eigenen Feldern und ihrem eigenen Hintergrund.
   */
  layout: Layout;
  /** Pfad der Seitendatei im Vault. */
  path: string;
  /**
   * Nur für Seiten mit Kopfdaten. Das Formular darf bei jedem Zeichnen ein neues Objekt sein: Die Seite liest immer das
   * neueste, öffnet sich deswegen aber nicht neu.
   */
  kopf?: Kopf;
  /**
   * Bauteile, die über der Schreibfläche liegen und mit der Seite wandern und zoomen (die Karten der Tagesseite). Sie
   * stehen in Seiteneinheiten, 1192 mal 1590 Punkte groß. Der Stift schreibt nicht in den Rechtecken der Karten (`Layout.cards`).
   * Eine Seite mit Kopfdaten kann sie nach ihnen richten: Dann ist `overlay` eine Funktion der Kopfdaten, die gerade gelten (die
   * Besprechung zeigt die vorbereiteten Punkte nur auf Notizseiten). `gelesen` ist `false`, solange die Seitendatei noch geladen
   * wird: Dann kennt die Funktion die Art der Seite noch nicht und zeigt besser nichts, sonst läge die Handschrift kurz über einer
   * Tabelle. Die Ebene der Karten bleibt dabei stehen, auch wenn die
   * Funktion nichts zeigt: Was nach einem Wechsel der Art dazukommt, liegt so gleich an seiner Stelle. `ansicht` ist die Ansicht
   * der Fläche (Maßstab und Versatz), für Teile, die am Rand der Bühne stehen bleiben.
   */
  overlay?: ComponentChildren | ((meta: Record<string, string>, gelesen: boolean, ansicht: ReadonlySignal<View | null>) => ComponentChildren);
  /**
   * SVG nur für den Bildschirm, über dem Hintergrund und der Markierung für heute: die Geburtstage, Termine und Prioritäten in
   * Woche und Monat und die Geburtstage in der Kopfzeile der Tagesseite. Es kommt nie in die Datei. Ändert es sich, zeigt die
   * Fläche es, ohne neu zu entstehen: Striche, Rückgängig, Ansicht und ein Strich, der gerade entsteht, bleiben. Seiten mit
   * Kopfdaten zeigen ihren eigenen Hintergrund und kein `marks`.
   */
  marks?: string;
  /** Zusatz zum Namen eines Tages in der Liste „Tage dieser Seite“, zum Beispiel `2 Termine, 1 Priorität`. Leer heißt: keiner. */
  dayInfo?: (day: Day) => string;
  /** Text, den „Frag Claude“ auf dieser Seite nach ihrer Kopfzeile mitschickt. Gelesen wird er erst beim Fragen. */
  askExtra?: () => Promise<string>;
  /**
   * Die Seiten über und unter dieser (Tag, Woche, Monat, siehe `neighborsOf`), jede mit ihrem `marks` (`withMarks`): Die Fläche
   * zeigt sie als Vorschau, man scrollt in sie hinein, und wer loslässt, während eine die Mitte bedeckt, hat sie offen. Ihre
   * Dateien werden nur gelesen, und nur für einen neuen Pfad neu: Ein neues Objekt mit anderem `marks` ändert nur den
   * Hintergrund ihrer Vorschau.
   */
  neighbors?: Neighbors;
  /**
   * Die Seite mit den Strichen, die die Fläche gerade zeigt: nach jeder Änderung auf der Fläche und jedes Mal, wenn die Fläche
   * eine Seite bekommt (Seite gelesen, fremde Änderung, Übergabe beim Weiterscrollen). Die Sperrenseite sieht daran, welche
   * Plätze Tinte haben. Darf bei jedem Zeichnen neu sein: Die Fläche entsteht deswegen nicht neu.
   */
  onStrokes?(page: Page): void;
};

/**
 * Ein Nachbar, wie ihn die Fläche zeigt: wer er ist, der Pfad seiner Datei in NFC, was die Vorschau zeigt und ob ihre Striche
 * aus seiner Datei stammen (`read`: die Datei war gelesen, auch als „gibt es nicht“).
 */
type ShownNeighbor = { spec: NeighborSpec; path: string; page: NeighborPage; read: boolean };
type ShownNeighbors = Record<Side, ShownNeighbor | null>;

const pagesOf = (n: ShownNeighbors) => ({ above: n.above?.page ?? null, below: n.below?.page ?? null });
/** Wird ein Nachbar zur offenen Seite, liegt die bisherige von ihm aus auf der anderen Seite. */
const ACROSS: Record<Side, Side> = { above: 'below', below: 'above' };

/** Die Kopfdaten einer Seite ohne Kopf. */
const NO_META: Record<string, string> = {};

/** So lange steht ein Hinweis des Lassos über der Fläche (zum Beispiel, warum die Auswahl zurücksprang). */
const LASSO_HINWEIS_MS = 2500;

const UNREADABLE = 'Diese Seite lässt sich nicht lesen und wird nicht verändert.';
const TOO_NEW = 'Diese Seite stammt aus einer neueren Version der App. Bitte neu laden.';
const BLOCKED = 'Die App öffnet diese Seite nicht, denn Wörter wie Passwort sind im Dateinamen nicht erlaubt.';
const NOT_LOADED = 'Diese Seite konnte nicht geladen werden. Neuer Versuch, sobald das Netz da ist.';

/**
 * Testzugang: nur lesen, enthält keine Geheimnisse. Er steht da, sobald die Seite gelesen ist. `screenBackground` ist der
 * Hintergrund, den die Fläche gerade zeigt, mit allem, was nur auf dem Bildschirm steht. `neighbors` sagt, wie viele Striche
 * die Vorschau der Nachbarn zeigt (`null` ohne Nachbarn), `neighborBackground` den Hintergrund ihrer Vorschau. `auswahl` ist die
 * Auswahl des Lassos (Ids und Rahmen), ohne Auswahl `null`. `grundBilder` sagt, wie oft die Fläche die Seite mit ihren Strichen auf die
 * Grundebene gezeichnet hat.
 */
type TestAccess = {
  currentPage(): Page;
  toClient(x: number, y: number): { x: number; y: number };
  liveStats(): { events: number; ptsMax: number };
  screenBackground(): string;
  neighbors(): { above: number | null; below: number | null };
  neighborBackground(side: Side): string | null;
  meterSummary(): MeterSummary;
  auswahl(): { ids: string[]; box: Box } | null;
  grundBilder(): number;
};
const testAccessHolder = (): { __notizbuch?: TestAccess } => window as unknown as { __notizbuch?: TestAccess };

/** Was die Fläche über die Auswahl des Lassos meldet (`onAuswahl`). */
type Auswahl = { box: Box; zug: boolean };

/**
 * Das Menü der Auswahl (`LassoMenue`) mit Auswahl und Ansicht aus ihren Signalen. Es liest sie selbst: So zeichnet beim Blättern und
 * Zoomen nur das Menü neu, nicht die ganze Seite, und ohne Auswahl hört es gar nicht auf die Ansicht. Die Größe der Bühne misst es
 * dabei an ihrem Element.
 */
function MenueDerAuswahl(p: {
  auswahl: Signal<Auswahl | null>;
  ansicht: Signal<View | null>;
  buehne: RefObject<HTMLDivElement | null>;
  filter: GestureFilter;
  onAusschneiden(): void;
  onKopieren(): void;
  onLoeschen(): void;
  onFarbe(c: InkColor): void;
  onBild(): void;
  onText?: () => void;
  onFragen?: () => void;
  nurKopieren?: boolean;
}) {
  const auswahl = p.auswahl.value;
  if (!auswahl) return null;
  const stage = p.buehne.current;
  return (
    <LassoMenue
      auswahl={auswahl}
      ansicht={p.ansicht.value}
      buehne={{ w: stage?.clientWidth ?? 0, h: stage?.clientHeight ?? 0 }}
      filter={p.filter}
      onAusschneiden={p.onAusschneiden}
      onKopieren={p.onKopieren}
      onLoeschen={p.onLoeschen}
      onFarbe={p.onFarbe}
      onBild={p.onBild}
      onText={p.onText}
      onFragen={p.onFragen}
      nurKopieren={p.nurKopieren}
    />
  );
}

/**
 * Das Menü „Einfügen“ (`EinfuegenMenue`) an der Stelle, die die Fläche meldet (`onEinfuegenOrt`), nur wenn etwas kopiert ist (`ablage`).
 * Wie `MenueDerAuswahl` liest es Ort, Ansicht und das Kopierte selbst.
 */
function MenueZumEinfuegen(p: { ort: Signal<Pt2 | null>; ansicht: Signal<View | null>; buehne: RefObject<HTMLDivElement | null>; filter: GestureFilter; onEinfuegen(): void }) {
  const ort = p.ort.value;
  if (!ort || !ablage.value) return null;
  const stage = p.buehne.current;
  return (
    <EinfuegenMenue
      ort={ort}
      ansicht={p.ansicht.value}
      buehne={{ w: stage?.clientWidth ?? 0, h: stage?.clientHeight ?? 0 }}
      filter={p.filter}
      onEinfuegen={p.onEinfuegen}
    />
  );
}

export function PageView(p: Props) {
  const { engine, layout, path, sigma, prediction, kopf, overlay, marks = '' } = p;
  // Das zweite Fenster eines Geräts (die Engine liest nur) schreibt nichts, auch keine Kopfdaten.
  const locked = engine.readOnly;
  const readOnly = p.readOnly || locked;
  const rahmen = p.rahmen === true;
  const stage = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  /** Die Leiste mit den Werkzeugen. Ohne sie (Vollbild, nur ansehen) ist `current` null. */
  const leiste = useRef<HTMLDivElement>(null);
  /**
   * Löst den Knopf der Leiste aus, der zu einem Stifttipp bei x, y (Bildschirmpunkte) gehört (`knopfFuer`), und sagt, ob es einen gab.
   * Ein Klick, den Safari aus dem Tipp danach noch macht, oft auf einen Knopf gleich daneben, löst nichts mehr aus.
   */
  const knopfAusloesen = (x: number, y: number): boolean => {
    const knopf = leiste.current && knopfFuer(leiste.current, x, y);
    if (!knopf) return false;
    knopf.click();
    schluckeKlickNachStift();
    return true;
  };
  const frame = useRef<HTMLDivElement>(null);
  const cards = useRef<HTMLDivElement>(null);
  const surface = useRef<InkSurface | null>(null);
  const sessionRef = useRef<PageSession | null>(null);
  const kopfRef = useRef(kopf);
  kopfRef.current = kopf;
  const strokesRef = useRef(p.onStrokes);
  strokesRef.current = p.onStrokes;
  const messungRef = useRef(p.messung ?? false);
  messungRef.current = p.messung ?? false;
  // Ein Tor gegen Handballen für Fläche und Schnellwechsel: Beide liegen dort, wo beim Schreiben die Hand ruht.
  const [palm] = useState(() => new GestureFilter());
  // Heute, solange die Seite offen ist: Die Markierung und `aria-current` sollen sich nicht mitten im Schreiben ändern.
  const [today] = useState(() => todayVienna());
  const days = useMemo(() => tapTargets(layout), [layout]);
  const calendar = useMemo(() => calendarTargets(layout), [layout]);
  // Was die Fläche ohne `marks` als Hintergrund zeigt: den Hintergrund der Seite (nur er kommt in die Datei) und die Markierung
  // für heute.
  const shown = useMemo(() => layout.background() + todayMarks(layout, today), [layout, today]);
  // Das `marks`, das die Fläche zeigt. Zeigt die Sitzung die Seite neu (`setPage`), nimmt sie es mit. Neu wird es erst in dem
  // Effekt, der es auch zeigt (unten): Bis dahin bleibt die Sitzung bei dem, was zu sehen ist.
  const marksRef = useRef(marks);
  // Die Nachbarn, die die Fläche zeigt. Neu werden sie im Effekt, der sie liest (unten). Eine neue Fläche bekommt sie gleich, und
  // wohin ein Wechsel führt, steht auch hier: zu dem Nachbarn, der zu sehen war.
  const shownNeighbors = useRef<ShownNeighbors>({ above: null, below: null });
  // Die Nachbarn, wie die Seite sie gerade bekommt, für den Effekt der Fläche: Er entsteht nicht neu, wenn sie sich ändern.
  const neighborsRef = useRef(p.neighbors);
  neighborsRef.current = p.neighbors;
  // Öffnete die Seite durch Weiterscrollen (Übergabe, siehe `handoff.ts`) und hatte die verlassene Seite ihre Datei gelesen oder war
  // sie ein Entwurf (siehe `read` im Effekt der Fläche), liegt hier bis zum ersten Lesen der Nachbarn, auf welcher Seite sie als
  // Nachbarin hängt. Dieses Lesen lässt ihre Datei aus: Ihre Sitzung speichert vielleicht noch.
  const keptFrom = useRef<Side | null>(null);
  const [phase, setPhase] = useState<Phase>('laden');
  // Der Hinweis „Seite wird geladen“ kommt erst, wenn feststeht, dass die Seite nicht schon zu sehen ist (im Effekt der Fläche):
  // Mit einer Übergabe, deren Vorschau gelesen war, zeigt sie bis zum Lesen ihrer Datei diese Vorschau und nimmt, wo geschrieben
  // wird, schon Striche an.
  const [loadingHint, setLoadingHint] = useState(false);
  // Eine Seite aus einer neueren Version: Vielleicht liegt diese schon bereit, dann lädt die App sie im ruhigen Moment.
  useEffect(() => {
    if (phase === 'zuNeu') checkForUpdate();
  }, [phase]);
  // Die Werkzeugwahl gilt für alle Seiten (siehe `inkPrefs`): Wer radiert und weiterblättert, radiert weiter.
  const { tool, pen: chosenPen, color, width, markerColor, markerWidth, eraserSize, eraserMode } = inkPrefs.value;
  const [history, setHistory] = useState<Historie>({ canUndo: false, canRedo: false });
  const [saveFailed, setSaveFailed] = useState(false);
  const [meterText, setMeterText] = useState('');
  const [kopfMeta, setKopfMeta] = useState<Record<string, string>>(() => kopf?.complete({ kind: layout.kind, key: layout.key, meta: {}, strokes: [] }).meta ?? {});
  const meta = kopf ? kopfMeta : NO_META;
  // Mitlesen: Die Fläche meldet über `griffe` ihre Seite, jeden neuen Strich, jeden Tipp, jede Ansicht und jeden Umbau des Lassos.
  // `griffe` bleibt dasselbe Objekt, darum steht es nicht im Effekt der Fläche.
  const lesen = useMitlesen({ pruefen: p.pruefen, path, layout, meta, bereit: phase === 'bereit' && !readOnly });
  const { griffe } = lesen;
  // Die Auswahl des Lassos und die Ansicht, wie die Fläche sie meldet. Das Menü der Auswahl folgt beiden (`MenueDerAuswahl`), das Menü
  // „Einfügen“ der Ansicht und der Stelle, an der der Stift getippt hat (`MenueZumEinfuegen`).
  const auswahl = useSignal<Auswahl | null>(null);
  const ansicht = useSignal<View | null>(null);
  const einfuegenOrt = useSignal<Pt2 | null>(null);
  // Das Kopierte gilt für alle Seiten. Gelesen wird es einmal je Engine, wo geschrieben werden kann.
  useEffect(() => {
    if (!readOnly) void ladeAblage(engine);
  }, [engine, readOnly]);
  // Der Hinweis des Lassos, den die Fläche zuletzt gemeldet hat. Jeder ist ein neues Objekt: Auch derselbe Text beginnt seine Zeit neu.
  const [lassoHinweis, setLassoHinweis] = useState<{ text: string } | null>(null);
  useEffect(() => {
    if (!lassoHinweis) return;
    const timer = setTimeout(() => setLassoHinweis(null), LASSO_HINWEIS_MS);
    return () => clearTimeout(timer);
  }, [lassoHinweis]);

  // Die Fläche entsteht, bevor der Browser die neue Seite zum ersten Mal zeigt (darum `useLayoutEffect`): Ein Effekt danach käme
  // erst nach diesem Bild, und nach jedem Wechsel stünde ein Bild lang die leere Bühne da. Beim Weiterscrollen, wo die Seite an
  // Ort und Stelle bleibt, blinkte sie dann.
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const head = kopfRef.current;
    const emptyPage = (): Page => {
      const page: Page = { kind: layout.kind, key: layout.key, meta: {}, strokes: [] };
      return head ? head.complete(page) : page;
    };
    // In die Datei kommt der Hintergrund der Seite, auf den Bildschirm dazu die Markierung für heute und das neueste `marks`.
    // Eine Seite mit Kopfdaten zeigt sie im Hintergrund: Er gehört zu den Kopfdaten, die gerade gelten.
    const background = layout.background();
    const shownFor = (meta: Record<string, string>): string => (head ? head.layoutFor(meta).background : shown + marksRef.current);
    // Weiterscrollen: Hat die Seite, von der man kam, eine Übergabe bereitgelegt, gilt sie nur beim ersten Aufbau dieser Seite.
    // Entsteht die Fläche später für dieselbe Seite neu (andere Einstellungen), ist sie verbraucht.
    const handoff = takeHandoff(path);
    // War die Vorschau dieser Seite gelesen, zeigt die Fläche von Anfang an einen gelesenen Stand der Seite: Dann nimmt sie sofort
    // Striche an (Entwurf), geschrieben wird erst nach dem ersten Lesen (siehe `PageSession`). Wo nur angesehen wird, nie.
    const draft = handoff?.read === true && !readOnly;
    // Ob die Fläche einen gelesenen Stand der Seite zeigt, mit allem, was ihre Sitzung speichert: Die Sitzung hat die Datei gelesen
    // (`bereit`), oder die Seite ist ein Entwurf. Dann zeigt die Fläche die gelesene Vorschau, und was sie dazubekommt, speichert die
    // Sitzung nach dem Lesen, auch wenn die Seite dann schon verlassen ist. Eine Übergabe sagt das der nächsten Seite weiter: Sie
    // zeigt diese Seite dann mit den Strichen aus der Übergabe und lässt ihre Datei beim ersten Lesen der Nachbarn aus (`keptFrom`).
    let read = draft;
    // Diese Seite als Nachbarin der nächsten, von dort aus auf der Seite `side`: mit allen Strichen, die sie jetzt hat, dem
    // Hintergrund, den sie gerade zeigt, und ob sie als gelesen gilt (`read`).
    const leaving = (side: Side): Handoff['from'] => ({ side, page: { strokes: view.getPage().strokes, background: view.shownBackground }, read });
    // Die Übergabe, die diese Seite zuletzt angeboten hat. Bis die nächste Seite aufgebaut ist, nimmt diese noch Eingaben an: Beim
    // Abbau (unten) kommt in die Übergabe, was sie dann ist.
    let offered: Handoff | null = null;

    const view: InkSurface = new InkSurface(el, {
      readOnly: true, // bis die Seite gelesen ist
      sigma,
      prediction,
      filter: palm,
      onChange: (page) => {
        setHistory((alt) => historieNach(alt, view.canUndo, view.canRedo));
        if (messungRef.current) setMeterText(meterLabel(view.meter.summary()));
        session.changed(page);
        strokesRef.current?.(page);
        griffe.geaendert(page);
      },
      onStrokeDone: (s) => griffe.strich(s),
      // Ein Finger oder die Maus auf einer Marke des Mitlesens öffnet ihre Karte, sonst auf einer Tageszahl den Tag. Der Stift tippt
      // nie, er schreibt.
      onTap: (at) => {
        if (griffe.tippe(at)) return;
        const hit = tapTargetAt(days, at.x, at.y) ?? tapTargetAt(calendar, at.x, at.y);
        if (hit) window.location.hash = routeHash({ view: 'tag', key: hit.day });
      },
      // Die Karten und die Marken über der Fläche liegen im Maßstab der Seite und wandern mit ihr. Der Stift schreibt nicht unter
      // die Karten, durch die Marken hindurch schon. Das Menü der Auswahl wandert auch mit.
      onView: (now) => {
        placeLayer(cards.current, now);
        griffe.ansicht(now);
        ansicht.value = now;
      },
      pfad: path,
      onAuswahl: (a) => {
        auswahl.value = a;
      },
      // Hat das Lasso Striche umgebaut (Farbe, Verschieben, Größe), ziehen die Lesungen des Mitlesens mit. Beim Einfügen nur die Sperre
      // alter Schrift (siehe `Umzug`).
      onUmzug: (u) => griffe.umzug(u),
      onHinweis: (text) => setLassoHinweis({ text }),
      onEinfuegenOrt: (at) => {
        einfuegenOrt.value = at;
      },
      // Gleich unter der Werkzeugleiste liegt auf der Fläche der Schutzstreifen: Ein Stifttipp dort gilt dem nächsten Knopf darüber
      // (`knopfFuer`, wie auf dem Rand der Leiste) und hinterlässt auf der Seite nichts. Ohne Leiste (Vollbild) gibt es keinen.
      schutzstreifen: () => (leiste.current ? schutzstreifenVon(leiste.current.getBoundingClientRect()) : null),
      onStreifenTipp: knopfAusloesen,
      noInk: layout.cards.map((card) => card.rect),
      rahmen,
      // Losgelassen, während ein Nachbar die Mitte bedeckt: Er wird die offene Seite. Die Adresse wechselt ohne neuen Eintrag
      // im Verlauf, die App baut dann die Seite neu auf wie bei jeder anderen Adresse. Damit dabei nichts springt, legt diese
      // Seite vorher eine Übergabe bereit: Die neue steht, wo sie als Nachbarin stand, zeigt zuerst ihre Vorschau, und diese
      // Seite hängt dort als Nachbarin, mit allen Strichen, die sie beim Abbau hat (auch einem, der erst dann fertig wird), und
      // dem Hintergrund, den sie zeigt. Ob die Vorschau ihre Datei schon gelesen hatte und ob diese Seite als gelesen gilt (`read`),
      // sagt sie dazu.
      onNeighbor: (side, now) => {
        const next = shownNeighbors.current[side];
        if (!next) return;
        offered = {
          path: next.path,
          view: viewFor(now, side),
          page: next.page,
          read: next.read,
          from: leaving(ACROSS[side]),
          at: Date.now(),
        };
        offerHandoff(offered);
        window.location.replace(routeHash(next.spec.route));
      },
      initialView: handoff?.view,
    });
    // Zeigt eine Seite auf der Fläche. Die Fläche meldet das nicht (`onChange` gilt nur für Änderungen auf ihr), darum meldet
    // diese Seite die Striche selbst (`onStrokes`), auch dem Mitlesen.
    const showPage = (page: Page, shownBackground: string) => {
      view.setPage(page, layout.fields, shownBackground);
      const shownPage = view.getPage();
      strokesRef.current?.(shownPage);
      griffe.gezeigt(shownPage);
    };
    const first = emptyPage();
    if (handoff) {
      // Bis ihre Datei gelesen ist, zeigt die Seite, was die Vorschau von ihr zeigte. Für die Sitzung ist das keine Änderung (die
      // Fläche meldet nichts), geschrieben wird deswegen nichts. Danach zeigt die Sitzung die Datei, wenn sie anders ist; im
      // Entwurf kommt dazu, was auf der Fläche inzwischen dazukam.
      showPage({ ...first, strokes: handoff.page.strokes }, handoff.page.background);
      const from = handoff.from;
      const spec = neighborsRef.current?.[from.side];
      if (spec) {
        // Hatte die verlassene Seite ihre Datei gelesen oder war sie ein Entwurf, bleibt es bei ihren Strichen aus der Übergabe.
        // Sonst hat sie nie geschrieben, und der Nachbar-Effekt liest sie wie jeden Nachbarn; bis dahin zeigt sie, was sie zeigte.
        if (from.read) keptFrom.current = from.side;
        const withFrom = { ...shownNeighbors.current };
        withFrom[from.side] = { spec, path: normalizePath(spec.path), page: from.page, read: from.read };
        shownNeighbors.current = withFrom;
      }
    } else showPage(first, shownFor(first.meta));
    // Entsteht die Fläche für dieselbe Seite neu (andere Einstellungen), zeigt sie gleich die Nachbarn, die schon da waren. Nach
    // einer Übergabe ist das die Seite, von der man kam.
    const known = shownNeighbors.current;
    if (known.above || known.below) view.setNeighbors(pagesOf(known));
    // Was gewählt ist, gilt sofort auch für die Fläche, gleich wo es gewählt wurde (Leiste, Schnellwechsel). Ein Signal-Effekt
    // läuft gleich bei der Änderung, nicht erst nach dem nächsten Bild: Der Stift, der danach aufsetzt, hat schon das neue Werkzeug.
    const stopPrefs = effect(() => {
      const chosen = inkPrefs.value;
      view.setTool(chosen.tool);
      view.setPen(chosen.pen);
      view.setColor(chosen.color);
      view.setWidth(chosen.width);
      view.setMarker(chosen.markerColor, chosen.markerWidth);
      view.setEraser(chosen.eraserSize, chosen.eraserMode);
      view.setScribble(chosen.scribble);
      view.setGerade(chosen.gerade);
      view.setFueller(chosen.fueller);
    });
    surface.current = view;
    view.setMessen(messungRef.current);
    griffe.flaeche(view, path);

    const access: TestAccess = {
      currentPage: () => view.getPage(),
      toClient: (x, y) => view.toClient(x, y),
      liveStats: () => view.liveStats(),
      screenBackground: () => view.shownBackground,
      neighbors: () => view.neighborStrokes,
      neighborBackground: (side) => view.neighborBackground(side),
      meterSummary: () => view.meter.summary(),
      auswahl: () => view.auswahlJetzt(),
      grundBilder: () => view.grundBilder(),
    };
    const session = new PageSession({
      engine,
      path,
      emptyPage,
      readOnly,
      draft,
      fields: layout.fields,
      background,
      completePage: head?.complete,
      layoutFor: head?.layoutFor,
      // Am Firmen-PC lässt sich der Kopf tippen, auch wo nicht geschrieben wird.
      headerWritable: head !== undefined && !locked,
      surface: {
        getPage: () => view.getPage(),
        setPage: (page) => showPage(page, shownFor(page.meta)),
        setReadOnly: (on) => view.setReadOnly(on),
      },
      retryCues,
      onPhase: (next) => {
        if (next === 'bereit') read = true;
        setHistory((alt) => historieNach(alt, view.canUndo, view.canRedo));
        setPhase(next);
        setKopfMeta(view.getPage().meta);
        testAccessHolder().__notizbuch = access;
      },
      onSaveFailed: setSaveFailed,
    });
    sessionRef.current = session;
    setPhase('laden');
    setLoadingHint(!handoff?.read);
    void session.reload();

    return () => {
      stopPrefs();
      if (testAccessHolder().__notizbuch === access) delete testAccessHolder().__notizbuch;
      surface.current = null;
      sessionRef.current = null;
      view.finishInput(); // ein Strich, der gerade entsteht, gehört noch zur Seite
      // Und zu ihr als Nachbarin der nächsten Seite: Deren Aufbau kommt erst nach diesem Abbau und nimmt dann die Übergabe.
      if (offered) updateHandoff(offered, leaving(offered.from.side));
      session.close();
      view.destroy();
      auswahl.value = null; // die Auswahl gehörte zur Fläche, die jetzt geht
    };
  }, [engine, layout, path, days, calendar, shown, readOnly, locked, sigma, prediction, palm, rahmen]);

  // Neue Geburtstage, Termine und Prioritäten (Woche, Monat) und neue Geburtstage im Kopf der Tagesseite zeigt die Fläche an Ort
  // und Stelle. Darum steht `marks` nicht im Effekt oben: Eine neue Fläche verlöre den Strich, der gerade entsteht, und den Verlauf
  // für Rückgängig. Dieser Effekt läuft nach jenem, die Fläche ist da.
  useEffect(() => {
    marksRef.current = marks;
    if (!kopfRef.current) surface.current?.showBackground(shown + marks);
  }, [shown, marks]);

  // Die Nachbarn über und unter der Seite: Die Fläche zeigt sie sofort mit Papier und Hintergrund (dazu die Markierung für heute
  // und ihr `marks`), ihre Striche, sobald ihre Datei gelesen ist (im Effekt danach). Er läuft nach dem Effekt der Fläche, sie ist
  // also da. Ein neues `marks` (Termine und Geburtstage sind gelesen oder haben sich geändert) bringt nur einen neuen Hintergrund:
  // Die Striche bleiben stehen, und ihre Datei wird deswegen nicht neu gelesen.
  const neighbors = p.neighbors;
  useEffect(() => {
    const next: ShownNeighbors = { above: null, below: null };
    for (const side of SIDES) {
      const spec = neighbors?.[side];
      if (!spec) continue;
      const path = normalizePath(spec.path);
      // Bis die Datei gelesen ist, bleiben die Striche, die die Vorschau von ihr schon zeigte, und mit ihnen, ob sie gelesen waren.
      // Mit demselben `marks` bleibt auch der Hintergrund: Nach einer Übergabe ist das der, den die verlassene Seite zeigte (in der
      // Woche mit ihren Prioritäten).
      const before = shownNeighbors.current[side];
      const same = before?.path === path ? before : null;
      const keep = same && (same.spec === spec || same.spec.marks === spec.marks);
      const background = keep ? same.page.background : spec.layout.background() + todayMarks(spec.layout, today) + (spec.marks ?? '');
      next[side] = { spec, path, page: { strokes: same?.page.strokes ?? [], background }, read: same?.read ?? false };
    }
    shownNeighbors.current = next;
    surface.current?.setNeighbors(pagesOf(next));
  }, [neighbors, today]);

  // Die Dateien der Nachbarn: gelesen, sobald sie Nachbarn sind, und neu, wenn ein anderes Gerät eine davon ändert. Er liest nur, er
  // schreibt nie, und er hängt nur an ihren Pfaden. Eine Antwort gilt, solange der Nachbar diesen Pfad hat, und je Nachbar zählt die
  // neueste Anfrage. Die Seite, von der man durch Weiterscrollen kam, liest er beim ersten Lauf nicht, wenn sie ihre Datei gelesen
  // hatte oder ein Entwurf war (`keptFrom`): Sie zeigt, was die Übergabe brachte, bis eine fremde Änderung kommt oder er wieder
  // läuft. Das tut er nur mit einer neuen Engine (die Pfade stehen mit der Seite fest), und deren Stand gilt dann auch für sie.
  const abovePath = neighbors?.above ? normalizePath(neighbors.above.path) : null;
  const belowPath = neighbors?.below ? normalizePath(neighbors.below.path) : null;
  useEffect(() => {
    const paths: Record<Side, string | null> = { above: abovePath, below: belowPath };
    if (!paths.above && !paths.below) return; // ohne Nachbarn (Besprechung) gibt es nichts zu lesen
    let current = true;
    // Je Nachbar zählt die neueste Anfrage: Antwortet eine frühere erst nach einer späteren, gilt die spätere.
    const latest: Record<Side, number> = { above: 0, below: 0 };
    const load = (side: Side) => {
      const path = paths[side];
      if (!path) return;
      const mine = ++latest[side];
      // Fehlt die Datei, lässt sie sich nicht lesen oder ist sie kaputt, zeigt die Vorschau nur das Papier. Gelesen ist sie, sobald
      // die Engine geantwortet hat, auch mit „gibt es nicht“; ein Fehler lässt sie ungelesen. Ihre Striche stehen in der Reihenfolge,
      // in der die Sitzung sie liest (siehe `previewStrokes`).
      engine
        .peek(path)
        .then((text) => ({ strokes: previewStrokes(text), read: true }))
        .catch(() => ({ strokes: [] as Stroke[], read: false }))
        .then(({ strokes, read }) => {
          const now = shownNeighbors.current[side];
          if (!current || mine !== latest[side] || now?.path !== path) return;
          const shownNow = { ...shownNeighbors.current, [side]: { ...now, page: { ...now.page, strokes }, read } };
          shownNeighbors.current = shownNow;
          surface.current?.setNeighbors(pagesOf(shownNow));
        });
    };
    // Die Kopie der verlassenen Seite hat ihren letzten Strich vielleicht noch nicht, weil ihre Sitzung gerade speichert. Ihre
    // Striche hat die Vorschau schon aus der Übergabe. Das gilt nur für dieses erste Lesen nach dem Wechsel.
    for (const side of SIDES) if (side !== keptFrom.current) load(side);
    keptFrom.current = null;
    const stop = engine.addRemoteChangeListener((changed) => {
      const touched = new Set(changed.map(normalizePath));
      for (const side of SIDES) {
        const path = paths[side];
        if (path && touched.has(path)) load(side);
      }
    });
    return () => {
      current = false;
      stop();
    };
  }, [engine, abovePath, belowPath]);

  // Die Karten liegen über der Fläche und fangen Berührungen und Rad ab, die auf ihnen beginnen. `watchCards` gibt der Seite, was
  // die Karte nicht selbst braucht: Finger, die ziehen oder zoomen, und das Rad. Auch das Tor gegen Handballen gilt auf den Karten,
  // ebenso auf der Karte zu einer Marke des Mitlesens: Sie liegt im selben Rahmen.
  const hasCards = overlay !== undefined || lesen.zeigt;
  useEffect(() => {
    const around = frame.current;
    const surfaceHost = host.current;
    const inStage = stage.current;
    if (!around || !surfaceHost || !inStage) return;
    return watchCards({ stage: inStage, host: surfaceHost, frame: around, surface: () => surface.current, filter: palm });
  }, [hasCards, palm]);

  // Die Messung lässt sich bei offener Seite ein- und ausschalten. Die Zeile steht da, sobald Bilder gezählt sind: gleich, wenn die Seite schon gemessen hat, sonst nach dem nächsten Strich.
  useEffect(() => {
    const view = surface.current;
    if (!view) return;
    view.setMessen(p.messung ?? false);
    if (p.messung) setMeterText(meterLabel(view.meter.summary()));
  }, [p.messung]);

  const full = p.vollbild != null;
  const canWrite = !readOnly && phase !== 'unlesbar' && phase !== 'zuNeu' && phase !== 'gesperrt' && phase !== 'nichtGeladen';
  // Das Regler-Fenster der Füllfeder gehört zu dieser Seite, wie sie gerade zu sehen ist. Es schließt, wenn sie geht (Seitenwechsel),
  // wenn das Vollbild wechselt (es stand unter der Werkzeugleiste oder in der Mitte der Bühne) und wenn sie sich nicht mehr
  // beschreiben lässt. Alles andere, was es schließt, regelt `FuellerPanel` selbst.
  useLayoutEffect(
    () => () => {
      fuellerPanel.value = null;
    },
    [full, canWrite],
  );
  // „Frag Claude“: Die Seite meldet sich beim Fenster an, sobald sie gelesen ist, mit ihrem Namen für den Schalter, dem Tag ihrer
  // Notiz und ihrem Tor gegen Handballen. Ändert sich Name oder Tag (der Kopf einer Besprechung), meldet sie sich neu an. Text und
  // Bild liefert sie erst beim Fragen, so wie sie dann ist.
  const ask = p.ask;
  const askExtra = useRef(p.askExtra);
  askExtra.current = p.askExtra;
  const metaNow = useRef(meta);
  metaNow.current = meta;
  const askLabel = pageLabel(layout.kind, layout.key, meta);
  const noteDay = noteDayOf(layout.kind, layout.key, meta);
  useEffect(() => {
    if (!ask || phase !== 'bereit') return;
    return ask.register({
      label: askLabel,
      day: noteDay,
      describe: async () => {
        const head = `Offene Seite: ${pageHeader(layout.kind, layout.key, metaNow.current)}`;
        let extra = '';
        try {
          extra = (await askExtra.current?.()) ?? '';
        } catch {
          // Scheitert der Zusatz, fehlt nur er: Die Frage geht trotzdem hinaus.
        }
        return extra ? `${head}\n\n${extra}` : head;
      },
      svg: () => {
        const view = surface.current;
        return view ? serializePage(view.getPage(), [], view.shownBackground) : '';
      },
      filter: palm,
    });
  }, [ask, phase, askLabel, noteDay, palm]);
  // Der Knopf in der Werkzeugleiste wirkt wie die Knöpfe von Rad und Lasche: Die Hand, die beim Schreiben aufliegt, löst ihn nicht aus.
  const askPress = useActivation(palm, () => ask?.open());
  // „Prüfen“ steht, wo „Frag Claude“ steht: in der Werkzeugleiste rechts daneben, in Rad und Lasche gleich danach. Ein Tipp schaltet
  // um (siehe `PruefenHooks`). Eine Pause zeigt der Knopf nur, solange „Prüfen“ an ist.
  const pruefen = canWrite && ask ? p.pruefen : undefined;
  const pruefenPause = pruefen?.an ? pruefen.pause : null;
  const pruefenPress = useActivation(palm, () => pruefen?.umschalten());

  // Die Leiste mit den Werkzeugen. Ein Stift, der auf ihrem Rand aufsetzt (nicht auf einem Knopf: Rand oben und unten, Abstände,
  // Trennlinien), meldet dem Tor sein Aufsetzen und Abheben wie auf einem Knopf. War es ein Tipp (er kam auf dem ganzen Weg nie
  // `TAP_SLOP_PX` weit, wie beim Lasso), gilt er für den nächsten Knopf, höchstens 16 Punkte von dort, wo er aufsetzte (`knopfFuer`).
  /** Der Stift, der auf dem Rand der Leiste aufsetzte, wo (Bildschirmpunkte) und wie weit er sich seitdem davon entfernt hat. */
  const randTipp = useRef<{ id: number; x: number; y: number; weit: number } | null>(null);
  const randAuf = (e: PointerEvent) => {
    if (e.pointerType !== 'pen') return;
    // Ein alter Rand-Tipp, dessen Abheben nie ankam, endet mit jedem Aufsetzen des Stifts, auch auf einem Knopf: Sonst zählte dessen
    // Abheben auch für den alten Tipp, und der Knopf löste zweimal aus.
    randTipp.current = null;
    if ((e.target as Element).closest('button')) return;
    palm.penDown(e.timeStamp);
    capturePointer(e.currentTarget as Element, e.pointerId);
    randTipp.current = { id: e.pointerId, x: e.clientX, y: e.clientY, weit: 0 };
  };
  /** Der Stift auf dem Rand ist bei `e`: Wie weit er je vom Aufsetzpunkt weg war, zählt, nicht nur, wo er abhebt. */
  const randWeiter = (e: PointerEvent) => {
    const auf = randTipp.current;
    if (auf?.id === e.pointerId) auf.weit = Math.max(auf.weit, Math.hypot(e.clientX - auf.x, e.clientY - auf.y));
  };
  const randAb = (e: PointerEvent) => {
    const auf = randTipp.current;
    if (auf?.id !== e.pointerId) return;
    randWeiter(e);
    randTipp.current = null;
    palm.penUp(e.timeStamp);
    if (e.type !== 'pointerup' || auf.weit >= TAP_SLOP_PX) return;
    knopfAusloesen(auf.x, auf.y);
  };

  const wheel = p.vollbild === 'kreis';
  const ink = inkTools({
    surface,
    canWrite,
    full,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    nav: p.nav,
    onVollbildAus: p.onVollbildAus,
    quickSwitchPos: p.quickSwitchPos,
    onQuickSwitchMove: p.onQuickSwitchMove,
    filter: palm,
    // Eine eigene Funktion, nicht die Methode selbst: `open` nimmt eine Auswahl, und von hier kommt nie eine an.
    onAsk: canWrite && ask ? () => ask.open() : undefined,
    pruefen,
  });
  const { actions, quick } = ink;

  // Ausschneiden und Kopieren legen die Auswahl als das Kopierte ab (`merkeAblage`): sofort für alle Seiten, gespeichert für den nächsten
  // Start. Ausschneiden nimmt sie dann von der Seite, Kopieren lässt sie stehen und sagt es.
  const ablegen = (ausschneiden: boolean) => {
    const view = surface.current;
    const kopie = view?.auswahlAblage();
    if (!view || !kopie) return;
    void merkeAblage(engine, kopie);
    if (ausschneiden) view.auswahlLoeschen();
    else setLassoHinweis({ text: LASSO_HINWEIS.kopiert });
  };
  // „Als Bild kopieren“: Der Aufruf an die Zwischenablage steht im selben Zug wie der Tipp, das PNG kommt als Promise nach (Safari
  // erlaubt das Schreiben nur innerhalb der Geste). Danach sagt der Hinweis, wie es ausging.
  const alsBild = () => {
    const view = surface.current;
    if (!view) return;
    void bildKopieren(auswahlPng(view.auswahlStriche())).then((ok) => setLassoHinweis({ text: ok ? 'Bild kopiert' : 'Das Bild ließ sich nicht kopieren.' }));
  };
  // „Als Text kopieren“: Das Fenster liest nur das Bild der Auswahl mit Claude. Die Striche sind beim Tipp festgehalten: Eine Änderung
  // der Auswahl währenddessen ändert nicht, was gelesen wird.
  const [textLesen, setTextLesen] = useState<{ striche: Stroke[]; nr: number } | null>(null);
  const alsText = () => {
    const view = surface.current;
    if (view) setTextLesen((alt) => ({ striche: view.auswahlStriche(), nr: (alt?.nr ?? 0) + 1 }));
  };
  // „Claude fragen“: „Frag Claude“ öffnet im selben Zug wie der Tipp (nur dann öffnet das iPad die Tastatur), das Bild der Auswahl kommt
  // als Promise nach. Die erste Frage wartet darauf.
  const fragen = () => {
    const view = surface.current;
    if (view) ask?.open({ bild: auswahlPngBase64(view.auswahlStriche()) });
  };
  // „Einfügen“ setzt das Kopierte an die Stelle, an der der Stift getippt hat.
  const einfuegen = () => {
    const kopie = ablage.value;
    const at = einfuegenOrt.value;
    if (kopie && at) surface.current?.einfuegen(kopie, at);
  };
  // Am Firmen-PC beendet Escape die Auswahl des Rahmens, wo auch immer der Fokus steht, auch in einem Feld zum Tippen (etwa „Ergänzen“)
  // und auch, wenn dasselbe Escape die große Karte schließt: Die Seite hört an `window` und verbraucht Escape nicht, die große Karte hört
  // dort erst nach ihr. Stehen bleibt die Auswahl nur, wenn Escape schon verbraucht ist, bevor es am Fenster ankommt (ein Feld, das
  // seine Änderung verwirft), und bei einem Escape in einer Rückfrage (<dialog>).
  useEffect(() => {
    if (!rahmen) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest('dialog')) return;
      surface.current?.auswahlEnde();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [rahmen]);

  // Eine Änderung am Kopf ändert die Kopfdaten der Fläche an Ort und Stelle (dieselbe Seite, dieselben Striche) und geht
  // dann wie ein Strich durch die Sitzung: mit allen Strichen, die die Fläche jetzt hat, und den neuen Kopfdaten.
  const tools: KopfTools | undefined = kopf && {
    meta: kopfMeta,
    phase,
    edit: (patch) => {
      const view = surface.current;
      const open = sessionRef.current;
      if (!view || !open || phase !== 'bereit') return;
      const now = view.getPage();
      const meta = kopf.complete({ ...now, meta: { ...now.meta, ...patch } }).meta;
      setKopfMeta(meta);
      view.setHead(meta, kopf.layoutFor(meta).background);
      open.changed(view.getPage());
    },
    current: () => surface.current?.getPage() ?? kopf.complete({ kind: layout.kind, key: layout.key, meta: {}, strokes: [] }),
    retire: () => sessionRef.current?.retire() ?? Promise.resolve(),
    filter: palm,
  };

  return (
    <div class="seite">
      {/* Nur ansehen heißt: keine Werkzeuge, also auch keine Leiste. Sonst bleibt sie stehen, damit die Seite nicht springt. */}
      {!readOnly && !full && (
        <div class="leiste" ref={leiste} onPointerDown={randAuf} onPointerMove={randWeiter} onPointerUp={randAb} onPointerCancel={randAb}>
          {canWrite && (
            <Toolbar
              tool={tool}
              pen={chosenPen}
              color={color}
              width={width}
              markerColor={markerColor}
              markerWidth={markerWidth}
              canUndo={history.canUndo}
              canRedo={history.canRedo}
              eraserSize={eraserSize}
              eraserMode={eraserMode}
              onTool={ink.choose.tool}
              onPen={ink.choose.pen}
              fuellerOpen={fuellerPanel.value !== null}
              onEraserSize={ink.choose.eraserSize}
              onEraserMode={ink.choose.eraserMode}
              onColor={ink.choose.color}
              onWidth={ink.choose.width}
              onMarkerColor={ink.choose.markerColor}
              onMarkerWidth={ink.choose.markerWidth}
              onUndo={() => surface.current?.undo()}
              onRedo={() => surface.current?.redo()}
              onFit={() => surface.current?.zoomToFit()}
              filter={palm}
            />
          )}
          {/* Rechts außen in der Zeile der Werkzeuge: Oben in der Leiste ist im Hochformat kein Platz. */}
          {canWrite && ask && (
            <button type="button" class="tb frag-claude" aria-label="Frag Claude" title="Frag Claude" {...askPress({ key: 'frag-claude' })}>
              <Icon name="funken" />
            </button>
          )}
          {pruefen && (
            <button
              type="button"
              class={pruefenPause ? 'tb pruefen pausiert' : 'tb pruefen'}
              aria-label="Prüfen"
              title={pruefenTitel(pruefenPause)}
              aria-pressed={pruefen.an}
              {...pruefenPress({ key: 'pruefen' })}
            >
              <Icon name="pruefen" />
            </button>
          )}
        </div>
      )}
      {kopf && tools && !full && <div class="kopf">{kopf.form(tools)}</div>}
      <div class="buehne" ref={stage}>
        <div class="flaeche" data-testid="surface" ref={host} />
        {/* Die Karten gehören nicht zur Schreibfläche: Sie liegen daneben und sind echte Bedienelemente (Kästchen, Knöpfe, Felder).
            Unter ihnen liegen die Marken des Mitlesens, über ihnen die Karte zu einer Marke. */}
        {hasCards && (
          <div class="karten-rahmen" ref={frame}>
            {lesen.ebene}
            {overlay && (
              <div class="karten" ref={cards}>
                {typeof overlay === 'function' ? overlay(meta, phase !== 'laden', ansicht) : overlay}
              </div>
            )}
            {lesen.karte}
          </div>
        )}
        {lesen.liste}
        {/* Die Menüs des Lassos liegen nach den Karten und damit über ihnen: Über dem Rahmen oder der Tippstelle steht oft eine Karte.
            Am Firmen-PC wählt der Rahmen der Maus aus, und das Menü bietet nur das Kopieren: Dort wird nicht geschrieben. */}
        {(canWrite || rahmen) && (
          <MenueDerAuswahl
            auswahl={auswahl}
            ansicht={ansicht}
            buehne={stage}
            filter={palm}
            onAusschneiden={() => ablegen(true)}
            onKopieren={() => ablegen(false)}
            onLoeschen={() => surface.current?.auswahlLoeschen()}
            onFarbe={(c) => surface.current?.auswahlFarbe(c)}
            onBild={alsBild}
            onText={p.ki ? alsText : undefined}
            onFragen={ask ? fragen : undefined}
            nurKopieren={!canWrite}
          />
        )}
        {canWrite && <MenueZumEinfuegen ort={einfuegenOrt} ansicht={ansicht} buehne={stage} filter={palm} onEinfuegen={einfuegen} />}
        {/* Die Tageszahlen sind auf der Seite gezeichnet. Als Links sind sie auch mit der Tastatur und für Sprachausgabe da. */}
        {days.length > 0 && (
          <nav class="tage" aria-label="Tage dieser Seite">
            {days.map((d) => {
              const info = p.dayInfo?.(d.day);
              return (
                <a key={d.day} href={routeHash({ view: 'tag', key: d.day })} aria-current={d.day === today ? 'date' : undefined}>
                  {info ? `${d.label}, ${info}` : d.label}
                </a>
              );
            })}
          </nav>
        )}
        {/* Die Hinweise liegen über der Fläche, damit sie die Seite nicht verschieben, wenn sie kommen oder gehen. */}
        {phase === 'laden' && loadingHint && <p class="hinweis">Seite wird geladen</p>}
        {phase === 'unlesbar' && (
          <p class="hinweis" role="alert">
            {UNREADABLE}
          </p>
        )}
        {phase === 'zuNeu' && (
          <p class="hinweis" role="alert">
            {TOO_NEW}{' '}
            <button type="button" class="pill" onClick={reloadApp}>
              Neu laden
            </button>
          </p>
        )}
        {phase === 'gesperrt' && (
          <p class="hinweis" role="alert">
            {BLOCKED}
          </p>
        )}
        {phase === 'nichtGeladen' && (
          <p class="hinweis" role="status">
            {NOT_LOADED}
          </p>
        )}
        {lassoHinweis && (
          <p class="hinweis" role="status">
            {lassoHinweis.text}
          </p>
        )}
        {p.messung && meterText && (
          <p class="messung" aria-live="off">
            {meterText}
          </p>
        )}
        {saveFailed && (
          <p class="hinweis fehler" role="alert">
            Die letzte Änderung konnte nicht auf diesem Gerät gespeichert werden.
          </p>
        )}
        {/* Wo es keine Werkzeugleiste gibt (Firmen-PC, Seite nicht lesbar oder nicht geladen), bleibt dieser Knopf: der Weg zurück zur ganzen Seite. */}
        {!canWrite && !full && (
          <button type="button" class="tb ganze-seite" aria-label="Ganze Seite" title="Ganze Seite" onClick={() => surface.current?.zoomToFit()}>
            <Icon name="fit" />
          </button>
        )}
        {/* Im Vollbild steht das Rad (Kreis) oder die Lasche (Tab) da, auch ohne Schreiben: Sie bieten dann Blättern, Ganze Seite und den Weg aus dem Vollbild. */}
        {wheel && actions ? (
          <ToolWheel {...quick} canWrite={canWrite} actions={actions} onAction={ink.runAction} />
        ) : (
          <>
            {actions && <ToolTab actions={actions} filter={palm} onAction={ink.runAction} />}
            {canWrite && <QuickSwitch {...quick} />}
          </>
        )}
        {/* Das Regler-Fenster der Füllfeder liegt über allem auf der Bühne. Ohne Schreiben gibt es keine Stiftwahl, also auch kein Fenster. */}
        {canWrite && <FuellerPanel filter={palm} />}
        {/* Der Monatskalender der Woche als Links, zuletzt: Mit der Tastatur kommen seine 42 Tage erst nach allen Knöpfen der Bühne. */}
        {calendar.length > 0 && (
          <nav class="tage" aria-label="Monatskalender">
            {calendar.map((d) => (
              <a key={d.day} href={routeHash({ view: 'tag', key: d.day })} aria-current={d.day === today ? 'date' : undefined}>
                {d.label}
              </a>
            ))}
          </nav>
        )}
      </div>
      {textLesen && p.ki && (
        <TextFenster
          key={textLesen.nr}
          filter={palm}
          lesen={async (signal) => {
            const bild = await auswahlPngBase64(textLesen.striche);
            if (bild === null) return { ok: false, grund: 'bild' };
            if (signal.aborted) return { ok: false, grund: 'unavailable' };
            return leseAuswahl({ key: p.ki!.key, model: p.ki!.model, woerterbuch: p.pruefen?.mitleser?.woerterbuch.value ?? [], bild, signal });
          }}
          onSchliessen={() => setTextLesen(null)}
          onKopiert={() => {
            setTextLesen(null);
            setLassoHinweis({ text: 'Text kopiert' });
          }}
        />
      )}
    </div>
  );
}
