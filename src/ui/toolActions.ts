import { PEN_CHOICES, PEN_NAMES, type PenKind } from '../ink/pens';
import { INK, MARKER, type InkColor, type MarkerColor, type MarkerWidth, type WidthName } from '../ink/types';
import type { EraserMode, EraserSize, InkPrefs } from '../lib/settings';
import { COLORS, ERASER_MODES, ERASER_SIZES, MARKER_BREITEN, MARKER_FARBEN, WIDTHS, markerMm, mm, type Tool } from './toolChoices';

// Welche Knöpfe Rad und Lasche zeigen, als reine Daten: Innen die Wahl zum Werkzeug, außen alles andere.

export type ToolAction =
  | { kind: 'tool'; tool: Tool } | { kind: 'pen'; pen: PenKind } | { kind: 'color'; color: InkColor } | { kind: 'width'; width: WidthName }
  | { kind: 'markerColor'; color: MarkerColor } | { kind: 'markerWidth'; width: MarkerWidth }
  | { kind: 'eraserSize'; size: EraserSize } | { kind: 'eraserMode'; mode: EraserMode }
  | { kind: 'undo' } | { kind: 'redo' } | { kind: 'back' } | { kind: 'today' } | { kind: 'forward' } | { kind: 'fit' } | { kind: 'ask' } | { kind: 'pruefen' }
  | { kind: 'exit' };

export type ActionGroup = 'werkzeug' | 'farbe' | 'breite' | 'radiergroesse' | 'radierart' | 'verlauf' | 'blaettern' | 'ansicht';

export type ActionButton = {
  /** Eindeutig im ganzen Satz, `kind:wert`. */
  key: string;
  action: ToolAction;
  group: ActionGroup;
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  /** Hex für Ring und Spitze des Stiftbilds, bei den Stiften gesetzt. */
  farbe?: string;
  /** Nach dem Tippen bleibt der Ring offen (Rückgängig und Wiederholen lassen sich mehrmals hintereinander tippen). */
  keepsOpen?: boolean;
  /**
   * Nur „Prüfen“, solange es an ist und pausiert: der Text für `title` (siehe `pruefenTitel`). Der Knopf zeigt dann einen kleinen Punkt
   * (Klasse `pausiert`).
   */
  pausiert?: string;
};

/** Was beim Zeigen auf den Knopf „Prüfen“ steht: sein Name, und solange das Prüfen pausiert, warum. */
export function pruefenTitel(pause: string | null | undefined): string {
  return pause ? `Prüfen pausiert: ${pause}` : 'Prüfen';
}

type Options = {
  ink: InkPrefs;
  /** Nur mit dem Stift auf einer lesbaren Seite gibt es die Werkzeuge. */
  canWrite: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canBack: boolean;
  canForward: boolean;
  /** Beschriftung von ‹ und › der Ansicht (`STEP_LABELS`). */
  stepLabels: [string, string];
  /** „Frag Claude“ gibt es (iPad mit Schlüssel, siehe `App`). Wie die Werkzeuge nur, wo geschrieben werden kann. */
  canAsk?: boolean;
  /** „Prüfen“ ist an (`pruefenAn`). Den Knopf gibt es nur mit „Frag Claude“ und mit dieser Angabe (die App gibt sie, wo es „Frag Claude“ gibt). */
  pruefenAn?: boolean;
  /** Warum das Prüfen pausiert (der Text aus dem Zustand des Mitlesers), sonst nichts. Der Knopf zeigt es nur, solange „Prüfen“ an ist. */
  pruefenPause?: string | null;
};

export function toolActions(o: Options): { inner: ActionButton[]; outer: ActionButton[] } {
  const { ink } = o;
  const inner: ActionButton[] = [];
  const outer: ActionButton[] = [];

  if (o.canWrite) {
    if (ink.tool === 'lasso') {
      // Mit dem Lasso gibt es keine Farben, Breiten oder Größen: Das Rad hat innen keine Knöpfe.
    } else if (ink.tool === 'eraser') {
      for (const z of ERASER_SIZES) {
        inner.push({ key: `eraserSize:${z.id}`, action: { kind: 'eraserSize', size: z.id }, group: 'radiergroesse', label: z.name, pressed: ink.eraserSize === z.id });
      }
      for (const m of ERASER_MODES) {
        inner.push({ key: `eraserMode:${m.id}`, action: { kind: 'eraserMode', mode: m.id }, group: 'radierart', label: m.name, pressed: ink.eraserMode === m.id });
      }
    } else if (ink.tool === 'pen' && ink.pen === 'textmarker') {
      for (const c of MARKER_FARBEN) {
        inner.push({ key: `markerColor:${c.id}`, action: { kind: 'markerColor', color: c.id }, group: 'farbe', label: c.label, pressed: ink.markerColor === c.id });
      }
      for (const w of MARKER_BREITEN) {
        inner.push({ key: `markerWidth:${w.id}`, action: { kind: 'markerWidth', width: w.id }, group: 'breite', label: `${w.name} (${markerMm(w.id)})`, pressed: ink.markerWidth === w.id, farbe: MARKER[ink.markerColor] });
      }
    } else {
      for (const c of COLORS) {
        inner.push({ key: `color:${c.id}`, action: { kind: 'color', color: c.id }, group: 'farbe', label: c.label, pressed: ink.color === c.id });
      }
      for (const w of WIDTHS) {
        inner.push({ key: `width:${w.id}`, action: { kind: 'width', width: w.id }, group: 'breite', label: `${w.name} (${mm(w.id)})`, pressed: ink.width === w.id });
      }
    }
    // Die Stifte in der Reihenfolge von `PEN_CHOICES`, dann der Radierer.
    for (const pen of PEN_CHOICES) {
      outer.push({ key: `pen:${pen}`, action: { kind: 'pen', pen }, group: 'werkzeug', label: PEN_NAMES[pen], pressed: ink.tool === 'pen' && ink.pen === pen, farbe: pen === 'textmarker' ? MARKER[ink.markerColor] : INK[ink.color] });
    }
    outer.push(
      { key: 'tool:eraser', action: { kind: 'tool', tool: 'eraser' }, group: 'werkzeug', label: 'Radierer', pressed: ink.tool === 'eraser' },
      { key: 'tool:lasso', action: { kind: 'tool', tool: 'lasso' }, group: 'werkzeug', label: 'Lasso', pressed: ink.tool === 'lasso' },
      { key: 'undo', action: { kind: 'undo' }, group: 'verlauf', label: 'Rückgängig', disabled: !o.canUndo, keepsOpen: true },
      { key: 'redo', action: { kind: 'redo' }, group: 'verlauf', label: 'Wiederholen', disabled: !o.canRedo, keepsOpen: true },
    );
  }

  outer.push(
    { key: 'back', action: { kind: 'back' }, group: 'blaettern', label: o.stepLabels[0], disabled: !o.canBack },
    { key: 'today', action: { kind: 'today' }, group: 'blaettern', label: 'Heute' },
    { key: 'forward', action: { kind: 'forward' }, group: 'blaettern', label: o.stepLabels[1], disabled: !o.canForward },
    { key: 'fit', action: { kind: 'fit' }, group: 'ansicht', label: 'Ganze Seite' },
  );
  if (o.canWrite && o.canAsk) {
    outer.push({ key: 'ask', action: { kind: 'ask' }, group: 'ansicht', label: 'Frag Claude' });
    if (o.pruefenAn !== undefined) {
      const pruefen: ActionButton = { key: 'pruefen', action: { kind: 'pruefen' }, group: 'ansicht', label: 'Prüfen', pressed: o.pruefenAn };
      if (o.pruefenAn && o.pruefenPause) pruefen.pausiert = pruefenTitel(o.pruefenPause);
      outer.push(pruefen);
    }
  }
  outer.push({ key: 'exit', action: { kind: 'exit' }, group: 'ansicht', label: 'Vollbild aus' });
  return { inner, outer };
}
