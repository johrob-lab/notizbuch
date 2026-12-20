import type { GestureFilter } from '../ink/gestures';
import type { PenKind } from '../ink/pens';
import { INK, MARKER, type InkColor, type MarkerColor, type MarkerWidth, type WidthName } from '../ink/types';
import { todayVienna } from '../lib/dates';
import type { EraserMode, EraserSize } from '../lib/settings';
import { fuellerPanel, type ButtonRect } from './FuellerPanel';
import { inkPrefs, setInkPrefs } from './inkPrefs';
import type { PruefenHooks } from './Lesemarken';
import type { PageProps } from './PageView';
import { routeHash } from './router';
import { toolActions, type ActionButton, type ToolAction } from './toolActions';
import type { Tool } from './toolChoices';

// Die Verdrahtung der Werkzeuge: was Werkzeugleiste, Rad, Lasche und Schnellwechsel gemeinsam tun. Reine Funktion ohne Hooks;
// `PageView` ruft sie bei jedem Rendern auf. Den Effekt, der die Wahl an die Schreibfläche gibt, behält `PageView`.

export type InkToolsOptions = {
  surface: { current: { undo(): void; redo(): void; zoomToFit(): void } | null };
  canWrite: boolean;
  full: boolean;
  canUndo: boolean;
  canRedo: boolean;
  nav?: PageProps['nav'];
  onVollbildAus?: () => void;
  quickSwitchPos?: [number, number];
  onQuickSwitchMove?: (pos: [number, number]) => void;
  filter: GestureFilter;
  /** Öffnet das Fenster „Frag Claude“. Ohne diese Angabe gibt es den Knopf in Rad und Lasche nicht. */
  onAsk?: () => void;
  /** Der Knopf „Prüfen“ in Rad und Lasche, gleich nach „Frag Claude“: an oder aus, ob es pausiert, und das Umschalten. Ohne Angabe fehlt er. */
  pruefen?: Pick<PruefenHooks, 'an' | 'pause' | 'umschalten'>;
};

export type Choose = { tool(t: Tool): void; pen(p: PenKind, from?: ButtonRect): void; color(c: InkColor): void; width(w: WidthName): void; markerColor(c: MarkerColor): void; markerWidth(w: MarkerWidth): void; eraserSize(s: EraserSize): void; eraserMode(m: EraserMode): void };

/** Rad, Lasche und der einfache Schnellwechsel haben dieselben Angaben. */
export type QuickProps = { tool: Tool; pen: PenKind; farbe: string; partial: boolean; pos?: [number, number]; filter: GestureFilter; onToggle(): void; onMove(pos: [number, number]): void };

export type InkTools = { choose: Choose; runAction(a: ToolAction): void; actions: { inner: ActionButton[]; outer: ActionButton[] } | null; quick: QuickProps };

export function inkTools(o: InkToolsOptions): InkTools {
  const { tool, pen, eraserMode } = inkPrefs.value;

  const chooseTool = (t: Tool) => setInkPrefs({ tool: t });
  // Wer einen Stift wählt, will schreiben. Farbe und Breite bleiben, wie sie sind. Ist die Füllfeder schon gewählt, wählt ein
  // weiterer Tipp auf sie nichts neu: Er öffnet ihr Regler-Fenster, aus der Werkzeugleiste unter ihrem Knopf (`from`), aus Rad und
  // Lasche in der Mitte der Bühne. Ist es offen, schließt er es. Wo nicht geschrieben wird, gibt es kein Fenster.
  const choosePen = (p: PenKind, from?: ButtonRect) => {
    const now = inkPrefs.value; // die Wahl jetzt, nicht die beim Zeichnen
    if (p !== 'fueller' || !o.canWrite || now.tool !== 'pen' || now.pen !== 'fueller') {
      setInkPrefs({ tool: 'pen', pen: p });
      return;
    }
    if (fuellerPanel.value) fuellerPanel.value = null;
    else fuellerPanel.value = from ? { at: 'leiste', rect: { left: from.left, top: from.top, bottom: from.bottom, width: from.width } } : { at: 'mitte' };
  };
  // Wer Farbe oder Breite wählt, will schreiben: Der Kugelschreiber ist dann wieder das Werkzeug. Ebenso Größe oder Art: der Radierer.
  const chooseColor = (c: InkColor) => setInkPrefs({ color: c, tool: 'pen' });
  const chooseWidth = (w: WidthName) => {
    setInkPrefs({ width: w, tool: 'pen' });
  };
  // Wer Farbe oder Breite des Textmarkers wählt, will mit ihm markieren: Er ist dann der Stift.
  const chooseMarkerColor = (c: MarkerColor) => setInkPrefs({ markerColor: c, tool: 'pen', pen: 'textmarker' });
  const chooseMarkerWidth = (w: MarkerWidth) => setInkPrefs({ markerWidth: w, tool: 'pen', pen: 'textmarker' });
  const chooseEraserSize = (size: EraserSize) => setInkPrefs({ eraserSize: size, tool: 'eraser' });
  const chooseEraserMode = (mode: EraserMode) => setInkPrefs({ eraserMode: mode, tool: 'eraser' });

  /** Ein Knopf des Rads: dieselben Wege wie Werkzeugleiste, Leiste oben und Ersatzknopf. */
  const runAction = (a: ToolAction): void => {
    switch (a.kind) {
      case 'tool':
        return chooseTool(a.tool);
      case 'pen':
        return choosePen(a.pen);
      case 'color':
        return chooseColor(a.color);
      case 'width':
        return chooseWidth(a.width);
      case 'markerColor':
        return chooseMarkerColor(a.color);
      case 'markerWidth':
        return chooseMarkerWidth(a.width);
      case 'eraserSize':
        return chooseEraserSize(a.size);
      case 'eraserMode':
        return chooseEraserMode(a.mode);
      case 'undo':
        return o.surface.current?.undo();
      case 'redo':
        return o.surface.current?.redo();
      case 'back':
      case 'forward': {
        const to = o.nav?.[a.kind];
        if (to) window.location.hash = routeHash(to);
        return;
      }
      case 'today':
        // Wer die App über Nacht offen lässt, soll im neuen Tag landen: Der Tag wird beim Tippen berechnet.
        window.location.hash = routeHash({ view: 'tag', key: todayVienna() });
        return;
      case 'fit':
        return o.surface.current?.zoomToFit();
      case 'ask':
        return o.onAsk?.();
      case 'pruefen':
        return o.pruefen?.umschalten();
      case 'exit':
        return o.onVollbildAus?.();
    }
  };

  // Rad und Lasche zeigen dieselben Knöpfe.
  const actions = o.full
    ? toolActions({
        ink: inkPrefs.value,
        canWrite: o.canWrite,
        canUndo: o.canUndo,
        canRedo: o.canRedo,
        canBack: o.nav?.canBack ?? false,
        canForward: o.nav?.canForward ?? false,
        stepLabels: o.nav?.labels ?? ['Zurück', 'Weiter'],
        canAsk: o.onAsk !== undefined,
        pruefenAn: o.pruefen?.an,
        pruefenPause: o.pruefen?.pause,
      })
    : null;

  const quick: QuickProps = {
    tool,
    pen,
    farbe: pen === 'textmarker' ? MARKER[inkPrefs.value.markerColor] : INK[inkPrefs.value.color],
    partial: eraserMode === 'stueck',
    pos: o.quickSwitchPos,
    filter: o.filter,
    onToggle: () => chooseTool(tool === 'pen' ? 'eraser' : 'pen'),
    onMove: o.onQuickSwitchMove ?? (() => {}),
  };

  return { choose: { tool: chooseTool, pen: choosePen, color: chooseColor, width: chooseWidth, markerColor: chooseMarkerColor, markerWidth: chooseMarkerWidth, eraserSize: chooseEraserSize, eraserMode: chooseEraserMode }, runAction, actions, quick };
}
