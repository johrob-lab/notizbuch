import { boundsOf, emptyBox, growBox, lineWidth, type Box, type Kasten } from './bounds';
import { chainSpan, enteredSide, neighborOffset, settledSide, sideAt, SIDES, type Present, type Side } from './chain';
import { verdeckt } from './deckt';
import { cutStroke, ERASER_PX, ERASER_STEP_PX, hitIndexes, pointsAlong, takeOut, takeOutIds } from './erase';
import { bisZurKarte, einrasten, GERADE, linie, ungefaehrGerade } from './gerade';
import { clampView, GestureFilter, gestureView, isFingerTap, isTwoFingerTap, SIDE_MARGIN_PX, TAP_SLOP_PX, zoomAround, type FingerEvent, type Pt2, type TouchMark, type View, type ZoomLimits } from './gestures';
import { GRAIN, GRAIN_MIN_PX, grainMask } from './grain';
import { History, restore, type Removed } from './history';
import {
  ablageVon,
  auswahlBox,
  auswahlIn,
  bestaetigungenUmfaerben,
  bestaetigungenUmziehen,
  einfuegeUmbau,
  freiVonKarten,
  GRIFF_TREFFER_PX,
  herkunftVon,
  keinUmbau,
  KEIN_UMBAU,
  klemmeFaktor,
  klemmeVersatz,
  kopienAus,
  LASSO_HINWEIS,
  RAHMEN_PX,
  umbauBox,
  umbauen,
  type AblageInhalt,
  type Felder,
  type Umbau,
  type Umzug,
} from './lasso';
import { fixedSegments, tailStart } from './live';
import { InkMeter } from './meter';
import { outlineOf, traceCurve } from './outline';
import {
  BLEISTIFT_OPACITY,
  DEFAULT_FUELLER,
  DEFAULT_PEN_ANGLE,
  MIN_DIST_PX,
  TEXTMARKER_OPACITY,
  isShape,
  istSchrift,
  laesstSichUmfaerben,
  markerZuerst,
  nibShape,
  penAngle,
  type FuellerSettings,
  type PenKind,
} from './pens';
import { extrapolate } from './predict';
import { isScribble, scribbleTargets } from './scribble';
import { istTipp, newStrokeId, StrokeBuilder } from './stroke';
import { storedForm } from './svg';
import type { EraserMode, EraserSize } from '../lib/settings';
import {
  INK,
  hexOf,
  MARKER_WIDTH_MM,
  MM,
  PAGE_H,
  PAGE_W,
  PAPER,
  WIDTH_MM,
  type Bestaetigung,
  type FieldBox,
  type InkColor,
  type MarkerColor,
  type MarkerWidth,
  type Page,
  type Pt,
  type Stroke,
  type StrokeColor,
  type WidthName,
} from './types';

// Die Schreibfläche: drei Canvas-Ebenen übereinander (Grund mit Papier und fertigen Strichen, Live mit dem Strich, der
// gerade entsteht, Vorhersage mit dem Stück voraus). Die Zeigerlogik stammt aus dem Stift-Test
// (`docs/reference/stift-test.html`, mit dem Apple Pencil geprüft). Neu gegenüber dem Stift-Test: Geschrieben und
// radiert wird nur mit dem Stift. Finger und Maus bewegen die Seite, ein Zwei-Finger-Tipp macht rückgängig. Am Firmen-PC
// zieht die Maus stattdessen einen Rahmen, der auswählt (`rahmen`). Ein Textmarker liegt unter der Schrift: Gezeichnet werden erst
// alle Markierungen, dann die Schrift (`markerZuerst`), und solange er entsteht, mischt sich die Live-Ebene mit der Seite.

export type SurfaceOptions = {
  /** Nichts schreiben, radieren oder rückgängig machen, nur ansehen. Verschieben und Zoomen gehen weiter. */
  readOnly: boolean;
  /** Stärke der Glättung (σ, siehe `SMOOTHING`). Die Füllfeder glättet stattdessen mit ihrer Strich-Stabilisierung. */
  sigma: number;
  prediction: boolean;
  /**
   * Das Tor, das entscheidet, welche Berührungen Finger sind (Handballen, Stift liegt auf). Wer außerhalb der Fläche
   * Berührungen annimmt, wo beim Schreiben die Hand ruht (der Schnellwechsel), teilt es mit der Fläche. Ohne Angabe hat
   * die Fläche ein eigenes.
   */
  filter?: GestureFilter;
  /**
   * Die Seite hat sich geändert (Strich fertig, radiert, rückgängig, wiederholt, bestätigte Wörter). Wird sofort, nicht verzögert,
   * gerufen.
   */
  onChange: (p: Page) => void;
  /**
   * Ein Strich des Stifts ist fertig und Teil der Seite geworden, nach `onChange`. Nicht für ein Gekritzel, das radiert hat, und nie
   * für Striche aus `setPage`, Rückgängig oder Wiederholen. Das läuft noch im Ereignis des Stifts: Wer zuhört, merkt sich nur den Strich.
   */
  onStrokeDone?: (s: Stroke) => void;
  /**
   * Ein Finger oder die Maus hat die Seite angetippt, an dieser Stelle der Seite (Seiteneinheiten). Der Stift tippt nie,
   * er schreibt, und ein Handballen zählt nicht. Das gilt auch, wenn die Seite nur zum Ansehen offen ist. Steht dort eine Auswahl
   * des Rahmens (`rahmen`), gilt ein Klick nur ihr.
   */
  onTap?: (at: { x: number; y: number }) => void;
  /**
   * Die Ansicht hat sich geändert (verschoben, gezoomt, andere Größe): Ein Ort der Seite liegt auf dem Bildschirm bei
   * `x + Seitenort * s` (Punkte, von der oberen linken Ecke der Fläche aus). Wer etwas über die Seite legt, das mit ihr
   * wandern soll (die Karten der Tagesseite), folgt ihr so. Wird beim ersten Zeichnen gerufen und danach nur bei Änderung.
   */
  onView?: (view: View) => void;
  /**
   * Rechtecke der Seite (x, y, Breite, Höhe in Seiteneinheiten), in denen der Stift nicht schreibt, zum Beispiel unter einer
   * Karte. Ein Strich, der hineinläuft, endet am Rand, und einer, der darin beginnt, beginnt erst beim Verlassen.
   * Der Radierer achtet nicht auf diese Rechtecke.
   * Liegt dort eine Karte, die Zeiger annimmt (`DECKT`), gilt zuerst sie: Ein Strich oder Radieren, das von freier Seite unter sie
   * läuft, endet an ihrem Rand, bis zum Abheben (siehe `Drawing`).
   */
  noInk?: readonly (readonly [x: number, y: number, w: number, h: number])[];
  /**
   * Weiterscrollen: Die Nachbarseite `side` (siehe `setNeighbors`) soll die offene Seite werden. Das kommt, wenn ein Zug mit
   * Fingern oder der Maus zu Ende ist oder das Mausrad `WHEEL_SETTLE_MS` lang stillsteht und die Mitte des Bildschirms dabei in
   * sie hineingekommen ist (`enteredSide`). Es kommt auch, wenn der Stift auf ihr oder im Spalt davor aufsetzt oder ein Finger oder
   * die Maus dort tippt (`sideAt`): Dann schreibt der Stift nichts, und der Tipp gilt nicht der Seite (`onTap`). `view` ist die
   * Ansicht in diesem Moment, gerechnet in Einheiten dieser Seite. Ohne Nachbarn kommt es nie.
   */
  onNeighbor?: (side: Side, view: View) => void;
  /**
   * Die Ansicht beim ersten Messen der Fläche statt der ganzen Seitenbreite oben, zum Beispiel dort, wo die Seite eben noch als
   * Nachbarin stand. Sie wird wie jede Ansicht in ihre Grenzen geklemmt.
   */
  initialView?: View;
  /** Pfad der Seitendatei im Vault. Mit ihm merkt sich das Kopierte des Lassos, von welcher Seite es stammt. */
  pfad?: string;
  /**
   * Die Auswahl des Lassos ist neu oder hat sich geändert (neue Ids, gezogen): ihr Rahmen um die Striche in Seiteneinheiten
   * (`auswahlBox`), und ob gerade ein Zug läuft. `null`, wenn sie endet.
   */
  onAuswahl?: (a: { box: Box; zug: boolean } | null) => void;
  /**
   * Striche der Auswahl sind neue Striche mit neuen Ids geworden (`u.ids`, alt zu neu, für jeden Strich der Auswahl: Einer, der gleich
   * blieb, weil er die Farbe schon hatte, zeigt auf sich selbst) und liegen jetzt nach `u.umbau` (umgefärbt: ohne Umbau). Beim Einfügen
   * ist `u.ids` leer. `u.herkunft` nennt den Quellstrich jedes neuen Strichs mit neuer Zeit (siehe `Umzug`). Kommt vor `onChange`.
   */
  onUmzug?: (u: Umzug) => void;
  /** Ein kurzer Hinweis über der Fläche, zum Beispiel, warum die Auswahl an den Anfang eines Zugs zurücksprang (`LASSO_HINWEIS`). */
  onHinweis?: (text: string) => void;
  /**
   * Der Stift hat mit dem Lasso getippt, und beim Aufsetzen waren weder eine Auswahl noch das Menü „Einfügen“ da: An dieser Stelle der
   * Seite (Seiteneinheiten) steht das Menü „Einfügen“, wenn etwas kopiert ist. `null` schließt es: bei jedem Aufsetzen des Stifts, einem
   * anderen Werkzeug, einer neuen Seite (`setPage`), beim Sperren (`setReadOnly`), nach dem Einfügen und wenn die Fläche geht.
   */
  onEinfuegenOrt?: (at: Pt2 | null) => void;
  /** Der Schutzstreifen unter der Werkzeugleiste in Bildschirmpunkten, sonst null (Vollbild, keine Leiste). */
  schutzstreifen?: () => Kasten | null;
  /** Ein Stifttipp im Schutzstreifen (Aufsetzpunkt in Bildschirmpunkten). true: ein Knopf der Leiste hat ihn genommen. */
  onStreifenTipp?: (x: number, y: number) => boolean;
  /**
   * Der Rahmen am Firmen-PC: Die linke Maustaste zieht einen gestrichelten Rahmen, statt die Seite zu verschieben. Ausgewählt ist, was
   * mindestens zur Hälfte darin liegt (`auswahlIn` mit seinen vier Ecken), gemeldet mit `onAuswahl` wie beim Lasso, aber ohne Griff:
   * Nichts verschiebt die Auswahl oder ändert ihre Größe, jedes Ziehen beginnt einen neuen Rahmen, auch in ihr. Liegt nichts darin, gibt
   * es keine Auswahl. Ein Klick in der Auswahl lässt sie stehen, einer daneben beendet sie und gilt sonst nichts. Ohne Auswahl ist ein
   * Klick ein Tipp wie bisher (`onTap`, `onNeighbor`). Auf einem Nachbarn und im Spalt davor zieht die Maus keinen Rahmen. Mausrad und
   * Finger bleiben, wie sie sind. Der Mauszeiger über der Fläche ist ein Fadenkreuz statt der Hand. Wirkt nur, solange die Seite nur zum
   * Ansehen ist (`readOnly`).
   */
  rahmen?: boolean;
};

/** Eine Nachbarseite für die Vorschau: ihre Striche und ihr Hintergrund als fertiges SVG (wie bei `setPage`). */
export type NeighborPage = { strokes: Stroke[]; background: string };

/** Eine Nachbarseite, wie die Fläche sie zeigt. `image` ist ihr Hintergrund `svg` als Bild, sobald eines geladen ist. */
type Neighbor = { strokes: Stroke[]; svg: string; image: HTMLImageElement | null };

/**
 * Ein Strich, der entsteht, mit Stift und Farbe des Strichs. `drawn` sagt, was schon fest auf der Live-Ebene steht: bei Linien das erste Segment, das
 * noch fehlt (siehe `live.ts`), bei Formen die Zahl der Punkte, deren Viereck vom vorigen Punkt und deren Kreis dort stehen.
 * `tailArea` ist der Bereich des Endstücks auf der Vorhersage-Ebene. `free` sagt, ob der letzte Punkt auf freier Seite lag und
 * nicht unter einer Karte (`verdeckt`): Läuft der Stift von dort unter eine Karte, endet der Strich an ihrem Rand. Ein Aufsetzen
 * unter einer Karte nimmt sonst die Karte selbst an. Kommt es doch hier an, lief der Strich nicht von der Seite hinein: Er endet
 * erst, wenn er nach dem Verlassen der Karte wieder unter eine läuft.
 * `halt` ist der Anker des Haltens (Bildschirmpunkte wie `local`): Erst wenn die Spitze weiter als `GERADE.haltPx` von ihm wegkommt,
 * beginnt das Warten neu (`addSample`). `gerade` steht, sobald der Strich eingerastet ist (`einrastenNachHalten`): Anfang und Ende der
 * Linie (Seiteneinheiten) und der Strich, wie er beim Einrasten war (`builder.stroke()`). Von da an folgt nur noch das Ende der Spitze.
 */
type Drawing = {
  id: number;
  builder: StrokeBuilder;
  pen: PenKind;
  color: StrokeColor;
  box: Box;
  drawn: number;
  tailArea: Box | null;
  hist: { x: number; y: number; t: number }[];
  free: boolean;
  halt: Pt2 | null;
  gerade: { a: Pt2; e: Pt2; s: Stroke } | null;
};
/**
 * Ein Radiervorgang. Ganze Striche: `removed` sind die herausgenommenen. Nur das Stück: `before` ist die Liste vom Beginn
 * (für Rückgängig), `cuts` ordnet jedem zerschnittenen Original seine Reststücke zu, `origin` jedem Stück sein Original. `free`
 * wie beim Strich (`Drawing`).
 */
type Erasing = {
  id: number;
  mode: EraserMode;
  removed: Removed[];
  before: Stroke[];
  cuts: Map<string, Stroke[]>;
  origin: Map<string, string>;
  last: Pt2;
  free: boolean;
};
/** Eine Geste der Finger oder der Maus. `middleFrom`: welcher Nachbar bei ihrem Beginn die Mitte bedeckte (`settledSide`). */
type Gesture = { revert: View; ref: View; from: Pt2[]; moved: boolean; snapView: View | null; middleFrom: Side | null };
/**
 * Die Schlinge, die der Stift mit dem Lasso zieht: ihre Punkte in Seiteneinheiten, wo er aufsetzte und wie weit er sich seitdem
 * höchstens davon entfernt hat (beides Bildschirmpunkte, so erkennt die Fläche einen Tipp). `einfuegen` sagt, ob sie als Tipp das Menü
 * „Einfügen“ öffnet: Beim Aufsetzen war weder eine Auswahl noch das Menü da, sonst beendet ein Tipp nur die eine oder schließt das andere.
 */
type Schlinge = { id: number; punkte: Pt2[]; start: Pt2; weit: number; einfuegen: boolean };
/**
 * Ein Zug an der Auswahl mit dem Stift oder einem Finger: `schieben` aus dem Rahmen, `groesse` am Griff. `start` ist der Aufsetzpunkt
 * und `umbau` der Umbau der Auswahl seitdem (Seiteneinheiten), `jetzt` der Ort des Zeigers (Bildschirmpunkte). `mark` ist der Stand des
 * Tors beim Aufsetzen eines Fingers, beim Stift `null`. `bewegt` wird er erst `TAP_SLOP_PX` vom Aufsetzpunkt, davor ist er ein Tipp
 * ohne Wirkung. `bild` ist das Rechteck der Seite, das das Bild der Auswahl zeigt (`zugBild`), `null`, wenn nichts von ihr zu sehen war.
 */
type Zug = { art: 'schieben' | 'groesse'; id: number; mark: TouchMark | null; start: Pt2; jetzt: Pt2; umbau: Umbau; bewegt: boolean; bild: Box | null };
/**
 * Der Rahmen, den die Maus am Firmen-PC zieht (`rahmen`). Wo sie aufsetzte: `start` in Seiteneinheiten (diese Ecke bleibt an ihrer Stelle
 * der Seite, auch wenn das Rad die Seite verschiebt) und `auf` in Bildschirmpunkten. `jetzt` ist, wo sie gerade ist, `weit`, wie weit sie
 * sich höchstens vom Aufsetzpunkt entfernt hat (beides Bildschirmpunkte): Unter `TAP_SLOP_PX` ist es ein Klick, und der Rahmen ist nicht
 * zu sehen. `nachbar`: Sie setzte auf einem Nachbarn oder im Spalt davor auf, dort zieht sie keinen Rahmen.
 */
type Mausrahmen = { id: number; start: Pt2; auf: Pt2; jetzt: Pt2; weit: number; nachbar: boolean };
/** Ein Stift im Schutzstreifen unter der Werkzeugleiste: sein Aufsetzen und seine Bewegungen seitdem, wie sie ankamen (siehe `streifen`). */
type Streifen = { auf: PointerEvent; wege: PointerEvent[] };
/** So viele Bewegungen merkt sich der Schutzstreifen höchstens. Darüber fallen die ältesten weg, das Aufsetzen bleibt. */
const STREIFEN_WEGE_MAX = 256;

/** Ab so vielen Punkten auf der Seite zoomt eine Geste nur das Bild und zeichnet erst am Ende neu. */
const HEAVY_POINTS = 8000;
/** Zoom als Vielfaches der normalen Größe (`fit`, die Seite füllt die Breite): kleiner als normal wird die Seite nie. */
const MIN_ZOOM = 1;
const MAX_ZOOM = 10;
/**
 * So lange (ms) muss das Mausrad stillstehen, bis die Ansicht zur Ruhe kommt wie nach dem Loslassen eines Zugs: Bedeckt dann ein
 * Nachbar die Mitte, wird er die offene Seite (`onNeighbor`). Jedes Rad-Ereignis, auch Zoomen mit Strg, beginnt die Zeit neu.
 */
export const WHEEL_SETTLE_MS = 250;
/** Die Spitze beim Schweben ist auf dem Bildschirm mindestens so lang (Punkte), sonst wäre sie in normaler Größe kaum zu sehen. */
const TIP_MIN_PX = 8;
/** So lange (ms) bleibt die Spitze nach der letzten Schwebe-Meldung stehen. */
const TIP_HOLD_MS = 300;

// Das Lasso auf dem Bildschirm, alle Maße in Bildschirmpunkten, gleich wie weit hineingezoomt ist.
/** Bis so weit neben dem Rahmen trifft der Stift ihn noch. */
const RAHMEN_TREFFER_PX = 8;
/** Der Radius des Griffs für die Größe an der unteren rechten Ecke des Rahmens. Wie weit er getroffen wird, sagt `GRIFF_TREFFER_PX`. */
const GRIFF_RADIUS_PX = 7;
/** Schlinge, Rahmen und Griff in der Farbe `--gruen` der App, Schlinge und Rahmen gestrichelt: Linie, Strich und Lücke. */
const LASSO_FARBE = '#44634c';
const LASSO_LINIE_PX = 1.5;
const LASSO_STRICHE_PX = [6, 4];
/** Ein neuer Punkt der Schlinge liegt mindestens so weit vom vorigen: Mehr Punkte machen die Auswahl nur langsamer. */
const SCHLINGE_SCHRITT_PX = 2;

/**
 * Richtung, in die der Stift beim letzten Strichpunkt mit Neigung zeigte (Bogenmaß). So steht die Spitze beim Schweben, denn
 * dabei meldet Safari keine Neigung. Sie gehört keiner einzelnen Fläche: Jede Seite baut ihre eigene, und nach dem Blättern
 * steht die Spitze wie beim letzten Strich, nicht wieder wie bei einem Rechtshänder.
 */
let lastPenDir = DEFAULT_PEN_ANGLE;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Alle Zeigerereignisse zwischen zwei Bildern, soweit der Browser sie liefert, sonst nur das eine. */
function samples(e: PointerEvent): PointerEvent[] {
  try {
    const list = e.getCoalescedEvents();
    if (list.length) return list;
  } catch {
    // ältere Browser kennen die Funktion nicht
  }
  return [e];
}

function context(canvas: HTMLCanvasElement, settings?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', settings);
  if (!ctx) throw new Error('Dieser Browser kann keine Schreibfläche zeichnen.');
  return ctx;
}

/** Ein Hintergrund (fertiges SVG für eine ganze Seite) als Quelle für ein Bild. */
function backgroundSrc(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_W}" height="${PAGE_H}" viewBox="0 0 ${PAGE_W} ${PAGE_H}">${svg}</svg>`,
  )}`;
}

/**
 * Hintergründe, die schon als Bild geladen sind, nach ihrem SVG-Text, der zuletzt gebrauchte zuletzt. Eine neue Fläche zeigt so
 * sofort, was die vorige eben noch zeigte: Beim Weiterscrollen wird die Vorschau des Nachbarn zum Hintergrund der neuen Seite
 * und die bisherige Seite zu ihrem Nachbarn. Müsste das Bild erst laden, stünde die Seite einen Augenblick ohne Linien und
 * Schrift da. Wenige genügen: die Seite und ihre zwei Nachbarn, dazu die der Fläche davor.
 */
const loadedBackgrounds = new Map<string, HTMLImageElement>();
const KEEP_BACKGROUNDS = 6;

/** Das schon geladene Bild zu einem Hintergrund, sonst `null`. */
function loadedBackground(svg: string): HTMLImageElement | null {
  const img = loadedBackgrounds.get(svg);
  if (img) keepBackground(svg, img);
  return img ?? null;
}

/** Merkt sich ein geladenes Bild als zuletzt gebraucht. Das am längsten nicht gebrauchte geht, wenn es zu viele sind. */
function keepBackground(svg: string, img: HTMLImageElement): void {
  loadedBackgrounds.delete(svg);
  loadedBackgrounds.set(svg, img);
  for (const oldest of loadedBackgrounds.keys()) {
    if (loadedBackgrounds.size <= KEEP_BACKGROUNDS) break;
    loadedBackgrounds.delete(oldest);
  }
}

/** Was von einem neuen Strich auf der Live-Ebene steht, bevor etwas gezeichnet ist (siehe `Drawing.drawn`). */
const nothingDrawn = (pen: PenKind): number => (isShape(pen) ? 0 : 1);

let grainCanvas: HTMLCanvasElement | null = null;

/** Die Kachel der Körnung in Graphitgrau, je Feld ein Bildpunkt, ganz deckend oder ganz durchsichtig. Einmal gebaut, für alle Flächen. */
function grainTile(): HTMLCanvasElement {
  if (!grainCanvas) {
    const { tile, cover, seed } = GRAIN;
    const mask = grainMask(tile, cover, seed);
    const c = document.createElement('canvas');
    c.width = tile;
    c.height = tile;
    const ctx = context(c);
    ctx.fillStyle = INK.grau;
    for (let i = 0; i < mask.length; i++) if (mask[i]) ctx.fillRect(i % tile, Math.floor(i / tile), 1, 1);
    grainCanvas = c;
  }
  return grainCanvas;
}

// Formen (Füllfeder und Bleistift), während sie entstehen: je Punkt ein Kreis mit seiner halben Breite (nie dünner als ein
// Bildpunkt) und vom vorigen Punkt her ein Viereck. Alle Teile laufen im selben Sinn herum wie `arc(…, false)`: In einem Pfad
// mit einem `fill` (Regel nonzero) füllt sich ihre Vereinigung ohne Löcher, und keine Stelle wird darin doppelt gemalt.

/** Hängt das Viereck von `a` nach `b` an den Pfad, die Ecken je Punkt um seinen Radius senkrecht zum Stück. */
function addQuad(ctx: CanvasRenderingContext2D, a: Pt2, ra: number, b: Pt2, rb: number): void {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(len > 0)) return; // zwei gleiche Punkte: Ihre Kreise decken das Stück
  const nx = (a.y - b.y) / len;
  const ny = (b.x - a.x) / len;
  ctx.moveTo(a.x + nx * ra, a.y + ny * ra);
  ctx.lineTo(a.x - nx * ra, a.y - ny * ra);
  ctx.lineTo(b.x - nx * rb, b.y - ny * rb);
  ctx.lineTo(b.x + nx * rb, b.y + ny * rb);
  ctx.closePath();
}

/** Hängt den Kreis um `c` als eigenes Teilstück an den Pfad. */
function addCircle(ctx: CanvasRenderingContext2D, c: Pt2, r: number): void {
  ctx.moveTo(c.x + r, c.y);
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2, false);
  ctx.closePath();
}

/**
 * Hängt die Punkte `from` bis `to - 1` einer Form an den Pfad: je Punkt das Viereck vom vorigen Punkt her (Punkt 0 hat
 * keins) und den Kreis um ihn, jeder Punkt mindestens `minW` breit (ein Bildpunkt). Gibt zurück, wie viele Punkte dafür
 * gebraucht wurden.
 */
function addShape(ctx: CanvasRenderingContext2D, p: readonly Pt[], from: number, to: number, minW: number): number {
  const r = (i: number) => Math.max(p[i].w, minW) / 2;
  for (let i = from; i < to; i++) {
    if (i > 0) addQuad(ctx, p[i - 1], r(i - 1), p[i], r(i));
    addCircle(ctx, p[i], r(i));
  }
  return to > from ? to - Math.max(0, from - 1) : 0;
}

export class InkSurface {
  private readonly el: HTMLElement;
  private readonly opts: SurfaceOptions;
  private readonly base: HTMLCanvasElement;
  private readonly live: HTMLCanvasElement;
  private readonly pred: HTMLCanvasElement;
  /** Bild der Grundebene für Gesten auf vollen Seiten. Hat nur während einer solchen Geste eine Größe. */
  private readonly snap = document.createElement('canvas');
  private readonly bctx: CanvasRenderingContext2D;
  private readonly lctx: CanvasRenderingContext2D;
  private readonly pctx: CanvasRenderingContext2D;
  /** Das Kornmuster des Bleistifts je Ebene, beim ersten Gebrauch gebaut. `null`: Der Browser hat keins geliefert. */
  private readonly grains = new Map<CanvasRenderingContext2D, CanvasPattern | null>();
  private readonly observer: ResizeObserver;
  private readonly cleanups: (() => void)[] = [];

  // Seite
  private head: Pick<Page, 'kind' | 'key' | 'meta'> = { kind: 'tag', key: '', meta: {} };
  private strokes: Stroke[] = [];
  /**
   * Die bestätigten Wörter, wie die Seite sie mitbringt oder `setBestaetigt` sie setzt. Eines, dessen Striche nicht mehr alle da sind,
   * bleibt hier stehen (Rückgängig kann sie zurückbringen): In die Datei kommt es nicht (`serializePage`).
   */
  private bestaetigt: Bestaetigung[] = [];
  private background: HTMLImageElement | null = null;
  private backgroundSvg = '';
  /** Die Nachbarseiten über und unter der Seite, nur zum Ansehen (siehe `setNeighbors`). */
  private neighbors: Record<Side, Neighbor | null> = { above: null, below: null };
  /** Die Felder der Seite aus `setPage`: Nach ihnen behält ein Strich, den das Lasso umbaut, seine Zeit (`umbauen`). */
  private felder: Felder = [];

  // Werkzeug
  private readOnly: boolean;
  private tool: 'pen' | 'eraser' | 'lasso' = 'pen';
  private pen: PenKind = 'kugel';
  private color: InkColor = 'schwarz';
  private widthMm = WIDTH_MM.mittel;
  /** Farbe und Breite des Textmarkers für die nächsten Striche, unabhängig von `color` und `widthMm`. */
  private markerColor: MarkerColor = 'gelb';
  private markerWidthMm = MARKER_WIDTH_MM.mittel;
  private eraserPx = ERASER_PX.mittel;
  private eraserMode: EraserMode = 'strich';
  private scribble = true;
  private geradeAn = true;
  /** Die Regler der Füllfeder für die nächsten Striche. */
  private fueller: FuellerSettings = DEFAULT_FUELLER;
  private flashTimer = 0;
  private flashEl: HTMLElement | null = null;
  /** Die Spitze der Füllfeder, solange der Stift über der Seite schwebt. */
  private tipEl: HTMLElement | null = null;
  private tipTimer = 0;

  // Ansicht: `view` rechnet Seiteneinheiten in Bildschirmpunkte um (x * s + x), `fit` ist der Maßstab für die Seitenbreite.
  private dpr = 1;
  private vw = 0;
  private vh = 0;
  private fit = 1;
  private rect = { left: 0, top: 0 };
  private view: View = { s: 1, x: 0, y: 0 };
  private hasView = false;
  private reportedView: View | null = null;

  // Verlauf
  private readonly history = new History();

  // Lasso
  /**
   * Die Ebene über der Vorhersage für Schlinge, Rahmen und Griff. Sie entsteht erst, wenn das Lasso gewählt wird (`setTool`) oder die
   * Maus den ersten Rahmen zieht (`rahmen`): Eine Seite ohne beides hält eine bildschirmgroße Zeichenfläche weniger. Dann bleibt sie bis
   * `destroy`.
   */
  private lassoEbene: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
  /** Ob auf der Ebene des Lassos etwas steht. Sonst braucht `zeichneLasso` sie nicht zu leeren. */
  private lassoBelegt = false;
  /** Die Schlinge, die der Stift gerade zieht. */
  private schlinge: Schlinge | null = null;
  /** Die Auswahl: die Ids ihrer Striche in der Reihenfolge der Seite und der Rahmen um sie (`auswahlBox`, Seiteneinheiten). */
  private auswahl: { ids: string[]; box: Box } | null = null;
  /** Der Zug an der Auswahl, der gerade läuft (Verschieben oder Größe). Ihre Striche ändern sich erst beim Loslassen. */
  private zug: Zug | null = null;
  /** Der Rahmen, den die Maus am Firmen-PC gerade zieht (`rahmen`). */
  private mausrahmen: Mausrahmen | null = null;
  /** Das Bild der Auswahl während eines Zugs, beim Aufsetzen einmal gezeichnet. Hat nur während eines Zugs eine Größe. */
  private readonly zugBild = Object.assign(document.createElement('canvas'), { width: 0, height: 0 });
  /** Ob die Fläche zuletzt einen Ort für das Menü „Einfügen“ gemeldet hat und nicht `null` (`onEinfuegenOrt`). */
  private einfuegenOffen = false;
  /** Wie oft `render` die Seite mit ihren Strichen gezeichnet hat (siehe `grundBilder`). */
  private grundBilderZahl = 0;

  // Eingabe
  private readonly filter: GestureFilter;
  private drawing: Drawing | null = null;
  private erasing: Erasing | null = null;
  private readonly touches = new Map<number, Pt2>();
  /** Die Ereignisse der Finger seit dem ersten Aufsetzen, für den Zwei-Finger-Tipp. */
  private fingerLog: FingerEvent[] = [];
  /** Dasselbe für Finger und Maus, für den Tipp mit einem Zeiger. */
  private tapLog: FingerEvent[] = [];
  /** Der Stift, von dem das Tor gegen Handballen weiß, dass er aufliegt (`pointerId`), bis er abhebt. */
  private penKnown: number | null = null;
  /** Der Stift, den die Fläche erst unterwegs bemerkt hat (siehe `noticePen`), und wie sie aufhört, auf sein Ende zu hören. */
  private noticed: { id: number; stop: () => void } | null = null;
  /**
   * Der Stift, der im Schutzstreifen unter der Werkzeugleiste aufgesetzt hat (`schutzstreifen`), solange offen ist, ob er tippt oder
   * schreibt: sein Aufsetzen (`auf`) und seine Bewegungen seitdem (`wege`, die neuesten `STREIFEN_WEGE_MAX`), in ihrer Reihenfolge und
   * mit ihren Zeiten. Begonnen hat noch nichts: Das Tor gegen Handballen weiß von ihm, die Fläche hat ihn eingefangen, die Finger, die
   * schon lagen, als Hand vergessen und beendet, was der Stift davor begann und dessen Abheben nie ankam (`verlorenesAbhebenBeenden`).
   * Kommt er `TAP_SLOP_PX` weit, läuft alles, als hätte er beim Aufsetzen begonnen (`streifenNachreichen`). Hebt er ab, ohne so weit
   * gekommen zu sein, auch nicht mit dem Abheben, war es ein Tipp (`streifenAb`).
   */
  private streifen: Streifen | null = null;
  private gesture: Gesture | null = null;
  private liveArea: Box | null = null;
  private predArea: Box | null = null;
  private predTimer = 0;
  /**
   * Läuft ab, wenn die Spitze `GERADE.haltMs` lang ruhig liegt (siehe `addSample`): Dann prüft `einrastenNachHalten`, ob der Strich
   * eine Linie wird. Ein Zeitgeber, weil der Apple Pencil beim Stillhalten oft gar keine Bewegungen schickt.
   */
  private halteUhr = 0;
  /** Läuft ab, wenn das Mausrad `WHEEL_SETTLE_MS` lang stillsteht (siehe `onWheel`). */
  private wheelTimer = 0;
  /** Welcher Nachbar die Mitte bedeckte, als das Rad zu drehen begann (`settledSide`), siehe `wheelSettled`. */
  private wheelFrom: Side | null = null;
  /** Messung der Schreibverzögerung, siehe `meter.ts`. */
  readonly meter = new InkMeter();
  /** Ob beim Schreiben gemessen wird (Bilder, Arbeit und Punkte je Bewegung). Ohne `setMessen(true)` aus. */
  private messen = false;
  private liveEvents = 0;
  private livePtsMax = 0;
  private meterRaf = 0;
  private raf = 0;
  private destroyed = false;

  constructor(el: HTMLElement, o: SurfaceOptions) {
    this.el = el;
    this.opts = o;
    this.filter = o.filter ?? new GestureFilter();
    this.readOnly = o.readOnly;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    Object.assign(el.style, { overflow: 'hidden', touchAction: 'none', userSelect: 'none', cursor: this.mauszeiger });
    this.base = this.layer('grund', false);
    this.live = this.layer('live', true);
    this.pred = this.layer('vorhersage', false);
    this.live.setAttribute('aria-label', 'Schreibfläche');
    this.bctx = context(this.base);
    this.lctx = context(this.live, { desynchronized: true });
    this.pctx = context(this.pred);
    el.append(this.base, this.live, this.pred);

    // Alle Zeiger hören auf `el`: Der Stift (und der Finger) bleibt mit Zeigerfang bei der Fläche, auch außerhalb ihres Rands.
    this.listen(el, 'pointerdown', this.onDown, { passive: false });
    this.listen(el, 'pointermove', this.onMove, { passive: false });
    this.listen(el, 'pointerup', this.onUp);
    this.listen(el, 'pointercancel', this.onUp);
    this.listen(el, 'pointerleave', this.onLeave);
    this.listen(el, 'wheel', this.onWheel, { passive: false });
    // Ohne diese Sperren zoomt oder scrollt Safari die ganze Seite, statt dass die Fläche die Geste bekommt.
    const prevent = (e: Event) => e.preventDefault();
    for (const type of ['touchstart', 'touchmove', 'contextmenu']) this.listen(el, type, prevent, { passive: false });
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) this.listen(document, type, prevent, { passive: false });

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(el);
    this.resize();
  }

  // ---------- Öffentliche Schnittstelle ----------

  get canUndo(): boolean {
    return !this.readOnly && this.history.canUndo;
  }

  get canRedo(): boolean {
    return !this.readOnly && this.history.canRedo;
  }

  /**
   * Zeigt eine Seite. Der Verlauf für Rückgängig beginnt neu, die Ansicht bleibt wie sie ist (die Fläche passt sich beim
   * ersten Mal selbst an die Seitenbreite an). `background` ist fertiges SVG für Papier, Linien und Feldnamen
   * (dasselbe wie für `serializePage`). Die Felder zeichnet die Fläche nicht selbst, sie stecken im Hintergrund, sie merkt sie sich
   * nur fürs Lasso. Die bestätigten Wörter der Seite trägt die Fläche mit, `getPage` gibt sie zurück. Eine Auswahl des Lassos endet:
   * Ihre Striche sind vielleicht nicht mehr dieselben. Ebenso schließt das Menü „Einfügen“.
   */
  setPage(p: Page, fields: FieldBox[], background: string): void {
    // Was gerade entsteht, bleibt: Ein Strich kommt am Ende zur neuen Seite dazu. Radiert der Stift gerade, bleiben die
    // Striche weg, die er schon erfasst hat, und er radiert weiter (auch aus der neuen Seite). Eine Schlinge wählt beim Abheben
    // aus der neuen Seite aus.
    const er = this.erasing;
    const erased = er ? new Set(er.removed.map((r) => r.stroke.id)) : null;
    this.auswahlEnde();
    this.einfuegenSchliessen();
    this.head = { kind: p.kind, key: p.key, meta: { ...p.meta } };
    this.strokes = p.strokes.slice();
    this.bestaetigt = p.bestaetigt?.slice() ?? [];
    this.felder = fields;
    this.history.clear();
    if (er && erased) er.removed = takeOutIds(this.strokes, erased);
    if (er?.mode === 'stueck') {
      // Was schon zerschnitten ist, bleibt zerschnitten: Jedes Original weicht seinen Stücken.
      er.before = this.strokes.slice();
      for (const [orig, pieces] of er.cuts) {
        const i = this.strokes.findIndex((x) => x.id === orig);
        if (i >= 0) this.strokes.splice(i, 1, ...pieces);
      }
    }
    if (!this.drawing && !this.erasing) this.clearLive(true);
    this.setBackground(background);
    this.render();
  }

  /**
   * Ändert die Kopfdaten der Seite und mit ihnen den Hintergrund (bei Besprechungen zeigt er die Kopfdaten), ohne die Striche,
   * den Verlauf für Rückgängig und die Ansicht anzutasten. Ein Strich im Gang bleibt. Gemeldet wird nichts: Wer die
   * Kopfdaten ändert, sorgt selbst dafür, dass die Seite gespeichert wird, und liest sie dazu mit `getPage`.
   */
  setHead(meta: Record<string, string>, background: string): void {
    this.head = { ...this.head, meta: { ...meta } };
    this.setBackground(background, true);
  }

  /**
   * Zeigt einen anderen Hintergrund (fertiges SVG wie bei `setPage`), zum Beispiel mit neuen Terminen, ohne die Striche, den
   * Verlauf für Rückgängig und die Ansicht anzutasten. Ein Strich im Gang bleibt, und bis das neue Bild geladen ist, bleibt das
   * alte stehen. Gemeldet wird nichts: Die Seite selbst ist dieselbe.
   */
  showBackground(svg: string): void {
    this.setBackground(svg, true);
  }

  /**
   * Zeigt ein Blatt ohne Datei (die Jahresseiten): Papier und alles darauf als Hintergrund, ohne Striche und ohne Felder. Wie
   * `setPage` mit einer leeren Seite, nur bleibt ein Bild, das schon steht, bis das neue geladen ist (wie bei `showBackground`):
   * Die Daten eines Blatts kommen nach und nach, und jedes Mal stünde sonst kurz leeres Papier da.
   */
  zeigeBlatt(background: string): void {
    this.setBackground(background, true); // zuerst: Mit demselben Text lädt `setPage` das Bild nicht noch einmal
    this.setPage({ ...this.head, meta: {}, strokes: [] }, [], background);
  }

  /** Der Hintergrund, den die Fläche zeigt, als SVG-Text: der zuletzt gesetzte, auch solange sein Bild noch lädt. */
  get shownBackground(): string {
    return this.backgroundSvg;
  }

  /**
   * Zeigt die Nachbarseiten über (`above`) und unter (`below`) der Seite, je `PAGE_GAP` von ihr entfernt (siehe `chain.ts`),
   * nur zum Ansehen: Papier, Hintergrund und Striche. Ersetzt beide, `null` nimmt einen weg. Die Ansicht lässt sich dann bis in
   * die Nachbarn schieben, und wer nach einem Zug loslässt, während einer die Mitte bedeckt, meldet ihn mit `onNeighbor`. Jeder
   * Nachbar hat ein eigenes Bild für den Hintergrund. Gleicher Text lädt nicht neu, und bis ein neues Bild geladen ist, bleibt
   * das bisherige stehen.
   */
  setNeighbors(n: { above: NeighborPage | null; below: NeighborPage | null }): void {
    if (this.destroyed) return;
    for (const side of SIDES) this.neighbors[side] = this.neighborFrom(side, n[side]);
    this.clampView();
    this.render();
  }

  /** Wie viele Striche die Vorschau der Nachbarn zeigt, `null` für einen, den es nicht gibt. */
  get neighborStrokes(): { above: number | null; below: number | null } {
    return { above: this.neighbors.above?.strokes.length ?? null, below: this.neighbors.below?.strokes.length ?? null };
  }

  /**
   * Der Hintergrund, den die Vorschau des Nachbarn `side` zeigt, als SVG-Text: der zuletzt gesetzte, auch solange sein Bild noch
   * lädt. `null` ohne diesen Nachbarn.
   */
  neighborBackground(side: Side): string | null {
    return this.neighbors[side]?.svg ?? null;
  }

  /** Die Seite, wie sie jetzt ist: eine Momentaufnahme, spätere Änderungen verändern sie nicht. `bestaetigt` fehlt ohne Wörter. */
  getPage(): Page {
    const page: Page = { ...this.head, meta: { ...this.head.meta }, strokes: this.strokes.slice() };
    if (this.bestaetigt.length) page.bestaetigt = this.bestaetigt.slice();
    return page;
  }

  /**
   * Ersetzt die bestätigten Wörter der Seite und meldet das wie jede Änderung (`onChange`): So speichert die Sitzung sie. Striche,
   * Verlauf und Ansicht bleiben. Wo nur angesehen wird, ändert sich nichts.
   */
  setBestaetigt(liste: Bestaetigung[]): void {
    if (this.readOnly || this.destroyed) return;
    this.bestaetigt = liste.slice();
    this.changed();
  }

  /**
   * Stift, Radierer oder Lasso. Ein anderes Werkzeug blendet die Spitze beim Schweben aus. Mit dem Lasso entsteht beim ersten Mal
   * seine Ebene. Jedes andere Werkzeug verwirft eine Schlinge, die der Stift gerade zieht, beendet die Auswahl und schließt das Menü
   * „Einfügen“.
   */
  setTool(t: 'pen' | 'eraser' | 'lasso'): void {
    if (t !== this.tool) this.hideTip();
    this.tool = t;
    if (t === 'lasso') {
      this.lassoEbeneAnlegen();
      return;
    }
    this.schlingeVerwerfen();
    this.auswahlEnde();
    this.einfuegenSchliessen();
  }

  /** Der Stift für die nächsten Striche. Ein Strich, der gerade entsteht, bleibt bei seinem. Ein anderer Stift blendet die Spitze aus. */
  setPen(pen: PenKind): void {
    if (pen !== this.pen) this.hideTip();
    this.pen = pen;
  }

  /** Die Regler der Füllfeder für die nächsten Striche. Ein Strich, der gerade entsteht, bleibt bei seinen. */
  setFueller(s: FuellerSettings): void {
    this.fueller = s;
  }

  setColor(c: InkColor): void {
    this.color = c;
  }

  setWidth(w: WidthName): void {
    this.widthMm = WIDTH_MM[w];
  }

  /** Farbe und Breite des Textmarkers für die nächsten Striche. Ein Strich, der gerade entsteht, bleibt bei seinen. */
  setMarker(c: MarkerColor, w: MarkerWidth): void {
    this.markerColor = c;
    this.markerWidthMm = MARKER_WIDTH_MM[w];
  }

  /** Kritzeln über Geschriebenem löscht es (an) oder bleibt ein Strich (aus). */
  setScribble(on: boolean): void {
    this.scribble = on;
  }

  /** Ob Halten am Ende eines Strichs ihn gerade macht, gilt ab dem nächsten Halten. */
  setGerade(on: boolean): void {
    this.geradeAn = on;
  }

  /** Größe und Art des Radierers. Ein Radiervorgang, der gerade läuft, behält seine Art. */
  setEraser(size: EraserSize, mode: EraserMode): void {
    this.eraserPx = ERASER_PX[size];
    this.eraserMode = mode;
  }

  /**
   * Sperrt die Fläche oder gibt sie frei. Beim Sperren endet, was gerade entsteht, ohne zur Seite zu gehören: Ein Strich
   * verschwindet, radierte Striche stehen wieder da, eine Schlinge verschwindet. Die Seite wird nicht mehr gespeichert, also soll
   * auch nichts auf dem Bildschirm stehen, was nie gespeichert wird. Die Spitze beim Schweben geht sofort: Hier schreibt der
   * Stift nicht mehr. Eine Auswahl des Lassos endet, und das Menü „Einfügen“ schließt: Es käme sonst mit der Freigabe von selbst wieder.
   */
  setReadOnly(on: boolean): void {
    this.readOnly = on;
    this.el.style.cursor = this.mauszeiger; // mit `rahmen` zieht die Maus nur auf einer Seite zum Ansehen Rahmen
    if (!on) return;
    this.cancelInput();
    this.hideTip();
    this.auswahlEnde();
    this.einfuegenSchliessen();
  }

  /** Macht den letzten Schritt rückgängig. Eine Auswahl des Lassos endet: Ihre Striche sind vielleicht nicht mehr da. */
  undo(): void {
    if (this.readOnly) return;
    this.auswahlEnde();
    if (this.history.undo(this.strokes)) this.edited();
  }

  /** Macht den zuletzt zurückgenommenen Schritt noch einmal. Eine Auswahl des Lassos endet wie bei `undo`. */
  redo(): void {
    if (this.readOnly) return;
    this.auswahlEnde();
    if (this.history.redo(this.strokes)) this.edited();
  }

  /**
   * Der Stift hebt ab, ohne dass er es getan hat, weil die Seite verlassen wird: Ein Strich oder Radieren im Gang
   * wird fertig und gemeldet wie sonst beim Abheben. Eine Schlinge wählt nichts mehr aus, und eine Auswahl endet.
   */
  finishInput(): void {
    if (this.drawing) this.finishDraw(true);
    if (this.erasing) this.finishErase();
    this.schlingeVerwerfen();
    this.auswahlEnde();
  }

  /** Die Auswahl des Lassos: die Ids ihrer Striche in der Reihenfolge der Seite und ihr Rahmen (Seiteneinheiten), sonst `null`. */
  auswahlJetzt(): { ids: string[]; box: Box } | null {
    const a = this.auswahl;
    return a ? { ids: [...a.ids], box: [...a.box] } : null;
  }

  /** Die Striche der laufenden Auswahl in der Reihenfolge der Seite, leer ohne Auswahl. Ändert nichts. */
  auswahlStriche(): Stroke[] {
    const a = this.auswahl;
    if (!a) return [];
    const dabei = new Set(a.ids);
    return this.strokes.filter((s) => dabei.has(s.id));
  }

  /**
   * Das Kopierte aus der Auswahl (`ablageVon`): ihre Striche, der Pfad der Seite, das Feld je Strich und die bestätigten Wörter, deren
   * Striche alle dabei sind. Ohne Auswahl `null`. Ändert nichts.
   */
  auswahlAblage(): AblageInhalt | null {
    const a = this.auswahl;
    if (!a) return null;
    const dabei = new Set(a.ids);
    return ablageVon(this.strokes.filter((s) => dabei.has(s.id)), { pfad: this.opts.pfad ?? '', felder: this.felder, bestaetigt: this.bestaetigt });
  }

  /**
   * Fügt das Kopierte ein: als neue Striche ans Ende der Seite (`kopienAus`, neue Ids, die Zeit bleibt nur auf derselben Seite im selben
   * Feld), mit der Mitte ihres Rahmens bei `at` (Seiteneinheiten) und auf die Seite gerückt (`einfuegeUmbau`), in einem Schritt für
   * Rückgängig. Die bestätigten Wörter des Kopierten kommen mit den neuen Ids dazu, Markierungen des Mitlesens nicht: Gemeldet wird mit
   * leeren `ids` (`onUmzug`), nur mit der Herkunft der Kopien, deren Zeit neu ist (Pfad und Striche der Ablage). Die Kopie wird die
   * Auswahl, und das Menü „Einfügen“ schließt. Läge ein Strich unter einer Karte, ändert sich nichts: Hinweis und `false`.
   */
  einfuegen(a: AblageInhalt, at: Pt2): boolean {
    if (this.readOnly || this.destroyed || !a.striche.length) return false;
    const umbau = einfuegeUmbau(auswahlBox(a.striche), at);
    const { striche, ids } = kopienAus(a, { umbau, pfad: this.opts.pfad ?? '', felder: this.felder, jetzt: Date.now() });
    if (!freiVonKarten(striche, this.opts.noInk ?? [])) {
      this.opts.onHinweis?.(LASSO_HINWEIS.keinPlatz);
      return false;
    }
    this.auswahlEnde();
    const before = this.strokes.slice();
    this.strokes.push(...striche);
    const umzug: Umzug = { ids: new Map(), umbau, herkunft: herkunftVon(a.striche, striche, a.pfad) };
    this.lassoSchritt(before, bestaetigungenUmziehen(a.bestaetigt, ids), striche.map((s) => s.id), umzug);
    this.einfuegenSchliessen();
    return true;
  }

  /** Nimmt die Striche der Auswahl von der Seite, in einem Schritt für Rückgängig. Die Auswahl endet. */
  auswahlLoeschen(): void {
    const a = this.auswahl;
    if (!a || this.readOnly || this.destroyed) return;
    const before = this.strokes.slice();
    takeOutIds(this.strokes, new Set(a.ids));
    this.history.push({ type: 'swap', before, after: this.strokes.slice() });
    this.auswahlEnde();
    this.render();
    this.changed();
  }

  /**
   * Färbt die Auswahl um, in einem Schritt für Rückgängig. Nur Striche, deren Farbe sich ändert (nicht der Bleistift, nicht der
   * Textmarker, nicht einer, der die Farbe schon hat), werden neue Striche mit neuer `id`, jeder an der Stelle seines alten. Ihre Zeit
   * bleibt, sie bleiben ja in ihrem Feld. Ihre bestätigten Wörter kommen mit den neuen Ids dazu, auch eines, dessen übrige Striche die
   * Farbe schon hatten oder nicht ausgewählt waren (siehe `auswahlErsetzen`). Die alten bleiben für Rückgängig stehen (in die Datei
   * kommen nur die, deren Striche alle da sind). Die Auswahl bleibt, mit den neuen Ids. Ändert sich nichts, gibt es keinen Schritt.
   */
  auswahlFarbe(c: InkColor): void {
    const a = this.auswahl;
    if (!a || this.readOnly || this.destroyed) return;
    const dabei = new Set(a.ids);
    const alt = this.strokes.filter((s) => dabei.has(s.id) && laesstSichUmfaerben(s.tool) && s.color !== c);
    if (!alt.length) return;
    // Zuerst endet ein Zug, der noch nicht bewegt hat (ein Finger liegt im Rahmen, ein zweiter tippt die Farbe): Sein Bild der
    // Auswahl trüge sonst die alte Farbe.
    this.zugZurueck();
    this.auswahlErsetzen(a, alt, umbauen(alt, { umbau: KEIN_UMBAU, farbe: c, felder: this.felder, jetzt: Date.now() }), KEIN_UMBAU);
  }

  /**
   * Die Auswahl des Lassos endet, gemeldet mit `onAuswahl(null)`. Ein Zug im Gang bewegt nichts mehr, ihre Striche bleiben, wo er begann.
   * Ohne Auswahl geschieht nichts.
   */
  auswahlEnde(): void {
    if (!this.auswahl) return;
    const ohneAuswahl = this.zugLoesen();
    this.auswahl = null;
    if (ohneAuswahl) this.render();
    else this.zeichneLasso();
    this.opts.onAuswahl?.(null);
  }

  /** Die ganze Seitenbreite auf den Bildschirm. */
  zoomToFit(): void {
    this.view = { s: this.fit, x: (this.vw - PAGE_W * this.fit) / 2, y: 16 };
    this.clampView();
    this.render();
  }

  /** Liegt gerade ein Finger auf der Fläche, auch einer, der die Auswahl zieht? Dann gehört jeder weitere zur selben Geste. */
  get fingersDown(): boolean {
    return this.touches.size > 0 || !!this.zug?.mark;
  }

  /**
   * Ein Strich im Gang: Der Stift schreibt oder radiert gerade, er liegt auf und hat noch nicht abgehoben, oder das Lasso zieht eine
   * Schlinge oder die Auswahl (Stift oder Finger). Auch ein Stift im Schutzstreifen, bei dem noch offen ist, ob er tippt oder schreibt
   * (`streifen`). Das Mitlesen wartet so lange und baut keine Bilder.
   */
  get strichImGang(): boolean {
    return this.drawing !== null || this.erasing !== null || this.schlinge !== null || this.zug !== null || this.streifen !== null;
  }

  /**
   * Übernimmt einen Finger, der auf etwas aufgesetzt hat, das über der Fläche liegt (eine Karte): Von jetzt an bewegt er die Seite
   * wie ein Finger auf der Fläche, zwei Finger zoomen sie (auch wenn nur einer auf der Karte liegt), und ein Zwei-Finger-Tipp
   * macht rückgängig. `from` ist, wo und wann der Finger aufgesetzt hat: Die Fläche rechnet so, als wäre er von dort an bei ihr
   * gewesen, die Seite folgt ihm also von seinem Aufsetzpunkt aus. Die Fläche fängt den Zeiger ein: Seine weiteren Ereignisse
   * kommen bei ihr an und nicht mehr bei der Karte. Gibt `false` zurück, wenn sie ihn nicht annimmt (kein Finger, ein Handballen,
   * der Stift liegt auf).
   */
  adopt(e: PointerEvent, from: { clientX: number; clientY: number; timeStamp: number }): boolean {
    if (this.destroyed || e.pointerType !== 'touch') return false;
    if (this.touches.has(e.pointerId)) return true;
    if (!this.filter.acceptTouch(e, e.timeStamp)) return false;
    this.refreshRect();
    this.zweiterFinger();
    if (!this.touches.size) this.forgetTaps();
    this.capture(e);
    const start = this.local(from);
    this.touches.set(e.pointerId, start);
    this.logFinger(e, 'down', { at: start, t: from.timeStamp });
    this.rebaseGesture();
    const here = this.local(e);
    if (here.x !== start.x || here.y !== start.y) {
      this.touches.set(e.pointerId, here);
      this.logFinger(e, 'move');
      this.moveGesture();
    }
    return true;
  }

  /** Ort der Seite (Seiteneinheiten) in Bildschirmkoordinaten (`clientX`, `clientY`). */
  toClient(x: number, y: number): Pt2 {
    this.refreshRect();
    return { x: this.rect.left + this.view.x + x * this.view.s, y: this.rect.top + this.view.y + y * this.view.s };
  }

  destroy(): void {
    clearTimeout(this.halteUhr);
    this.destroyed = true;
    this.einfuegenSchliessen(); // das Menü „Einfügen“ gehört zur Fläche
    for (const stop of this.cleanups) stop();
    this.observer.disconnect();
    cancelAnimationFrame(this.raf);
    this.stopMeter();
    clearTimeout(this.predTimer);
    clearTimeout(this.wheelTimer);
    this.forgetNoticedPen();
    clearTimeout(this.flashTimer);
    this.flashEl?.remove();
    this.hideTip();
    this.liveMischen(false); // ein Textmarker, der noch entstand, endet hier ohne `finishDraw`
    this.neighbors = { above: null, below: null }; // ihre Bilder gehen mit (die zuletzt gebrauchten hält `loadedBackgrounds`)
    for (const c of [...this.ebenen(), this.snap, this.zugBild]) {
      c.remove();
      // Safari gibt den Speicher einer Zeichenfläche erst frei, wenn sie nichts mehr zu halten hat, und deckelt alle zusammen.
      c.width = 0;
      c.height = 0;
    }
  }

  // ---------- Aufbau ----------

  private layer(name: string, receivesInput: boolean): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.dataset.layer = name;
    Object.assign(c.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block', touchAction: 'none' });
    if (!receivesInput) {
      c.style.pointerEvents = 'none';
      c.setAttribute('aria-hidden', 'true');
    }
    return c;
  }

  /** Die Zeichenebenen auf dem Bildschirm, die des Lassos nur, wenn es sie schon gibt. */
  private ebenen(): HTMLCanvasElement[] {
    const layers = [this.base, this.live, this.pred];
    if (this.lassoEbene) layers.push(this.lassoEbene.canvas);
    return layers;
  }

  /** Legt die Ebene des Lassos an, wenn es sie noch nicht gibt: gleich über der Vorhersage und so groß wie die anderen Ebenen. */
  private lassoEbeneAnlegen(): void {
    if (this.lassoEbene || this.destroyed) return;
    const canvas = this.layer('lasso', false);
    canvas.width = this.base.width;
    canvas.height = this.base.height;
    this.pred.after(canvas);
    this.lassoEbene = { canvas, ctx: context(canvas) };
  }

  private listen(target: EventTarget, type: string, fn: (e: never) => void, options?: AddEventListenerOptions): void {
    target.addEventListener(type, fn as EventListener, options);
    this.cleanups.push(() => target.removeEventListener(type, fn as EventListener, options));
  }

  private resize(): void {
    const r = this.el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return; // noch nicht (oder nicht mehr) sichtbar: Die nächste Größenänderung holt es nach
    const had = this.hasView;
    const oldFit = this.fit;
    const cx = (this.vw / 2 - this.view.x) / this.view.s;
    const cy = (this.vh / 2 - this.view.y) / this.view.s;
    this.dpr = clamp(window.devicePixelRatio || 1, 1, 3);
    this.vw = r.width;
    this.vh = r.height;
    for (const c of this.ebenen()) {
      c.width = Math.round(this.vw * this.dpr);
      c.height = Math.round(this.vh * this.dpr);
    }
    this.refreshRect();
    this.fit = Math.max(0.2, Math.min((this.vw - 2 * SIDE_MARGIN_PX) / PAGE_W, 1.6));
    if (!had) {
      this.hasView = true;
      const start = this.opts.initialView;
      const { min, max } = this.zoomLimits();
      this.view = start ? { ...start, s: clamp(start.s, min, max) } : { s: this.fit, x: (this.vw - PAGE_W * this.fit) / 2, y: 16 };
    } else {
      // Die Mitte des Bildschirms bleibt bei derselben Stelle der Seite, der Zoom behält sein Verhältnis zur Seitenbreite.
      this.view.s = (this.view.s / oldFit) * this.fit;
      this.view.x = this.vw / 2 - cx * this.view.s;
      this.view.y = this.vh / 2 - cy * this.view.s;
    }
    this.clampView();
    this.render();
  }

  private refreshRect(): void {
    const r = this.el.getBoundingClientRect();
    this.rect = { left: r.left, top: r.top };
  }

  /** Sagt `onView` die Ansicht, wenn sie sich seit der letzten Meldung geändert hat. */
  private reportView(): void {
    const { s, x, y } = this.view;
    const last = this.reportedView;
    if (last && last.s === s && last.x === x && last.y === y) return;
    this.reportedView = { s, x, y };
    this.opts.onView?.({ s, x, y });
  }

  private changed(): void {
    this.opts.onChange(this.getPage());
  }

  /** Die Striche haben sich durch Rückgängig oder Wiederholen geändert. */
  private edited(): void {
    this.render();
    this.changed();
  }

  /** Verwirft, was gerade entsteht (siehe `setReadOnly`). */
  private cancelInput(): void {
    if (this.drawing) this.finishDraw(false);
    this.schlingeVerwerfen();
    const er = this.erasing;
    if (!er) return;
    this.erasing = null;
    if (er.mode === 'stueck') this.strokes.splice(0, this.strokes.length, ...er.before);
    else restore(this.strokes, er.removed);
    this.clearLive(true);
    this.render();
  }

  // ---------- Koordinaten ----------

  private local(e: { clientX: number; clientY: number }): Pt2 {
    return { x: e.clientX - this.rect.left, y: e.clientY - this.rect.top };
  }

  private toPage(x: number, y: number): Pt2 {
    return { x: (x - this.view.x) / this.view.s, y: (y - this.view.y) / this.view.s };
  }

  private setView(ctx: CanvasRenderingContext2D): void {
    const { dpr, view } = this;
    ctx.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.x, dpr * view.y);
  }

  // ---------- Zeichnen ----------

  /** Ein Bildpunkt in Seiteneinheiten: Dünner wird kein Strich gezeichnet, sonst verschwindet er. */
  private pixel(): number {
    return 1 / (this.view.s * this.dpr);
  }

  /** Linienbreite eines Strichs auf dem Bildschirm. */
  private lineW(s: Stroke): number {
    return lineWidth(s, this.pixel());
  }

  /**
   * Ein fertiger Strich: Kugelschreiber und Fineliner als Linie in einer Breite, Füllfeder und Bleistift als Form, der Textmarker als
   * durchscheinende Linie (`drawMarker`).
   */
  private drawStroke(ctx: CanvasRenderingContext2D, s: Stroke): void {
    if (isShape(s.tool)) {
      this.drawShape(ctx, s);
      return;
    }
    if (!istSchrift(s)) {
      this.drawMarker(ctx, s);
      return;
    }
    ctx.strokeStyle = hexOf(s.color);
    ctx.fillStyle = hexOf(s.color);
    this.drawLine(ctx, s.pts, this.lineW(s));
  }

  /**
   * Ein Textmarker: eine Linie wie beim Kugelschreiber, mit der Deckkraft `TEXTMARKER_OPACITY` und der Mischart `multiply`. So färbt
   * er das Papier und lässt dunkle Schrift darunter dunkel, und wo zwei Markierungen übereinander liegen, wird es kräftiger. In einem
   * Pfad gezeichnet, wird er dort, wo er sich selbst überlappt, nicht kräftiger. Ein Tipp zeichnet `drawLine` als Punkt.
   */
  private drawMarker(ctx: CanvasRenderingContext2D, s: Stroke): void {
    const p = s.pts;
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = TEXTMARKER_OPACITY;
    ctx.strokeStyle = hexOf(s.color);
    ctx.fillStyle = hexOf(s.color);
    this.drawLine(ctx, p, this.lineW(s));
    ctx.restore();
  }

  /**
   * Ein einziger glatter Pfad in der Breite `w`, derselbe wie in der SVG-Datei (`pathD`): zu jedem Punkt eine Kurve bis zur
   * Mitte zum nächsten, zuletzt eine Linie zum Endpunkt. Ein Tipp ist ein Kreis: Er kommt aus der Datei als zwei gleiche Punkte (`M x y L x y`),
   * und einen Pfad der Länge 0 zeichnet Canvas in Chrome und Edge nicht. Die Farbe setzt, wer ruft.
   */
  private drawLine(ctx: CanvasRenderingContext2D, p: readonly Pt[], w: number): void {
    const n = p.length;
    if (!n) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (istTipp(p)) {
      ctx.arc(p[0].x, p[0].y, w / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.moveTo(p[0].x, p[0].y);
    for (let i = 1; i < n - 1; i++) ctx.quadraticCurveTo(p[i].x, p[i].y, (p[i].x + p[i + 1].x) / 2, (p[i].y + p[i + 1].y) / 2);
    ctx.lineTo(p[n - 1].x, p[n - 1].y);
    ctx.lineWidth = w;
    ctx.stroke();
  }

  /**
   * Füllfeder und Bleistift: alle Vielecke des Umrisses (`outlineOf`) als runde Kurven wie in der Datei (`traceCurve`) in einem
   * Pfad mit einem `fill` (Regel nonzero), so hat die Form kein Loch. Keine Stelle ist dünner als ein Bildpunkt, sonst verschwände
   * sie (die Datei behält die echten Breiten). Der Bleistift malt mit seiner Deckkraft in einem Zug, darum wird er dort, wo er sich
   * selbst überlappt, nicht dunkler. Mit Körnung nur, wo er auf dem Bildschirm mindestens `GRAIN_MIN_PX` Bildpunkte breit ist.
   */
  private drawShape(ctx: CanvasRenderingContext2D, s: Stroke): void {
    if (!s.pts.length) return;
    const pencil = s.tool === 'bleistift';
    ctx.save();
    if (pencil) ctx.globalAlpha = BLEISTIFT_OPACITY;
    this.shapePaint(ctx, s.color, { grainy: pencil && boundsOf(s).maxW * this.view.s * this.dpr >= GRAIN_MIN_PX });
    ctx.beginPath();
    for (const poly of outlineOf(s, this.pixel())) traceCurve(ctx, poly);
    ctx.fill('nonzero');
    ctx.restore();
  }

  /**
   * Womit eine Form gemalt wird: in der Farbe des Strichs, mit `grainy` (nur fertige Bleistiftstriche) im Kornmuster, voll
   * deckend (die Deckkraft des Bleistifts setzt, wer zeichnet). Das Muster wird nicht geglättet: So deckt jeder Bildpunkt ganz
   * oder gar nicht, auch vergrößert, und wo sich Stücke auf einer Ebene überlappen, wird es nicht dunkler.
   */
  private shapePaint(ctx: CanvasRenderingContext2D, color: StrokeColor, { grainy }: { grainy: boolean }): void {
    const grain = grainy ? this.grain(ctx) : null;
    ctx.fillStyle = grain ?? hexOf(color);
    ctx.strokeStyle = grain ?? hexOf(color);
    ctx.imageSmoothingEnabled = !grain;
  }

  /**
   * Das Kornmuster einer Ebene: die Kachel wiederholt, ein Feld `GRAIN.cell` Seiteneinheiten groß. Jede Ebene zeichnet in
   * Seitenkoordinaten, darum liegt die Körnung fest auf der Seite und ist auf allen Ebenen dieselbe.
   */
  private grain(ctx: CanvasRenderingContext2D): CanvasPattern | null {
    if (!this.grains.has(ctx)) {
      const pattern = ctx.createPattern(grainTile(), 'repeat');
      pattern?.setTransform(new DOMMatrix().scale(GRAIN.cell, GRAIN.cell));
      this.grains.set(ctx, pattern);
    }
    return this.grains.get(ctx) ?? null;
  }

  /**
   * Hintergrund als SVG-Bild, damit er bei jedem Zoom scharf bleibt. Gleicher Text: nichts neu laden. Ein Bild, das schon
   * geladen ist (siehe `loadedBackgrounds`), gilt sofort. Mit `keepOld` bleibt das bisherige Bild stehen, bis das neue geladen
   * ist: Bei jeder Eingabe im Kopf einer Besprechung ändert sich der Hintergrund, und eine Zeichnung zwischendurch zeigte kurz
   * leeres Papier.
   */
  private setBackground(svg: string, keepOld = false): void {
    if (svg === this.backgroundSvg) return;
    this.backgroundSvg = svg;
    const ready = svg ? loadedBackground(svg) : null;
    if (ready) {
      this.background = ready;
      this.scheduleRender();
      return;
    }
    if (!keepOld) this.background = null;
    if (!svg) return;
    const img = new Image();
    img.onload = () => {
      img.onload = null; // das Bild bleibt vielleicht in `loadedBackgrounds`: Es soll die Fläche dann nicht festhalten
      keepBackground(svg, img);
      if (this.destroyed || svg !== this.backgroundSvg) return;
      this.background = img;
      this.scheduleRender();
    };
    img.src = backgroundSrc(svg);
  }

  /**
   * Der Nachbar `side`, wie die Fläche ihn zeigen soll: mit den Strichen von `next` und dessen Hintergrund. Ein neuer
   * Hintergrund lädt als Bild, bis dahin bleibt das bisherige (wie `showBackground`).
   */
  private neighborFrom(side: Side, next: NeighborPage | null): Neighbor | null {
    if (!next) return null;
    const before = this.neighbors[side];
    const svg = next.background;
    const changed = svg !== '' && svg !== before?.svg;
    // Ein Bild, das schon geladen ist (siehe `loadedBackgrounds`), gilt sofort.
    const ready = changed ? loadedBackground(svg) : null;
    if (changed && !ready) this.loadNeighborImage(side, svg);
    return { strokes: next.strokes.slice(), svg, image: ready ?? (svg ? (before?.image ?? null) : null) };
  }

  /** Lädt den Hintergrund eines Nachbarn als Bild. Es gilt nur, wenn der Nachbar dann noch genau diesen Hintergrund hat. */
  private loadNeighborImage(side: Side, svg: string): void {
    const img = new Image();
    img.onload = () => {
      img.onload = null; // wie bei `setBackground`: Das Bild im Speicher hält die Fläche nicht fest
      keepBackground(svg, img);
      const n = this.neighbors[side];
      if (this.destroyed || !n || n.svg !== svg) return;
      n.image = img;
      this.scheduleRender();
    };
    img.src = backgroundSrc(svg);
  }

  /** Papier mit Schatten und darauf den Hintergrund `image` (fehlt er noch, nur das Papier), dort, wohin `ctx` gerade zeichnet. */
  private drawPaper(ctx: CanvasRenderingContext2D, image: HTMLImageElement | null): void {
    const px = 1 / this.view.s; // ein Bildschirmpunkt in Seiteneinheiten
    ctx.fillStyle = 'rgba(22, 32, 48, 0.10)';
    ctx.fillRect(2 * px, 3 * px, PAGE_W, PAGE_H);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    if (image) ctx.drawImage(image, 0, 0, PAGE_W, PAGE_H);
  }

  /**
   * Die Striche, die im Bild liegen (`seen`: links, oben, rechts, unten in Seiteneinheiten), die anderen spart es sich. Erst alle
   * Markierungen, dann die Schrift (`markerZuerst`): So liegt ein Textmarker unter der Schrift, gleich welcher von beiden zuerst da war.
   */
  private drawStrokes(ctx: CanvasRenderingContext2D, strokes: readonly Stroke[], seen: Box): void {
    const [x0, y0, x1, y1] = seen;
    for (const s of markerZuerst(strokes)) {
      const { box, maxW } = boundsOf(s);
      const m = Math.max(maxW, this.lineW(s));
      if (box[2] + m < x0 || box[0] - m > x1 || box[3] + m < y0 || box[1] - m > y1) continue;
      this.drawStroke(ctx, s);
    }
  }

  /**
   * Ein Nachbar an seinem Platz über oder unter der Seite, wie die Seite selbst: Papier mit Schatten, Hintergrund und die Striche
   * im Bild (`seen` in Einheiten der Seite). Liegt er ganz außerhalb des Bilds, zeichnet es nichts.
   */
  private drawNeighbor(ctx: CanvasRenderingContext2D, side: Side, seen: Box): void {
    const n = this.neighbors[side];
    if (!n) return;
    const dy = neighborOffset(side);
    const shadow = 3 / this.view.s; // so weit reicht der Schatten unter das Papier
    if (dy + PAGE_H + shadow < seen[1] || dy > seen[3]) return;
    ctx.save();
    ctx.translate(0, dy);
    this.drawPaper(ctx, n.image);
    this.drawStrokes(ctx, n.strokes, [seen[0], seen[1] - dy, seen[2], seen[3] - dy]);
    ctx.restore();
  }

  private scheduleRender(): void {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  /**
   * Die Grundebene ganz neu: Papier und alle Striche, die im Bild liegen, und ebenso die Nachbarn, soweit sie zu sehen sind. Während
   * eines Zugs fehlen die Striche der Auswahl, ihr Bild zieht auf der Ebene des Lassos mit. Danach stehen Schlinge, Rahmen und Griff des
   * Lassos neu nach der Ansicht.
   */
  private render(): void {
    if (this.destroyed || !this.hasView) return;
    this.reportView();
    const { bctx, base, view, dpr } = this;
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, base.width, base.height);
    const sv = this.gesture?.snapView;
    if (sv) {
      // Volle Seite mitten in einer Geste: nur das Bild verschieben und skalieren, scharf wird es am Ende.
      const k = view.s / sv.s;
      bctx.setTransform(k, 0, 0, k, (view.x - sv.x * k) * dpr, (view.y - sv.y * k) * dpr);
      bctx.drawImage(this.snap, 0, 0);
    } else {
      this.grundBilderZahl++;
      this.setView(bctx);
      const x0 = -view.x / view.s;
      const y0 = -view.y / view.s;
      const seen: Box = [x0, y0, x0 + this.vw / view.s, y0 + this.vh / view.s];
      // Erst die Nachbarn, dann die Seite darüber: Ein Strich der Seite, der über ihren Rand hinausreicht, bleibt zu sehen.
      for (const side of SIDES) this.drawNeighbor(bctx, side, seen);
      this.drawPaper(bctx, this.background);
      this.drawStrokes(bctx, this.grundStriche(), seen);
    }
    if (this.drawing) {
      this.clearPred();
      this.redrawLive();
    }
    this.zeichneLasso();
  }

  // ---------- Strich, der gerade entsteht ----------

  /** Rahmen in Bildschirmpunkten, den ein Rahmen der Seite mit Rand `pad` (Seiteneinheiten) belegt. */
  private screenBox(b: Box, pad: number): Box {
    const { s, x, y } = this.view;
    return [(b[0] - pad) * s + x, (b[1] - pad) * s + y, (b[2] + pad) * s + x, (b[3] + pad) * s + y];
  }

  /** Löscht die Ebene, ganz oder nur dort, wo zuletzt gezeichnet wurde (das spart Zeit und damit Verzögerung). */
  private clearLive(all: boolean): void {
    const { lctx, dpr } = this;
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    if (all) lctx.clearRect(0, 0, this.live.width, this.live.height);
    else if (this.liveArea) {
      const [x0, y0, x1, y1] = this.liveArea;
      lctx.clearRect(Math.floor(x0 * dpr) - 2, Math.floor(y0 * dpr) - 2, Math.ceil((x1 - x0) * dpr) + 4, Math.ceil((y1 - y0) * dpr) + 4);
    }
    this.liveArea = null;
  }

  /** Breite des entstehenden Strichs auf dem Bildschirm. */
  private liveW(d: Drawing): number {
    return Math.max(d.builder.meanW() || this.widthMm * MM, this.pixel());
  }

  /** Zeichnet Punkte `from` bis zum Ende von Segment `to - 1` (oder bis zum letzten Punkt, wenn `toEnd`) als einen Pfad. */
  private tracePath(ctx: CanvasRenderingContext2D, p: readonly Pt[], first: number, to: number, toEnd: boolean): number {
    const n = p.length;
    // Stücke stoßen stumpf aneinander: Runde Kappen an jeder Naht legten die Kanten doppelt übereinander, die Linie sähe
    // live dicker aus als nach dem Abheben. Rund bleiben nur Anfang und Ende des ganzen Strichs.
    ctx.lineCap = 'butt';
    if (first <= 1) this.roundCap(ctx, p[0]);
    if (toEnd) this.roundCap(ctx, p[n - 1]);
    const start = first <= 1 ? p[0] : { x: (p[first - 1].x + p[first].x) / 2, y: (p[first - 1].y + p[first].y) / 2 };
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    const last = toEnd ? n - 1 : to;
    for (let i = Math.max(1, first); i < last && i < n - 1; i++) ctx.quadraticCurveTo(p[i].x, p[i].y, (p[i].x + p[i + 1].x) / 2, (p[i].y + p[i + 1].y) / 2);
    if (toEnd) ctx.lineTo(p[n - 1].x, p[n - 1].y);
    ctx.stroke();
    return last - Math.max(0, first - 1) + 1;
  }

  /** Kreis in Linienbreite: die runde Kappe an einem Ende des Strichs. */
  private roundCap(ctx: CanvasRenderingContext2D, at: Pt): void {
    ctx.beginPath();
    ctx.arc(at.x, at.y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  }

  private inkStyle(ctx: CanvasRenderingContext2D, w: number): void {
    ctx.strokeStyle = hexOf(this.drawingColor());
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = w;
  }

  private drawingColor(): StrokeColor {
    return this.drawing?.color ?? this.color;
  }

  /**
   * Zeichnet den entstehenden Strich weiter: Was fest geworden ist, kommt einmal auf die Live-Ebene, das Endstück (höchstens
   * K + 3 Punkte, bei der Füllfeder ab der ersten Richtung die Punkte in 2,5 σ vor dem Ende) wird auf der Vorhersage-Ebene neu
   * gezeichnet. So kostet jede Bewegung gleich viel, egal wie lang der Strich ist.
   */
  private liveUpdate(): number {
    const d = this.drawing;
    if (!d) return 0;
    if (d.gerade) return this.liveGerade(d);
    if (isShape(d.pen)) return this.liveShape(d);
    if (d.pen === 'textmarker') return this.liveMarker(d);
    const b = d.builder;
    const p = b.points();
    const n = p.length;
    if (!n) return 0;
    const settled = b.settled();
    const w = this.liveW(d);
    let drawnPts = 0;
    const seg = fixedSegments(n, settled, d.drawn);
    if (seg.to > seg.from) {
      this.setView(this.lctx);
      this.inkStyle(this.lctx, w);
      drawnPts += this.tracePath(this.lctx, p, seg.from, seg.to, false);
      d.drawn = seg.to;
    }
    drawnPts += this.paintTail(d);
    return drawnPts;
  }

  /**
   * `liveUpdate` für Formen, Punkt für Punkt: Solange `d.drawn` kleiner ist als die Zahl der festen Punkte, kommen das
   * Viereck von Punkt `d.drawn - 1` her und der Kreis um Punkt `d.drawn` auf die Live-Ebene (der Kreis um Punkt 0 mit dem
   * ersten festen Punkt). Alles, was ein Aufruf dorthin zeichnet, ist ein Pfad mit einem `fill`.
   */
  private liveShape(d: Drawing): number {
    const p = d.builder.points();
    const settled = d.builder.settled();
    let count = 0;
    if (d.drawn < settled) {
      const ctx = this.lctx;
      this.setView(ctx);
      this.shapePaint(ctx, d.color, { grainy: false });
      ctx.beginPath();
      count = addShape(ctx, p, d.drawn, settled, this.pixel());
      ctx.fill('nonzero');
      d.drawn = settled;
    }
    return count + this.paintTail(d);
  }

  /**
   * `liveUpdate` für den Textmarker: Die ganze Live-Ebene wird leer, und der Strich bis hierher kommt in einem Pfad deckend in seiner
   * Farbe darauf, mit demselben Pfad wie nach dem Abheben (`drawLine`). Durchscheinend und mit der Seite gemischt wird er über die
   * Ebene selbst (`liveMischen`): So sieht er schon beim Ziehen aus wie fertig, die Schrift darunter bleibt dunkel, und wo er sich
   * selbst überlappt, wird er nicht kräftiger. Die Vorhersage-Ebene bleibt leer, dort läge er deckend über der Schrift. Weil jede
   * Bewegung die ganze Ebene neu zeichnet, bleibt auch nach einem Schnitt (`cutStroke`) nichts vom fertigen Stück stehen.
   */
  private liveMarker(d: Drawing): number {
    const p = d.builder.points();
    this.clearLive(true);
    if (!p.length) return 0;
    const ctx = this.lctx;
    this.setView(ctx);
    ctx.strokeStyle = hexOf(d.color);
    ctx.fillStyle = hexOf(d.color);
    this.drawLine(ctx, p, this.liveW(d));
    return p.length;
  }

  /**
   * `liveUpdate` nach dem Einrasten: Die ganze Live-Ebene wird leer, und die Linie (`linie`) kommt darauf, so wie sie nach dem Abheben
   * aussieht. Der Textmarker deckend in seiner Farbe wie in `liveMarker`, durchscheinend und unter der Schrift macht ihn die Ebene
   * selbst (`liveMischen`). Gibt die Zahl der Punkte zurück.
   */
  private liveGerade(d: Drawing): number {
    this.clearLive(true);
    const g = d.gerade;
    if (!g) return 0;
    const ctx = this.lctx;
    this.setView(ctx);
    const s = linie(g.s, g.a, g.e);
    if (d.pen === 'textmarker') {
      ctx.strokeStyle = hexOf(d.color);
      ctx.fillStyle = hexOf(d.color);
      this.drawLine(ctx, s.pts, this.lineW(s));
    } else this.drawStroke(ctx, s);
    return 2;
  }

  /**
   * Die Live-Ebene für einen Textmarker, der entsteht (`an`), sonst wie immer. Sie ist dann durchscheinend (`TEXTMARKER_OPACITY`) und
   * mischt sich mit `multiply` mit der Grundebene darunter. Jedes Ende eines Strichs stellt sie zurück (`finishDraw`), sonst tönte sie
   * den nächsten Strich eines anderen Stifts.
   */
  private liveMischen(an: boolean): void {
    this.live.style.opacity = an ? String(TEXTMARKER_OPACITY) : '';
    this.live.style.mixBlendMode = an ? 'multiply' : '';
  }

  /** Das Endstück auf der Vorhersage-Ebene: alten Bereich löschen, neu zeichnen. Gibt die Zahl der Punkte zurück. */
  private paintTail(d: Drawing): number {
    if (d.gerade) return 0; // die ganze Linie steht auf der Live-Ebene (`liveGerade`)
    if (isShape(d.pen)) return this.paintShapeTail(d);
    if (d.pen === 'textmarker') return 0; // den ganzen Strich hat schon die Live-Ebene (`liveMarker`)
    const p = d.builder.points();
    const n = p.length;
    this.clearArea(this.pctx, d.tailArea);
    d.tailArea = null;
    if (!n) return 0;
    const w = this.liveW(d);
    const first = Math.min(d.drawn, tailStart(n, d.builder.settled()) + 1);
    this.setView(this.pctx);
    this.inkStyle(this.pctx, w);
    let count: number;
    if (n === 1) {
      this.pctx.beginPath();
      this.pctx.arc(p[0].x, p[0].y, w / 2, 0, Math.PI * 2);
      this.pctx.fill();
      count = 1;
    } else count = this.tracePath(this.pctx, p, first, n - 1, true);
    const box = emptyBox();
    for (let i = Math.max(0, first - 1); i < n; i++) growBox(box, p[i]);
    d.tailArea = this.screenBox(box, w + 3 / this.view.s);
    return count;
  }

  /**
   * Das Endstück einer Form: Vierecke und Kreise ab Punkt `d.drawn - 1` bis zum Ende, ohne den Kreis um Punkt `d.drawn - 1`
   * (den hat die Live-Ebene), in einem Pfad mit einem `fill`.
   */
  private paintShapeTail(d: Drawing): number {
    const p = d.builder.points();
    const n = p.length;
    this.clearArea(this.pctx, d.tailArea);
    d.tailArea = null;
    if (n <= d.drawn) return 0;
    const ctx = this.pctx;
    const px = this.pixel();
    this.setView(ctx);
    this.shapePaint(ctx, d.color, { grainy: false });
    ctx.beginPath();
    const count = addShape(ctx, p, d.drawn, n, px);
    ctx.fill('nonzero');
    const box = emptyBox();
    let r = px / 2;
    for (let i = Math.max(0, d.drawn - 1); i < n; i++) {
      growBox(box, p[i]);
      r = Math.max(r, p[i].w / 2);
    }
    d.tailArea = this.screenBox(box, r + 3 / this.view.s);
    return count;
  }

  /** Löscht einen Bereich (Bildschirmpunkte) einer Ebene. */
  private clearArea(ctx: CanvasRenderingContext2D, a: Box | null): void {
    if (!a) return;
    const { dpr } = this;
    const [x0, y0, x1, y1] = a;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(Math.floor(x0 * dpr) - 2, Math.floor(y0 * dpr) - 2, Math.ceil((x1 - x0) * dpr) + 4, Math.ceil((y1 - y0) * dpr) + 4);
  }

  /** Den entstehenden Strich ganz neu zeichnen (nach Zoom oder Verschieben). */
  private redrawLive(): void {
    this.clearLive(true);
    const d = this.drawing;
    if (d) {
      this.clearPredLayer();
      d.drawn = nothingDrawn(d.pen);
      d.tailArea = null;
    }
    this.liveUpdate();
  }

  /** Die ganze Vorhersage-Ebene leeren (Endstück und Vorhersage). */
  private clearPredLayer(): void {
    clearTimeout(this.predTimer);
    this.pctx.setTransform(1, 0, 0, 1, 0, 0);
    this.pctx.clearRect(0, 0, this.pred.width, this.pred.height);
    this.predArea = null;
  }

  private clearPred(): void {
    clearTimeout(this.predTimer);
    if (!this.predArea) return;
    const [x0, y0, x1, y1] = this.predArea;
    const { pctx, dpr } = this;
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.clearRect(Math.floor(x0 * dpr) - 2, Math.floor(y0 * dpr) - 2, Math.ceil((x1 - x0) * dpr) + 4, Math.ceil((y1 - y0) * dpr) + 4);
    this.predArea = null;
    // Vorhersage und Endstück teilen sich die Ebene: was die Vorhersage überdeckt hat, wieder zeichnen.
    if (this.drawing) this.paintTail(this.drawing);
  }

  /**
   * Zeichnet die Linie ein Stück vor den Stift, damit sie nicht hinterherhinkt. Nicht beim Textmarker: Auf der Vorhersage-Ebene läge
   * er deckend über der Schrift.
   */
  private predict(e: PointerEvent): void {
    this.clearPred();
    const d = this.drawing;
    if (!this.opts.prediction || !d || d.pen === 'textmarker' || !d.builder.points().length) return;
    let target: Pt2 | null = null;
    try {
      const list = e.getPredictedEvents(); // Safari liefert eigene Vorhersagen, wenn es sie kann
      if (list.length) target = this.local(list[list.length - 1]);
    } catch {
      // keine Vorhersage vom Browser
    }
    target ??= extrapolate(d.hist); // sonst aus der Geschwindigkeit der letzten Punkte vorausrechnen
    if (!target) return;
    const pts = d.builder.points();
    const last = pts[pts.length - 1];
    const t = this.toPage(target.x, target.y);
    const { pctx } = this;
    this.setView(pctx);
    let pad: number;
    if (isShape(d.pen)) {
      // Eine Form: Viereck vom letzten Punkt zum vorhergesagten in der Breite des letzten Punkts, ein Kreis am Ende.
      const r = Math.max(last.w, this.pixel()) / 2;
      this.shapePaint(pctx, d.color, { grainy: false });
      pctx.beginPath();
      addQuad(pctx, last, r, t, r);
      addCircle(pctx, t, r);
      pctx.fill('nonzero');
      pad = r + 2 / this.view.s;
    } else {
      const w = this.liveW(d);
      pctx.strokeStyle = hexOf(d.color);
      pctx.lineCap = 'round';
      pctx.lineWidth = w;
      pctx.beginPath();
      pctx.moveTo(last.x, last.y);
      pctx.lineTo(t.x, t.y);
      pctx.stroke();
      pad = w + 2 / this.view.s;
    }
    this.predArea = this.screenBox([Math.min(last.x, t.x), Math.min(last.y, t.y), Math.max(last.x, t.x), Math.max(last.y, t.y)], pad);
    this.predTimer = window.setTimeout(() => this.clearPred(), 40); // der Stift steht still: Vorhersage wieder weg
  }

  private beginDraw(e: PointerEvent): void {
    const pos = this.local(e);
    // Ob der Stift auf freier Seite aufsetzt, fragt die Fläche wie bei jedem weiteren Punkt (siehe `Drawing`, `entersCard`).
    const free = !verdeckt(e.clientX, e.clientY);
    if (this.tool === 'eraser') {
      this.erasing = { id: e.pointerId, mode: this.eraserMode, removed: [], before: this.strokes.slice(), cuts: new Map(), origin: new Map(), last: pos, free };
      this.eraseAt(pos);
      this.eraserCursor(pos);
      return;
    }
    const pen = this.pen;
    const builder = this.newBuilder(pen);
    const color = builder.stroke().color;
    this.drawing = { id: e.pointerId, builder, pen, color, box: emptyBox(), drawn: nothingDrawn(pen), tailArea: null, hist: [], free, halt: null, gerade: null };
    this.liveMischen(pen === 'textmarker');
    this.addSample(e);
    this.liveUpdate();
    if (this.messen) this.startMeter();
  }

  private newBuilder(pen: PenKind): StrokeBuilder {
    return new StrokeBuilder({
      pen,
      color: pen === 'textmarker' ? this.markerColor : this.color,
      widthMm: pen === 'textmarker' ? this.markerWidthMm : this.widthMm,
      // Die Glättung aus den Einstellungen. Die Füllfeder glättet stattdessen mit ihrer Strich-Stabilisierung (aus `fueller` und `pxUnit`).
      sigma: this.opts.sigma,
      t: Date.now(),
      minDist: MIN_DIST_PX / this.view.s, // auf dem Bildschirm immer gleich weit, egal wie weit hineingezoomt ist
      // Nur die Füllfeder liest diese beiden: ihre Regler und wie viele Seiteneinheiten ein Bildschirmpunkt gerade ist.
      fueller: this.fueller,
      pxUnit: 1 / this.view.s,
    });
  }

  /** Liegt der Ort der Seite in einem Rechteck, in dem der Stift nicht schreibt? */
  private inNoInk(p: Pt2): boolean {
    return (this.opts.noInk ?? []).some(([x, y, w, h]) => p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h);
  }

  private addSample(ev: PointerEvent): void {
    const d = this.drawing!;
    // Die Spitze beim Schweben steht wie die Feder beim letzten Strich, auch auf der nächsten Seite.
    lastPenDir = penAngle(ev.tiltX ?? 0, ev.tiltY ?? 0) ?? lastPenDir;
    const pos = this.local(ev);
    const pt = this.toPage(pos.x, pos.y);
    if (this.inNoInk(pt)) {
      this.cutStroke();
      return;
    }
    d.hist.push({ x: pos.x, y: pos.y, t: ev.timeStamp });
    if (d.hist.length > 12) d.hist.shift();
    // Jedes Ereignis mit seiner eigenen Zeit, auch die zusammengefassten: Daraus misst die Füllfeder das Tempo.
    if (d.builder.add(pt.x, pt.y, ev.pressure, ev.tiltX ?? 0, ev.tiltY ?? 0, ev.timeStamp)) growBox(d.box, pt);
    // Halten: Das Warten beginnt erst neu, wenn die Spitze weiter als `haltPx` vom Anker wegkommt, auch mit einem Punkt, den der Strich
    // als zu nah verworfen hat. So zählt leichtes Zittern als Stillhalten. Je Bewegung nur ein Abstand und höchstens eine neue Uhr.
    if (this.geradeAn && !d.gerade && (!d.halt || Math.hypot(pos.x - d.halt.x, pos.y - d.halt.y) > GERADE.haltPx)) {
      d.halt = pos;
      clearTimeout(this.halteUhr);
      this.halteUhr = window.setTimeout(() => this.einrastenNachHalten(d), GERADE.haltMs);
    }
  }

  /**
   * Die Spitze lag `GERADE.haltMs` lang ruhig (`halteUhr`): Ist der Strich bis zu ihr ungefähr gerade (`ungefaehrGerade`), wird er eine
   * Linie vom ersten Punkt, wie der Stift ihn lieferte, bis zur Spitze, eingerastet (`einrasten`) und vor der ersten Karte auf ihrem
   * Weg gekürzt (`bisZurKarte`). Die Spitze ist der letzte Ort des Stifts, auch einer, den der Strich als zu nah verwarf. Die Linie
   * ersetzt den Strich auf der Live-Ebene, die Vorhersage-Ebene wird leer. Nur für den Strich, für den die Uhr lief, und einmal je Strich.
   */
  private einrastenNachHalten(d: Drawing): void {
    if (this.drawing !== d || d.gerade || !this.geradeAn) return;
    const a = d.builder.anfang();
    const h = d.hist[d.hist.length - 1];
    if (!a || !h) return;
    const spitze = this.toPage(h.x, h.y);
    if (!ungefaehrGerade(d.builder.points(), a, spitze)) return;
    d.gerade = { a, e: bisZurKarte(a, einrasten(a, spitze), this.opts.noInk ?? []), s: d.builder.stroke() };
    this.clearPredLayer();
    d.tailArea = null;
    this.liveUpdate();
  }

  /**
   * Nach dem Einrasten: Das Ende der Linie folgt der Spitze, eingerastet und vor der ersten Karte auf ihrem Weg gekürzt wie beim
   * Einrasten. Der Anfang bleibt, und der Strich bekommt keine Punkte mehr.
   */
  private linieNachziehen(d: Drawing, ev: PointerEvent): void {
    const g = d.gerade;
    if (!g) return;
    const pos = this.local(ev);
    g.e = bisZurKarte(g.a, einrasten(g.a, this.toPage(pos.x, pos.y)), this.opts.noInk ?? []);
  }

  /**
   * Der Stift kommt in ein Rechteck ohne Tinte: Der Strich bis hierher ist fertig, und der nächste beginnt, wo der Stift das
   * Rechteck verlässt. Ohne den Schnitt zöge die Linie quer durch das Rechteck von dem Punkt davor zu dem Punkt danach. Das Halten
   * beginnt mit dem nächsten Strich neu.
   */
  private cutStroke(): void {
    const d = this.drawing;
    if (!d || !d.builder.points().length) return;
    this.commitStroke(d);
    d.builder = this.newBuilder(d.pen);
    d.box = emptyBox();
    d.drawn = nothingDrawn(d.pen);
    d.tailArea = null;
    d.hist = [];
    d.halt = null;
    this.clearLive(true);
    this.clearPredLayer();
  }

  /**
   * Der Strich wird Teil der Seite, und die Seite meldet die Änderung sofort, danach den Strich (`onStrokeDone`). Ein Gekritzel eines
   * Schreibstifts über Geschriebenem löscht es stattdessen, mit dem Textmarker bleibt es eine Markierung. Gespeichert wird der fertige
   * Strich, bei der Füllfeder mit beiden spitzen Enden. `tUp` ist die Zeit des Abhebens, falls bekannt: Bis dahin klingt bei der
   * Füllfeder das Tempo ab. Der Strich kommt gleich in der Genauigkeit der Datei auf die Seite (`storedForm`): Was nach dem Abheben zu
   * sehen ist, ist genau das, was nach dem Neuladen zu sehen ist. Schrift kommt obendrauf auf die Grundebene. Ein Textmarker gehört
   * unter die Schrift, auch unter die, die schon da ist: Für ihn entsteht die Grundebene neu (`render`). Ist der Strich eingerastet
   * (`gerade`), kommt statt seiner die Linie auf die Seite (`linie`), und sie ist nie ein Gekritzel.
   */
  private commitStroke(d: Drawing, tUp?: number): void {
    const g = d.gerade;
    const s = storedForm(g ? linie(g.s, g.a, g.e) : d.builder.finish(tUp));
    if (!s.pts.length) return;
    if (!g && this.scribble && istSchrift(s) && this.eraseByScribble(s)) return;
    this.strokes.push(s);
    if (istSchrift(s)) {
      this.setView(this.bctx);
      this.drawStroke(this.bctx, s);
    } else this.render();
    this.history.push({ type: 'add', stroke: s });
    this.changed();
    this.opts.onStrokeDone?.(s);
  }

  /**
   * Ist `s` ein Gekritzel über Strichen, verschwinden sie, und das Gekritzel kommt nicht auf die Seite. Rückgängig holt sie
   * in einem Schritt zurück. Wahr, wenn gelöscht wurde. Ein Gekritzel über leerem Papier bleibt ein Strich.
   */
  private eraseByScribble(s: Stroke): boolean {
    if (!isScribble(s.pts, Date.now() - s.t)) return false;
    const targets = scribbleTargets(s, this.strokes);
    if (!targets.length) return false;
    const before = this.strokes.slice();
    takeOutIds(this.strokes, new Set(targets));
    this.history.push({ type: 'swap', before, after: this.strokes.slice() });
    this.render();
    this.flash(boundsOf(s).box);
    this.changed();
    return true;
  }

  /**
   * Ein heller Kreis für 300 ms dort, wo das Gekritzel gelöscht hat: So sieht man, dass es kein Strich war. Er ist ein eigenes
   * Element über der Fläche, nicht auf einer Zeichenebene: So löscht sein Verschwinden nichts, was inzwischen dort gezeichnet wurde.
   */
  private flash(b: Box): void {
    clearTimeout(this.flashTimer);
    this.flashEl?.remove();
    const [x0, y0, x1, y1] = this.screenBox(b, 4 / this.view.s);
    const d = Math.max(x1 - x0, y1 - y0);
    const el = document.createElement('div');
    el.className = 'kritzel-hinweis';
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, {
      position: 'absolute',
      left: `${(x0 + x1 - d) / 2}px`,
      top: `${(y0 + y1 - d) / 2}px`,
      width: `${d}px`,
      height: `${d}px`,
      borderRadius: '50%',
      background: 'rgba(44, 90, 138, 0.15)',
      pointerEvents: 'none',
    });
    this.el.append(el);
    this.flashEl = el;
    this.flashTimer = window.setTimeout(() => {
      el.remove();
      if (this.flashEl === el) this.flashEl = null;
    }, 300);
  }

  /**
   * Der Stift hebt ab (zur Zeit `tUp`, falls bekannt), oder der Strich wird abgebrochen (`commit` falsch). Die Live-Ebene ist danach
   * leer und mischt sich nicht mehr mit der Seite (`liveMischen`). Die Uhr des Haltens (`halteUhr`) läuft nicht weiter.
   */
  private finishDraw(commit: boolean, tUp?: number): void {
    clearTimeout(this.halteUhr);
    const d = this.drawing;
    this.drawing = null;
    this.stopMeter();
    this.clearLive(true);
    this.clearPredLayer();
    this.liveMischen(false);
    if (d && commit) this.commitStroke(d, tUp);
  }

  /** Schaltet die Messung ein oder aus (Bilder, Arbeit und Punkte je Bewegung). Wird sie während eines Strichs ausgeschaltet, endet die Zählung. */
  setMessen(an: boolean): void {
    this.messen = an;
    if (!an) this.stopMeter();
  }

  /** Zählt Bilder, solange der Stift schreibt. */
  private startMeter(): void {
    cancelAnimationFrame(this.meterRaf);
    this.meter.pause();
    const tick = (now: number) => {
      this.meter.frame(now);
      this.meterRaf = requestAnimationFrame(tick);
    };
    this.meterRaf = requestAnimationFrame(tick);
  }

  private stopMeter(): void {
    cancelAnimationFrame(this.meterRaf);
    this.meterRaf = 0;
  }

  /** Für Tests: Stiftbewegungen und die meisten Punkte, die eine Bewegung gezeichnet hat. */
  liveStats(): { events: number; ptsMax: number } {
    return { events: this.liveEvents, ptsMax: this.livePtsMax };
  }

  /** Für Tests: wie oft die Grundebene die Seite mit ihren Strichen gezeichnet hat (nicht das Bild, das eine volle Seite beim Zoomen zeigt). */
  grundBilder(): number {
    return this.grundBilderZahl;
  }

  // ---------- Radierer (ganze Striche) ----------

  /** Radiert an einem Ort (Bildschirmpunkte) im Umkreis des Radierers: ganze Striche oder nur das Stück unter dem Kreis. */
  private eraseAt(at: Pt2): void {
    const er = this.erasing;
    if (!er) return;
    const p = this.toPage(at.x, at.y);
    const r = this.eraserPx / this.view.s;
    const hits = hitIndexes(this.strokes, p, r, this.pixel());
    if (!hits.length) return;
    if (er.mode === 'strich') er.removed.push(...takeOut(this.strokes, hits));
    else {
      // Die höchsten zuerst: So bleiben die Stellen der übrigen gültig, auch wenn ein Strich in mehrere Stücke zerfällt.
      const minW = this.pixel();
      for (const i of hits) {
        const s = this.strokes[i];
        // Mindestens einen Bildpunkt breit gezeichnet, also trifft der Kreis ihn auch so breit (wie beim ganzen Strich).
        const cut = cutStroke(s, p, r + Math.max(0, minW - s.w) / 2, () => newStrokeId(s.t));
        if (!cut) continue;
        // Wie ein fertiger Strich gleich in der Genauigkeit der Datei: Die neuen Punkte am Schnitt sähen sonst nach dem Neuladen anders aus.
        const pieces = cut.map(storedForm);
        const orig = er.origin.get(s.id) ?? s.id;
        for (const piece of pieces) er.origin.set(piece.id, orig);
        const kept = (er.cuts.get(orig) ?? [s]).flatMap((x) => (x.id === s.id ? pieces : [x]));
        er.cuts.set(orig, kept);
        this.strokes.splice(i, 1, ...pieces);
      }
    }
    this.scheduleRender();
  }

  /** Radiert entlang einer Strecke in kleinen Schritten, damit kein Strich zwischen zwei Messpunkten durchrutscht. */
  private erasePath(from: Pt2, to: Pt2): void {
    for (const at of pointsAlong(from, to, Math.min(ERASER_STEP_PX, this.eraserPx / 2))) this.eraseAt(at);
  }

  private eraserCursor(p: Pt2): void {
    this.clearLive(false);
    const ctx = this.lctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.beginPath();
    ctx.arc(p.x, p.y, this.eraserPx, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(44, 90, 138, 0.12)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(44, 90, 138, 0.9)';
    ctx.stroke();
    const m = this.eraserPx + 2;
    this.liveArea = [p.x - m, p.y - m, p.x + m, p.y + m];
  }

  private finishErase(): void {
    const er = this.erasing;
    this.erasing = null;
    this.clearLive(true);
    if (!er) return;
    if (er.mode === 'stueck') {
      if (!er.cuts.size) return;
      this.history.push({ type: 'swap', before: er.before, after: this.strokes.slice() });
    } else {
      if (!er.removed.length) return;
      this.history.push({ type: 'erase', removed: er.removed });
    }
    this.changed();
  }

  // ---------- Lasso ----------

  /**
   * Der Stift setzt mit dem Lasso auf. Am Griff der Auswahl oder in ihrem Rahmen beginnt ein Zug (Größe, Verschieben). Sonst endet die
   * Auswahl, und der Stift zieht eine neue Schlinge. Bleibt sie ein Tipp, öffnet er das Menü „Einfügen“, wenn beim Aufsetzen weder eine
   * Auswahl noch das Menü da war (`einfuegenWarOffen`, `onDown` hat es schon geschlossen).
   */
  private lassoAufsetzen(e: PointerEvent, einfuegenWarOffen: boolean): void {
    const at = this.local(e);
    const treffer = this.trifftAuswahl(at);
    if (treffer) {
      this.zugBeginnen(e, treffer, null);
      return;
    }
    const einfuegen = !this.auswahl && !einfuegenWarOffen;
    this.auswahlEnde();
    this.schlinge = { id: e.pointerId, punkte: [this.toPage(at.x, at.y)], start: at, weit: 0, einfuegen };
    this.zeichneLasso();
  }

  /** Die Schlinge kommt an einen Ort der Fläche (Bildschirmpunkte): ein neuer Punkt, wenn er weit genug vom vorigen liegt. */
  private schlingeWeiter(sl: Schlinge, at: Pt2): void {
    sl.weit = Math.max(sl.weit, Math.hypot(at.x - sl.start.x, at.y - sl.start.y));
    const p = this.toPage(at.x, at.y);
    const last = sl.punkte[sl.punkte.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) * this.view.s >= SCHLINGE_SCHRITT_PX) sl.punkte.push(p);
  }

  /**
   * Der Stift hebt ab (`at`, Bildschirmpunkte). Blieb er unter `TAP_SLOP_PX`, war es ein Tipp: Wo er aufsetzte, öffnet das Menü
   * „Einfügen“, wenn die Schlinge das sagt (`einfuegen`), sonst geschieht nichts. Sonst schließt sich die Schlinge, und ausgewählt ist,
   * was größtenteils in ihr liegt (`auswahlIn`). Liegt nichts darin, gibt es keine Auswahl.
   */
  private schlingeFertig(at: Pt2): void {
    const sl = this.schlinge;
    if (!sl) return;
    this.schlingeWeiter(sl, at);
    this.schlinge = null;
    const tipp = sl.weit < TAP_SLOP_PX;
    const ids = tipp ? [] : auswahlIn(this.strokes, sl.punkte);
    if (ids.length) this.auswahlSetzen(ids);
    this.zeichneLasso();
    if (tipp && sl.einfuegen) this.einfuegenOeffnen(sl.punkte[0]);
  }

  /** Eine Schlinge im Gang verschwindet, ohne etwas auszuwählen (anderes Werkzeug, gesperrt, Seite verlassen, abgebrochen). */
  private schlingeVerwerfen(): void {
    if (!this.schlinge) return;
    this.schlinge = null;
    this.zeichneLasso();
  }

  // Der Rahmen der Maus am Firmen-PC (`rahmen`): Er ersetzt die Schlinge, mit derselben Auswahl, und ändert nie etwas an der Seite.

  /** Zieht die Maus hier Rahmen, statt die Seite zu verschieben? Nur mit `rahmen` und nur, solange die Seite nur zum Ansehen ist. */
  private get mitRahmen(): boolean {
    return this.opts.rahmen === true && this.readOnly;
  }

  /** Der Mauszeiger über der Fläche: das Fadenkreuz, wo die Maus Rahmen zieht (`mitRahmen`), sonst die Hand, die die Seite verschiebt. */
  private get mauszeiger(): string {
    return this.mitRahmen ? 'crosshair' : 'grab';
  }

  /**
   * Die Maus setzt mit der linken Taste auf, und sie zieht hier Rahmen (`mitRahmen`). Ob sie klickt oder zieht, zeigt erst ihr Weg. Für
   * einen Klick ohne Auswahl, der ein Tipp ist wie bisher, merkt sich die Fläche ihr Aufsetzen wie das eines Fingers.
   */
  private mausrahmenAufsetzen(e: PointerEvent): void {
    this.capture(e);
    if (!this.touches.size) this.forgetTaps();
    this.logFinger(e, 'down');
    const at = this.local(e);
    const alt = this.mausrahmen; // sein Loslassen kam nie an
    this.mausrahmen = { id: e.pointerId, start: this.toPage(at.x, at.y), auf: at, jetzt: at, weit: 0, nachbar: this.neighborAt(at) !== null };
    if (alt) this.zeichneLasso();
  }

  /**
   * Die Maus des Rahmens ist bei `at` (Bildschirmpunkte). Ab `TAP_SLOP_PX` vom Aufsetzpunkt ist es kein Klick mehr: Der Rahmen steht da,
   * und eine Auswahl von vorher endet. Setzte sie auf einem Nachbarn auf, geschieht nichts.
   */
  private mausrahmenWeiter(r: Mausrahmen, at: Pt2): void {
    r.jetzt = at;
    r.weit = Math.max(r.weit, Math.hypot(at.x - r.auf.x, at.y - r.auf.y));
    if (r.nachbar || r.weit < TAP_SLOP_PX) return;
    this.lassoEbeneAnlegen();
    this.auswahlEnde();
    this.zeichneLasso();
  }

  /**
   * Die Maus des Rahmens lässt bei `e` los. Hat sie gezogen, ist ausgewählt, was größtenteils im Rahmen liegt (auf einem Nachbarn bleibt
   * alles, wie es war). Ein Klick gilt, wenn es eine Auswahl gibt, nur ihr: In ihrem Rahmen lässt er sie stehen, daneben beendet er sie.
   * Ohne Auswahl ist er ein Tipp wie bisher (`isFingerTap`).
   */
  private mausrahmenFertig(r: Mausrahmen, e: PointerEvent): void {
    this.logFinger(e, 'up');
    this.mausrahmenWeiter(r, this.local(e));
    this.mausrahmen = null;
    if (r.weit < TAP_SLOP_PX) {
      if (this.auswahl) {
        if (!this.imRahmenDerAuswahl(r.auf)) this.auswahlEnde();
      } else if (isFingerTap(this.tapLog)) this.tapAt(this.tapLog[0]);
    } else if (!r.nachbar) {
      const ecke = this.toPage(r.jetzt.x, r.jetzt.y);
      const ids = auswahlIn(this.strokes, [r.start, { x: ecke.x, y: r.start.y }, ecke, { x: r.start.x, y: ecke.y }]);
      if (ids.length) this.auswahlSetzen(ids);
      else this.zeichneLasso();
    }
    if (!this.touches.size) this.forgetTaps();
  }

  /**
   * Bricht das System die Maus ab oder kam ihr Loslassen nie an, verschwindet der Rahmen, ohne etwas auszuwählen. Ein Klick war es dann
   * auch nicht, und eine Auswahl, die noch steht, bleibt, wie sie war.
   */
  private mausrahmenVerwerfen(): void {
    if (!this.mausrahmen) return;
    this.mausrahmen = null;
    if (!this.touches.size) this.forgetTaps();
    this.zeichneLasso();
  }

  /** Der Rahmen, den die Maus gerade zieht, auf dem Bildschirm (Punkte in der Fläche), solange er zu sehen ist, sonst `null`. */
  private mausrahmenBox(): Box | null {
    const r = this.mausrahmen;
    if (!r || r.nachbar || r.weit < TAP_SLOP_PX) return null;
    const { s, x, y } = this.view;
    const ax = r.start.x * s + x;
    const ay = r.start.y * s + y;
    return [Math.min(ax, r.jetzt.x), Math.min(ay, r.jetzt.y), Math.max(ax, r.jetzt.x), Math.max(ay, r.jetzt.y)];
  }

  /** Liegt ein Ort der Fläche (Bildschirmpunkte) im Rahmen der Auswahl oder bis `RAHMEN_TREFFER_PX` daneben? Ohne Auswahl nie. */
  private imRahmenDerAuswahl(at: Pt2): boolean {
    const a = this.auswahl;
    if (!a) return false;
    const [x0, y0, x1, y1] = this.rahmen(a.box);
    const m = RAHMEN_TREFFER_PX;
    return at.x >= x0 - m && at.x <= x1 + m && at.y >= y0 - m && at.y <= y1 + m;
  }

  /** Die Auswahl sind diese Striche (Ids in der Reihenfolge der Seite, mindestens einer). Gemeldet mit ihrem Rahmen. */
  private auswahlSetzen(ids: string[]): void {
    const dabei = new Set(ids);
    const box = auswahlBox(this.strokes.filter((s) => dabei.has(s.id)));
    this.auswahl = { ids, box };
    this.zeichneLasso();
    this.opts.onAuswahl?.({ box: [...box], zug: false });
  }

  /** Der Rahmen der Auswahl auf dem Bildschirm (Punkte in der Fläche): `RAHMEN_PX` außerhalb ihrer Striche. */
  private rahmen(box: Box): Box {
    return this.screenBox(box, RAHMEN_PX / this.view.s);
  }

  /**
   * Was ein Ort der Fläche (Bildschirmpunkte) von der Auswahl trifft: ihren Griff (bis `GRIFF_TREFFER_PX` um seine Mitte) oder ihren
   * Rahmen (darin oder bis `RAHMEN_TREFFER_PX` daneben). Der Griff gewinnt. `null` ohne Treffer oder ohne Auswahl.
   */
  private trifftAuswahl(at: Pt2): 'griff' | 'rahmen' | null {
    const a = this.auswahl;
    if (!a) return null;
    const [, , x1, y1] = this.rahmen(a.box);
    if (Math.hypot(at.x - x1, at.y - y1) <= GRIFF_TREFFER_PX) return 'griff';
    return this.imRahmenDerAuswahl(at) ? 'rahmen' : null;
  }

  /**
   * Ein Finger setzt auf, den das Tor annimmt. Liegt sonst nichts auf und trifft er Griff oder Rahmen der Auswahl, zieht er sie und
   * bewegt die Seite nicht: wahr. Seine Ereignisse zählen trotzdem für den Zwei-Finger-Tipp, falls noch ein Finger dazukommt. Wo nur
   * angesehen wird (die Auswahl des Rahmens am Firmen-PC), zieht er sie nie, er verschiebt die Seite.
   */
  private fingerAufsetzen(e: PointerEvent): boolean {
    this.zweiterFinger();
    if (this.touches.size || this.zug || this.readOnly) return false;
    const treffer = this.trifftAuswahl(this.local(e));
    if (!treffer) return false;
    this.forgetTaps();
    this.logFinger(e, 'down');
    this.zugBeginnen(e, treffer, this.filter.mark(e.timeStamp));
    return true;
  }

  /**
   * Zieht ein Finger die Auswahl, ist jeder weitere Finger der zweite: Die Auswahl springt an den Anfang des Zugs zurück, und der erste
   * Finger gehört von hier an zu denen, die die Seite verschieben und zoomen.
   */
  private zweiterFinger(): void {
    const z = this.zug;
    if (!z?.mark) return;
    this.zugZurueck();
    this.touches.set(z.id, z.jetzt);
  }

  /**
   * Ein Zug beginnt: am Griff die Größe, im Rahmen das Verschieben, mit `mark` beim Finger (beim Stift `null`). Das Bild der Auswahl
   * entsteht gleich hier, einmal. Bewegt wird erst ab `TAP_SLOP_PX` (`zugWeiter`).
   */
  private zugBeginnen(e: PointerEvent, treffer: 'griff' | 'rahmen', mark: TouchMark | null): void {
    const a = this.auswahl;
    if (!a) return;
    const jetzt = this.local(e);
    const art = treffer === 'griff' ? 'groesse' : 'schieben';
    this.zug = { art, id: e.pointerId, mark, start: this.toPage(jetzt.x, jetzt.y), jetzt, umbau: KEIN_UMBAU, bewegt: false, bild: this.zugBildMalen(a) };
  }

  /**
   * Der Zeiger des Zugs ist bei `at` (Bildschirmpunkte). Erst `TAP_SLOP_PX` vom Aufsetzpunkt bewegt er die Auswahl, dann mit dem ganzen
   * Weg seit dem Aufsetzen: Beim ersten Mal zeichnet die Grundebene die Seite ohne sie, danach zieht nur ihr Bild auf der Ebene des
   * Lassos mit. Setzte der Stift auf, seit ein Finger zieht (auch auf einem Knopf über der Fläche), war der Finger die Hand: Die Auswahl
   * springt zurück.
   */
  private zugWeiter(z: Zug, at: Pt2): void {
    const a = this.auswahl;
    if (!a) return;
    if (z.mark && this.filter.penSince(z.mark)) {
      this.zugZurueck();
      return;
    }
    z.jetzt = at;
    const p = this.toPage(at.x, at.y);
    if (!z.bewegt && Math.hypot(p.x - z.start.x, p.y - z.start.y) * this.view.s < TAP_SLOP_PX) return;
    z.umbau = this.zugUmbau(z, a.box, p);
    if (z.bewegt) this.zeichneLasso();
    else {
      z.bewegt = true;
      this.render();
    }
    this.opts.onAuswahl?.({ box: umbauBox(a.box, z.umbau), zug: true });
  }

  /**
   * Der Umbau der Auswahl mit dem Rahmen `box`, wenn der Zeiger des Zugs bei `p` ist (Seiteneinheiten). Verschieben: um den Weg seit
   * dem Aufsetzen, so weit die Seite reicht. Größe: Abstand der oberen linken Ecke der Auswahl zum Zeiger jetzt, geteilt durch den zum
   * Aufsetzpunkt; die Ecke bleibt stehen.
   */
  private zugUmbau(z: Zug, box: Box, p: Pt2): Umbau {
    if (z.art === 'schieben') {
      const { dx, dy } = klemmeVersatz(box, p.x - z.start.x, p.y - z.start.y);
      return { ...KEIN_UMBAU, dx, dy };
    }
    const [ox, oy] = box;
    const vorher = Math.hypot(z.start.x - ox, z.start.y - oy);
    const k = vorher > 0 ? Math.hypot(p.x - ox, p.y - oy) / vorher : 1;
    return { dx: 0, dy: 0, k: klemmeFaktor(box, k), ox, oy };
  }

  /**
   * Der Zeiger des Zugs hebt bei `at` ab. Kam er nie `TAP_SLOP_PX` weit oder ändert der Umbau nichts, war es ein Tipp ohne Wirkung. Sonst
   * werden die Striche der Auswahl neue Striche (`umbauen`: die Zeit bleibt, solange ein Strich in seinem Feld bleibt), jeder an der
   * Stelle seines alten, in einem Schritt für Rückgängig. Läge einer unter einer Karte, springt die Auswahl an den Anfang zurück, mit
   * Hinweis.
   */
  private zugLoslassen(z: Zug, at: Pt2): void {
    // Am Firmen-PC wird nur angesehen, ein Zug dort baut nie um. Er endet trotzdem, sonst zeigte die Grundebene die Seite weiter ohne
    // die Auswahl.
    if (this.readOnly) {
      this.zugZurueck();
      return;
    }
    this.zugWeiter(z, at);
    const a = this.auswahl;
    if (this.zug !== z || !a) return; // schon zurückgesprungen
    const u = z.umbau;
    if (keinUmbau(u)) {
      this.zugZurueck();
      return;
    }
    const dabei = new Set(a.ids);
    const alt = this.strokes.filter((s) => dabei.has(s.id));
    const neu = umbauen(alt, { umbau: u, felder: this.felder, jetzt: Date.now() });
    if (!freiVonKarten(neu.striche, this.opts.noInk ?? [])) {
      this.zugZurueck();
      this.opts.onHinweis?.(LASSO_HINWEIS.karte);
      return;
    }
    this.zugLoesen();
    this.auswahlErsetzen(a, alt, neu, u);
  }

  /** Ein Zug endet ohne Wirkung, ohne Schritt und ohne Hinweis: Die Auswahl steht wieder, wo er begann. */
  private zugZurueck(): void {
    const a = this.auswahl;
    if (!this.zugLoesen()) return;
    this.render();
    if (a) this.opts.onAuswahl?.({ box: [...a.box], zug: false });
  }

  /** Der Zug ist vorbei, sein Bild gibt den Speicher frei. Wahr, wenn er bewegt war: Dann zeigt die Grundebene die Seite ohne die Auswahl. */
  private zugLoesen(): boolean {
    const z = this.zug;
    if (!z) return false;
    this.zug = null;
    this.zugBild.width = 0;
    this.zugBild.height = 0;
    return z.bewegt;
  }

  /**
   * Zeichnet die Striche der Auswahl einmal in `zugBild`, wie sie jetzt auf dem Bildschirm stehen, nur den Teil, der zu sehen ist: erst
   * ihre Markierungen, dann ihre Schrift (`markerZuerst`). Gibt das Rechteck der Seite zurück, das das Bild zeigt, `null`, wenn nichts
   * von der Auswahl zu sehen ist.
   */
  private zugBildMalen(a: { ids: string[]; box: Box }): Box | null {
    const { dpr, view } = this;
    // Zwei Punkte Rand: Kein Strich ist dünner als ein Bildpunkt, und die Kanten werden geglättet.
    const [x0, y0, x1, y1] = this.screenBox(a.box, 2 / view.s);
    const links = Math.max(0, Math.floor(x0 * dpr));
    const oben = Math.max(0, Math.floor(y0 * dpr));
    const rechts = Math.min(this.base.width, Math.ceil(x1 * dpr));
    const unten = Math.min(this.base.height, Math.ceil(y1 * dpr));
    if (rechts <= links || unten <= oben) return null;
    const bild = this.zugBild;
    bild.width = rechts - links;
    bild.height = unten - oben;
    const ctx = context(bild);
    ctx.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.x - links, dpr * view.y - oben);
    const dabei = new Set(a.ids);
    for (const s of markerZuerst(this.strokes.filter((x) => dabei.has(x.id)))) this.drawStroke(ctx, s);
    const lo = this.toPage(links / dpr, oben / dpr);
    const hi = this.toPage(rechts / dpr, unten / dpr);
    return [lo.x, lo.y, hi.x, hi.y];
  }

  /** Das Bild der Auswahl (`zugBild`) nach dem Umbau des Zugs auf der Ebene `ctx`. */
  private zeichneZugBild(ctx: CanvasRenderingContext2D, z: Zug): void {
    const r = z.bild;
    if (!r) return;
    const { k, ox, oy, dx, dy } = z.umbau;
    this.setView(ctx);
    ctx.transform(k, 0, 0, k, ox - ox * k + dx, oy - oy * k + dy);
    ctx.drawImage(this.zugBild, r[0], r[1], r[2] - r[0], r[3] - r[1]);
  }

  /** Die Striche für die Grundebene: während eines Zugs ohne die der Auswahl, ihr Bild zieht dann auf der Ebene des Lassos mit. */
  private grundStriche(): readonly Stroke[] {
    const { zug: z, auswahl: a } = this;
    if (!z?.bewegt || !a) return this.strokes;
    const dabei = new Set(a.ids);
    return this.strokes.filter((s) => !dabei.has(s.id));
  }

  /**
   * Setzt die umgebauten Striche (`striche`, je zu einem Strich aus `alt`) an die Stellen ihrer alten, in einem Schritt für Rückgängig.
   * Ihre bestätigten Wörter kommen mit den neuen Ids dazu. Die Auswahl `a` bleibt, mit den neuen Ids. Gemeldet mit `onUmzug` (nach
   * `umbau`) vor `onChange`. Bestätigungen und Meldung gelten für die ganze Auswahl: Ein Strich, der gleich blieb (umgefärbt, er hatte
   * die Farbe aber schon), zeigt auf sich selbst. So geht ein Wort oder eine Zeile ganz mit, auch wenn nur ein Teil neu ist. Bleibt
   * jeder Strich an seinem Ort (Umfärben), gilt das für die Bestätigungen auch über die Auswahl hinaus: Ein Wort, von dem nur ein Teil
   * ausgewählt war, bleibt dasselbe Wort und bleibt bestätigt (`bestaetigungenUmfaerben`).
   */
  private auswahlErsetzen(a: { ids: string[] }, alt: readonly Stroke[], { striche, ids }: { striche: Stroke[]; ids: Map<string, string> }, umbau: Umbau): void {
    const neu = new Map(alt.map((s, i) => [s.id, striche[i]]));
    const before = this.strokes.slice();
    this.strokes.forEach((s, i) => {
      const n = neu.get(s.id);
      if (n) this.strokes[i] = n;
    });
    const alle = new Map(a.ids.map((id) => [id, ids.get(id) ?? id]));
    // Nur Wörter mit einem neuen Strich bekommen eine Bestätigung dazu: Die übrigen stehen schon so in der Liste.
    const dazu = keinUmbau(umbau)
      ? bestaetigungenUmfaerben(this.bestaetigt, ids, before)
      : bestaetigungenUmziehen(this.bestaetigt.filter((b) => b.striche.some((id) => ids.has(id))), alle);
    // Woher die Striche mit neuer Zeit kommen (in ein anderes Feld gezogen): Alte Schrift bleibt so beim Mitlesen gesperrt.
    this.lassoSchritt(before, dazu, [...alle.values()], { ids: alle, umbau, herkunft: herkunftVon(alt, striche, this.opts.pfad ?? '') });
  }

  /**
   * Schließt eine Aktion des Lassos ab, die die Striche der Seite geändert hat (`before` ist ihre Liste davor): ein Schritt `swap` für
   * Rückgängig. Die bestätigten Wörter `dazu` kommen zu denen der Seite, die alten bleiben für Rückgängig stehen (in die Datei kommen nur
   * die, deren Striche alle da sind). Die Auswahl sind die Striche `ids`. Mit `umzug` gemeldet (`onUmzug`) vor `onChange`.
   */
  private lassoSchritt(before: Stroke[], dazu: readonly Bestaetigung[], ids: string[], umzug: Umzug): void {
    this.history.push({ type: 'swap', before, after: this.strokes.slice() });
    this.bestaetigt.push(...dazu);
    this.auswahlSetzen(ids);
    this.render();
    this.opts.onUmzug?.(umzug);
    this.changed();
  }

  /** Das Menü „Einfügen“ öffnet an diesem Ort der Seite (Seiteneinheiten). */
  private einfuegenOeffnen(at: Pt2): void {
    this.einfuegenOffen = true;
    this.opts.onEinfuegenOrt?.({ x: at.x, y: at.y });
  }

  /** Das Menü „Einfügen“ schließt, wenn es offen ist. Wahr, wenn es offen war. */
  private einfuegenSchliessen(): boolean {
    if (!this.einfuegenOffen) return false;
    this.einfuegenOffen = false;
    this.opts.onEinfuegenOrt?.(null);
    return true;
  }

  /**
   * Die Ebene des Lassos neu nach der Ansicht: die Schlinge, die der Stift gerade zieht, der Rahmen, den die Maus gerade zieht
   * (`rahmen`), und der Rahmen der Auswahl mit dem Griff an seiner unteren rechten Ecke (nicht mit `rahmen`), während eines Zugs dazu
   * das Bild der Auswahl, beide nach seinem Umbau. Ohne Ebene (das Lasso war hier nie gewählt) gibt es nichts zu zeichnen, und eine
   * leere Ebene bleibt, wie sie ist.
   */
  private zeichneLasso(): void {
    const ebene = this.lassoEbene;
    const { schlinge: sl, auswahl: a } = this;
    const mr = this.mausrahmenBox();
    if (!ebene || this.destroyed || (!this.lassoBelegt && !sl && !a && !mr)) return;
    const { canvas, ctx } = ebene;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    this.lassoBelegt = sl !== null || a !== null || mr !== null;
    if (!this.lassoBelegt) return;
    const z = this.zug?.bewegt ? this.zug : null;
    if (z) this.zeichneZugBild(ctx, z);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.lineWidth = LASSO_LINIE_PX;
    ctx.strokeStyle = LASSO_FARBE;
    ctx.setLineDash(LASSO_STRICHE_PX);
    if (sl) {
      const { s, x, y } = this.view;
      ctx.beginPath();
      for (const p of sl.punkte) ctx.lineTo(p.x * s + x, p.y * s + y);
      ctx.stroke();
    }
    if (mr) ctx.strokeRect(mr[0], mr[1], mr[2] - mr[0], mr[3] - mr[1]);
    if (a) {
      const [x0, y0, x1, y1] = this.rahmen(z ? umbauBox(a.box, z.umbau) : a.box);
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      if (this.mitRahmen) return; // am Firmen-PC ändert nichts die Größe der Auswahl: kein Griff
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(x1, y1, GRIFF_RADIUS_PX, 0, Math.PI * 2);
      ctx.fillStyle = LASSO_FARBE;
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
  }

  // ---------- Ansicht und Gesten ----------

  private zoomLimits(): ZoomLimits {
    return { min: this.fit * MIN_ZOOM, max: this.fit * MAX_ZOOM };
  }

  /** Hält die Ansicht in ihren Grenzen. Mit Nachbarn reicht sie bis in sie hinein (siehe `chainSpan`). */
  private clampView(): void {
    this.view = clampView(this.view, { w: this.vw, h: this.vh }, { w: PAGE_W, h: PAGE_H }, chainSpan(this.present()));
  }

  /** Welche Nachbarn da sind. */
  private present(): Present {
    return { above: this.neighbors.above !== null, below: this.neighbors.below !== null };
  }

  /** Welcher Nachbar die Mitte des Bildschirms bedeckt (`settledSide`), `null` auf der Seite selbst und ohne Nachbarn. */
  private middleSide(): Side | null {
    return settledSide(this.view, { w: this.vw, h: this.vh }, this.present());
  }

  /** Der Nachbar an einem Ort der Fläche (Bildschirmpunkte), auch im Spalt vor ihm (`sideAt`). Auf der Seite selbst `null`. */
  private neighborAt(at: Pt2): Side | null {
    return sideAt(this.toPage(at.x, at.y).y, this.present());
  }

  /** Macht den Nachbarn `side` zur offenen Seite (siehe `onNeighbor`), mit der Ansicht, wie sie jetzt ist. */
  private openNeighbor(side: Side): void {
    this.opts.onNeighbor?.(side, { ...this.view });
  }

  /** Eine Geste beginnt oder die Zahl der Finger ändert sich: Ab jetzt zählt, was die Finger von hier aus tun. */
  private rebaseGesture(): void {
    const g = (this.gesture ??= {
      revert: { ...this.view },
      ref: this.view,
      from: [],
      moved: false,
      snapView: null,
      middleFrom: this.middleSide(),
    });
    g.ref = { ...this.view };
    g.from = [...this.touches.values()].map((p) => ({ ...p }));
  }

  private moveGesture(): void {
    const g = this.gesture;
    const next = g && gestureView(g.ref, g.from, [...this.touches.values()], this.zoomLimits(), g.moved);
    if (!g || !next) return;
    this.startMoving(g);
    this.view = next;
    this.clampView();
    this.scheduleRender();
  }

  /**
   * Auf einer vollen Seite würde jedes Bild alle Striche neu zeichnen: Dann zeigt die Geste nur ein Bild der Grundebene. Die
   * Striche der Nachbarn zählen mit, auch sie zeichnet jedes Bild neu.
   */
  private startMoving(g: Gesture): void {
    if (g.moved) return;
    g.moved = true;
    let points = 0;
    for (const list of [this.strokes, ...SIDES.map((side) => this.neighbors[side]?.strokes ?? [])]) {
      for (const s of list) points += s.pts.length;
    }
    if (points <= HEAVY_POINTS) return;
    this.snap.width = this.base.width;
    this.snap.height = this.base.height;
    context(this.snap).drawImage(this.base, 0, 0);
    g.snapView = { ...this.view };
  }

  /**
   * Alle Finger sind weg. Mit `revert` gilt die Ansicht von vor der Geste: Der Stift kam, das war die Hand. Sonst wird nach einem
   * Zug die Nachbarseite gemeldet, die jetzt die Mitte des Bildschirms bedeckt (`onNeighbor`), wenn die Mitte erst in diesem Zug
   * in sie hineinkam (`enteredSide`). Gibt zurück, ob das geschah.
   */
  private endGesture(revert: boolean): boolean {
    const g = this.gesture;
    if (!g) return false;
    this.gesture = null;
    if (revert && g.moved) this.view = g.revert;
    this.snap.width = 0;
    this.snap.height = 0;
    if (!g.moved) return false;
    this.render();
    const side = revert ? null : enteredSide(g.middleFrom, this.view, { w: this.vw, h: this.vh }, this.present());
    if (!side || !this.opts.onNeighbor) return false;
    this.openNeighbor(side);
    return true;
  }

  // ---------- Spitze beim Schweben ----------

  /**
   * Der Stift schwebt über der Seite, ohne sie zu berühren. Mit der Füllfeder auf einer Seite, die man beschreiben kann, zeigt
   * die Spitze, wo er aufsetzen würde: die Form der Feder bei mittlerem Druck (`nibShape`), gedreht wie beim letzten Strich.
   * Über einem Nachbarn und dem Spalt davor schreibt er nicht (er öffnet ihn), dort steht keine Spitze.
   */
  private hover(e: PointerEvent): void {
    if (this.readOnly || this.tool !== 'pen' || this.pen !== 'fueller' || this.drawing) {
      this.hideTip();
      return;
    }
    // Ob er über einem Nachbarn schwebt, sagt die Lage der Fläche, wie sie zuletzt gemessen war: Auch dafür wird nicht bei jeder
    // Meldung neu gemessen.
    if (this.neighborAt(this.local(e))) {
      this.hideTip();
      return;
    }
    // Wo die Fläche liegt, wird nur gemessen, wenn noch keine Spitze steht (erstes Schweben, nach dem Verlassen, nach einer
    // Pause), sonst wie immer bei Größe, Rad und Aufsetzen. Jedes Messen erzwingt ein Layout, und der Stift meldet sich oft.
    if (!this.tipEl) this.refreshRect();
    this.showTip(this.local(e));
  }

  /**
   * Stellt die Spitze mit ihrer Mitte auf `at` (Bildschirmpunkte in der Fläche): ein eigenes Element über den Ebenen, so löscht
   * ihr Wandern nichts, was dort gezeichnet ist. Ohne neue Schwebe-Meldung geht sie nach `TIP_HOLD_MS`.
   */
  private showTip(at: Pt2): void {
    const shape = nibShape(this.fueller, this.widthMm * MM, lastPenDir);
    // Bildschirmpunkte je Seiteneinheit: wie die Seite, aber so viele, dass die Spitze mindestens `TIP_MIN_PX` lang ist.
    const k = Math.max(this.view.s, TIP_MIN_PX / shape.long);
    const long = shape.long * k;
    const short = shape.short * k;
    if (!this.tipEl) {
      const el = document.createElement('div');
      el.className = 'spitze';
      el.setAttribute('aria-hidden', 'true');
      this.el.append(el);
      this.tipEl = el;
    }
    Object.assign(this.tipEl.style, {
      left: `${at.x - long / 2}px`,
      top: `${at.y - short / 2}px`,
      width: `${long}px`,
      height: `${short}px`,
      transform: `rotate(${shape.angle}rad)`,
      background: INK[this.color],
    });
    clearTimeout(this.tipTimer);
    this.tipTimer = window.setTimeout(() => this.hideTip(), TIP_HOLD_MS);
  }

  private hideTip(): void {
    clearTimeout(this.tipTimer);
    this.tipEl?.remove();
    this.tipEl = null;
  }

  // ---------- Eingabe ----------

  private capture(e: PointerEvent): void {
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // ein künstliches Ereignis hat keinen aktiven Zeiger
    }
  }

  /** Hält ein Ereignis eines Fingers fest. `where` gilt statt des Ortes und der Zeit des Ereignisses (ein Finger, der früher aufsetzte, siehe `adopt`). */
  private logFinger(e: PointerEvent, type: FingerEvent['type'], where?: { at: Pt2; t: number }): void {
    const p = where?.at ?? this.local(e);
    const event: FingerEvent = { id: e.pointerId, type, x: p.x, y: p.y, t: where?.t ?? e.timeStamp };
    this.tapLog.push(event);
    // Rückgängig machen nur Finger: Die Maus hat nur einen Zeiger und kann keinen Zwei-Finger-Tipp machen.
    if (e.pointerType === 'touch') this.fingerLog.push(event);
  }

  private forgetTaps(): void {
    this.fingerLog = [];
    this.tapLog = [];
  }

  private onDown = (e: PointerEvent): void => {
    this.hideTip(); // der Stift setzt auf: Die Linie übernimmt
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.refreshRect();
    if (e.pointerType === 'pen') {
      this.filter.penDown(e.timeStamp);
      this.penKnown = e.pointerId;
      this.streifen = null; // sein Abheben kam nie an
      // Im Schutzstreifen unter der Werkzeugleiste beginnt noch nichts: Erst der Weg des Stifts zeigt, ob er tippt oder schreibt.
      if (this.imStreifen(e)) {
        // Die Finger, die schon liegen, waren die Hand, wie bei jedem Aufsetzen des Stifts: Was sie eben verschoben haben, springt
        // zurück, und ihr Abheben tippt nicht und macht nichts rückgängig, auch wenn ein Knopf den Tipp nimmt. Das Nachreichen tut
        // dasselbe noch einmal, ohne Wirkung.
        this.endGesture(true);
        this.touches.clear();
        this.forgetTaps();
        this.verlorenesAbhebenBeenden();
        this.capture(e);
        this.streifen = { auf: e, wege: [] };
      } else this.stiftAufsetzen(e);
      return;
    }
    if (e.pointerType === 'touch' && !this.filter.acceptTouch(e, e.timeStamp)) return;
    if (e.pointerType === 'touch' && this.fingerAufsetzen(e)) return;
    // Am Firmen-PC zieht die Maus einen Rahmen, der auswählt (`rahmen`).
    if (e.pointerType === 'mouse' && this.mitRahmen) {
      this.mausrahmenAufsetzen(e);
      return;
    }
    // Finger und Maus schreiben nie, sie verschieben und zoomen die Seite.
    if (e.pointerType !== 'touch') this.capture(e);
    if (!this.touches.size) this.forgetTaps();
    this.touches.set(e.pointerId, this.local(e));
    this.logFinger(e, 'down');
    this.rebaseGesture();
  };

  /**
   * Der Stift setzt auf (auf der Seite oder im Schutzstreifen): Ein Strich, Radieren, eine Schlinge oder ein Zug, deren Abheben nie
   * ankam, enden jetzt. Nur für den Stift, ein Finger beendet nie einen Strich, der noch läuft.
   */
  private verlorenesAbhebenBeenden(): void {
    if (this.drawing) this.finishDraw(true);
    if (this.erasing) this.finishErase();
    this.schlingeVerwerfen(); // ihr Abheben kam nie an
    // Zog ein Finger die Auswahl, war er die Hand, und ein Zug des Stifts, dessen Abheben nie ankam, gilt nicht: Sie springt zurück.
    this.zugZurueck();
  }

  /**
   * Was das Aufsetzen des Stifts auf der Seite bewirkt, nachdem das Tor gegen Handballen davon erfahren hat (`onDown`). Aus dem
   * Schutzstreifen kommt es nachgereicht, mit dem gemerkten Aufsetzen (`streifenNachreichen`).
   */
  private stiftAufsetzen(e: PointerEvent): void {
    this.endGesture(true); // die Hand lag schon auf dem Bildschirm: was die Finger eben verschoben haben, war sie
    this.touches.clear();
    this.forgetTaps();
    this.verlorenesAbhebenBeenden();
    // Jedes Aufsetzen des Stifts schließt das Menü „Einfügen“. Mit dem Lasso ist ein Tipp, der es schließt, nur das.
    const einfuegenWarOffen = this.einfuegenSchliessen();
    // Auf einer Nachbarseite oder im Spalt davor schreibt und radiert der Stift nicht, gleich welches Werkzeug gilt: Sein
    // Aufsetzen macht sie zur offenen Seite. Erst der nächste Kontakt schreibt, dann auf ihr.
    const side = this.neighborAt(this.local(e));
    if (side) {
      this.openNeighbor(side);
      return;
    }
    if (this.readOnly) return;
    this.capture(e);
    // Das Lasso schreibt und radiert nichts und misst nichts: Der Stift zieht eine Schlinge.
    if (this.tool === 'lasso') this.lassoAufsetzen(e, einfuegenWarOffen);
    else this.beginDraw(e);
  }

  // Der Schutzstreifen: Ein Stifttipp gleich unter der Werkzeugleiste ist meist für einen Knopf gemeint und soll auf der Seite nichts
  // hinterlassen, ein Strich von dort soll ganz da sein. Darum wartet die Fläche, bis der Stift weit genug kommt oder abhebt.

  /** Setzt der Stift im Schutzstreifen unter der Werkzeugleiste auf (`schutzstreifen`)? Ohne Leiste gibt es keinen. */
  private imStreifen(e: PointerEvent): boolean {
    const k = this.opts.schutzstreifen?.();
    return !!k && e.clientX >= k.left && e.clientX <= k.right && e.clientY >= k.top && e.clientY <= k.bottom;
  }

  /**
   * Der Stift aus dem Schutzstreifen schreibt doch, radiert, zieht eine Schlinge oder die Auswahl (oder tippt auf die Seite, siehe
   * `streifenAb`): Sein Aufsetzen und seine Bewegungen kommen jetzt, in ihrer Reihenfolge und mit ihren Orten und Zeiten, als wären
   * sie eben erst eingetroffen. Das Tor gegen Handballen weiß schon seit dem Aufsetzen von ihm.
   */
  private streifenNachreichen(st: Streifen): void {
    this.streifen = null;
    this.stiftAufsetzen(st.auf);
    for (const ev of st.wege) this.onMove(ev);
  }

  /**
   * Der Stift aus dem Schutzstreifen hebt ab (`e`), ohne dass eine Bewegung `TAP_SLOP_PX` weit kam. Wie beim Lasso zählt auch der Ort
   * des Abhebens zum Weg: Liegt er so weit weg (ein kurzer, schneller Strich, dessen letzte Bewegung mit dem Abheben kam), läuft alles
   * wie bisher. Sonst war es ein Tipp, für den Knopf der Leiste darüber (`onStreifenTipp`, mit dem Aufsetzpunkt). Nimmt ihn einer,
   * geschieht auf der Seite nichts, und das Tor erfährt nur das Abheben. Sonst gilt der Tipp der Seite wie bisher. Bricht das System
   * den Stift ab, oder schwebt er schon (sein Abheben kam nie an), geschieht nichts.
   */
  private streifenAb(st: Streifen, e: PointerEvent): void {
    this.streifen = null;
    if (e.type === 'pointerup') {
      const { clientX: x, clientY: y } = st.auf;
      const tipp = Math.hypot(e.clientX - x, e.clientY - y) < TAP_SLOP_PX;
      if (!tipp || !this.opts.onStreifenTipp?.(x, y)) {
        this.streifenNachreichen(st);
        this.onUp(e);
        return;
      }
    }
    this.filter.penUp(e.timeStamp);
    this.penKnown = null;
  }

  private onMove = (e: PointerEvent): void => {
    const { streifen: st, drawing: d, erasing: er, schlinge: sl, zug: z, mausrahmen: mr } = this;
    if (st && e.pointerId === st.auf.pointerId) {
      // Der Stift im Schutzstreifen: Seine Bewegungen warten, bis er `TAP_SLOP_PX` weit kommt. Schwebt er, kam sein Abheben nie an.
      e.preventDefault();
      if (e.buttons === 0) {
        this.streifenAb(st, e);
        return;
      }
      st.wege.push(e);
      if (st.wege.length > STREIFEN_WEGE_MAX) st.wege.shift();
      const { clientX: x, clientY: y } = st.auf;
      if (samples(e).some((ev) => Math.hypot(ev.clientX - x, ev.clientY - y) >= TAP_SLOP_PX)) this.streifenNachreichen(st);
    } else if (d && e.pointerId === d.id) {
      e.preventDefault();
      const t0 = performance.now();
      for (const ev of samples(e)) {
        // Der Stift ist eingefangen: Seine Bewegungen kommen auch über einer Karte an, die über der Seite liegt (`DECKT`). Unter ihr
        // entsteht keine Tinte. Läuft er von freier Seite hinein, ist der Strich dort fertig wie beim Abheben, und bis zum Abheben
        // schreibt er nichts mehr: Seine weiteren Bewegungen landen unten im Zweig für einen aufliegenden Stift.
        if (this.entersCard(d, ev)) {
          this.finishDraw(true, ev.timeStamp);
          return;
        }
        // Eingerastet bekommt der Strich keine Punkte mehr, nur das Ende der Linie folgt der Spitze.
        if (d.gerade) this.linieNachziehen(d, ev);
        else this.addSample(ev);
      }
      const pts = this.liveUpdate();
      if (!d.gerade) this.predict(e); // die Linie folgt nur der echten Spitze, ohne Vorhersage
      this.liveEvents++;
      this.livePtsMax = Math.max(this.livePtsMax, pts);
      // Ohne Messung zählt die Seite nichts mit (siehe `setMessen`).
      if (this.messen) {
        this.meter.points(pts);
        this.meter.event(performance.now() - t0, t0);
      }
    } else if (er && e.pointerId === er.id) {
      e.preventDefault();
      for (const ev of samples(e)) {
        // Ebenso der Radierer: Unter einer Karte über der Seite (`DECKT`) radiert er nichts. Läuft er von freier Seite hinein, hört er
        // an ihrem Rand auf wie beim Abheben, bis zum Abheben radiert er nicht mehr.
        if (this.entersCard(er, ev)) {
          this.finishErase();
          return;
        }
        const p = this.local(ev);
        this.erasePath(er.last, p);
        er.last = p;
      }
      this.eraserCursor(er.last);
    } else if (sl && e.pointerId === sl.id) {
      // Die Schlinge ist keine Tinte: Sie läuft auch über die Karten hinweg (der Stift ist eingefangen).
      e.preventDefault();
      for (const ev of samples(e)) this.schlingeWeiter(sl, this.local(ev));
      this.zeichneLasso();
    } else if (z && e.pointerId === z.id) {
      // Der Zug rechnet mit dem ganzen Weg seit dem Aufsetzen: Es zählt nur, wo der Zeiger jetzt ist.
      e.preventDefault();
      if (z.mark) this.logFinger(e, 'move');
      this.zugWeiter(z, this.local(e));
    } else if (mr && e.pointerId === mr.id) {
      // Auch der Rahmen braucht nur, wo die Maus jetzt ist. Ist ihre linke Taste nicht mehr gedrückt, kam ihr Loslassen nie an (etwa
      // außerhalb des Fensters): Der Rahmen verschwindet, ohne etwas auszuwählen.
      e.preventDefault();
      if ((e.buttons & 1) === 0) this.mausrahmenVerwerfen();
      else this.mausrahmenWeiter(mr, this.local(e));
    } else if (this.touches.has(e.pointerId)) {
      e.preventDefault();
      this.touches.set(e.pointerId, this.local(e));
      this.logFinger(e, 'move');
      this.moveGesture();
    } else if (e.pointerType === 'pen') {
      // Auf liegt der Stift nur, wenn die Spitze berührt (Taste 1). Mit gedrückter Taste am Schaft oder Radiertaste schwebt er nur.
      if ((e.buttons & 1) !== 0) {
        if (this.penKnown !== e.pointerId) this.noticePen(e);
        return;
      }
      // Schwebt ein bemerkter Stift, hat er abgehoben, auch wenn sein Abheben nirgends ankam: Das Tor geht wieder auf.
      if (this.noticed?.id === e.pointerId) this.releaseNoticedPen(e.timeStamp);
      if (e.buttons === 0) this.hover(e);
    }
  };

  /**
   * Läuft der Stift mit diesem Punkt von freier Seite unter eine Karte (`verdeckt`, siehe `Drawing`)? Eine Abfrage je Punkt, ohne
   * Messen. Merkt sich in `input.free`, ob der Punkt frei lag.
   */
  private entersCard(input: { free: boolean }, ev: PointerEvent): boolean {
    const covered = verdeckt(ev.clientX, ev.clientY);
    const enters = covered && input.free;
    input.free = !covered;
    return enters;
  }

  /**
   * Ein Stift liegt auf, aber sein Aufsetzen kam bei der Seite davor an, die dann zu dieser wechselte (er setzte auf ihrem Nachbarn
   * auf). Das Tor gegen Handballen erfährt es einmal: Sonst nähme es die Hand, die noch aufliegt, als Finger. Sein Ende hört das
   * Fenster, denn er kann auch über der Leiste oder einer Karte abheben, wo es nie bei der Fläche ankäme (wie bei den Karten). Kommt
   * es gar nicht, geht das Tor auf, sobald er wieder schwebt (`onMove`): So bleibt es nie zu.
   */
  private noticePen(e: PointerEvent): void {
    const id = e.pointerId;
    this.forgetNoticedPen();
    this.penKnown = id;
    this.filter.penDown(e.timeStamp);
    const end = (ev: PointerEvent): void => {
      if (ev.pointerId === id) this.releaseNoticedPen(ev.timeStamp);
    };
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    const stop = (): void => {
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
    };
    this.noticed = { id, stop };
  }

  /** Der bemerkte Stift hat abgehoben (zur Zeit `at`): Das Tor geht wieder auf, und die Fläche hört nicht mehr auf sein Ende. */
  private releaseNoticedPen(at: number): void {
    const n = this.noticed;
    if (!n) return;
    this.forgetNoticedPen();
    if (this.penKnown === n.id) this.penKnown = null;
    this.filter.penUp(at);
  }

  private forgetNoticedPen(): void {
    this.noticed?.stop();
    this.noticed = null;
  }

  private onUp = (e: PointerEvent): void => {
    const { streifen: st, drawing: d, erasing: er, schlinge: sl, zug: z, mausrahmen: mr } = this;
    if (st && e.pointerId === st.auf.pointerId) {
      this.streifenAb(st, e);
      return;
    }
    // Mit der Zeit des Abhebens: Ruhte der Stift davor, ohne noch Punkte zu schicken, endet die Füllfeder trotzdem langsam.
    if (d && e.pointerId === d.id) this.finishDraw(true, e.timeStamp);
    else if (er && e.pointerId === er.id) this.finishErase();
    // Bricht das System die Schlinge ab, wählt sie nichts aus: Der Stift hat sie nicht zu Ende gezogen.
    else if (sl && e.pointerId === sl.id) {
      if (e.type === 'pointercancel') this.schlingeVerwerfen();
      else this.schlingeFertig(this.local(e));
    }
    // Ebenso ein Zug: abgebrochen bewegt er nichts. Ein Finger, der die Auswahl zog, tippt danach nicht.
    else if (z && e.pointerId === z.id) {
      if (e.type === 'pointercancel') this.zugZurueck();
      else this.zugLoslassen(z, this.local(e));
      if (z.mark) this.forgetTaps();
    }
    // Ebenso der Rahmen der Maus: abgebrochen wählt er nichts aus und ist kein Klick.
    else if (mr && e.pointerId === mr.id) {
      if (e.type === 'pointercancel') this.mausrahmenVerwerfen();
      else this.mausrahmenFertig(mr, e);
    }
    if (e.pointerType === 'pen') {
      this.filter.penUp(e.timeStamp);
      this.penKnown = null;
    }
    if (!this.touches.delete(e.pointerId)) return;
    if (e.type === 'pointercancel') this.forgetTaps(); // eine abgebrochene Berührung ist kein Tipp
    else this.logFinger(e, 'up');
    if (this.touches.size) {
      this.rebaseGesture();
      return;
    }
    if (this.endGesture(false)) {
      this.forgetTaps(); // die Nachbarseite wird die offene: Hier zählt der Zug weder als Tipp noch als Rückgängig
      return;
    }
    // Zwei Finger machen auf der offenen Seite rückgängig, auch wenn sie auf einem Nachbarn tippen.
    if (isTwoFingerTap(this.fingerLog)) this.undo();
    else if (isFingerTap(this.tapLog)) this.tapAt(this.tapLog[0]);
    this.forgetTaps();
  };

  /**
   * Ein Finger oder die Maus hat an diesem Ort der Fläche getippt: Auf einem Nachbarn (oder im Spalt davor) wird er die offene
   * Seite, sonst gilt der Tipp der Seite (`onTap`).
   */
  private tapAt(at: Pt2): void {
    const side = this.neighborAt(at);
    if (side) this.openNeighbor(side);
    else this.opts.onTap?.(this.toPage(at.x, at.y));
  }

  /** Der Stift verlässt die Fläche: Die Spitze beim Schweben geht mit. */
  private onLeave = (e: PointerEvent): void => {
    if (e.pointerType === 'pen') this.hideTip();
  };

  /**
   * Mausrad: blättern, mit Strg (oder Cmd, so meldet das Trackpad Zwei-Finger-Zoomen) zoomen. Beides kann die Mitte in einen
   * Nachbarn bringen: Steht das Rad danach `WHEEL_SETTLE_MS` lang still, gilt das wie das Loslassen eines Zugs (`wheelSettled`).
   */
  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.refreshRect();
    if (!this.wheelTimer) this.wheelFrom = this.middleSide(); // das Rad beginnt zu drehen
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.vh : 1;
    if (e.ctrlKey || e.metaKey) {
      this.view = zoomAround(this.view, this.local(e), Math.exp(-e.deltaY * unit * 0.0025), this.zoomLimits());
    } else {
      this.view = { ...this.view, x: this.view.x - e.deltaX * unit, y: this.view.y - e.deltaY * unit };
    }
    this.clampView();
    this.scheduleRender();
    this.awaitWheelRest();
  };

  /** Beginnt die Zeit bis zur Ruhe des Rads neu. */
  private awaitWheelRest(): void {
    clearTimeout(this.wheelTimer);
    this.wheelTimer = window.setTimeout(this.wheelSettled, WHEEL_SETTLE_MS);
  }

  /**
   * Das Rad steht still: Ist die Mitte beim Drehen in einen Nachbarn gekommen (`enteredSide`), wird er die offene Seite. Liegt noch
   * ein Finger, die Maus oder der Stift auf, wartet das, bis alles losgelassen ist: Ein Zug, der gerade läuft, soll nicht mitten
   * drin auf einer anderen Seite landen.
   */
  private wheelSettled = (): void => {
    this.wheelTimer = 0;
    if (this.destroyed) return;
    if (this.touches.size > 0 || this.drawing || this.erasing || this.mausrahmen) {
      this.awaitWheelRest();
      return;
    }
    const side = enteredSide(this.wheelFrom, this.view, { w: this.vw, h: this.vh }, this.present());
    if (side) this.openNeighbor(side);
  };
}
