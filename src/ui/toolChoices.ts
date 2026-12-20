import { MARKER_WIDTH_MM, WIDTH_MM, type InkColor, type MarkerColor, type MarkerWidth, type WidthName } from '../ink/types';
import type { EraserMode, EraserSize } from '../lib/settings';

// Die Auswahllisten der Werkzeuge: Die Werkzeugleiste, das Rad und die Lasche zeigen dieselben Farben, Breiten und Größen.

export type Tool = 'pen' | 'eraser' | 'lasso';

export const COLORS: { id: InkColor; label: string }[] = [
  { id: 'schwarz', label: 'Schwarz' },
  { id: 'blau', label: 'Blau' },
  { id: 'rot', label: 'Rot (offen)' },
  { id: 'gruen', label: 'Grün (erledigt)' },
];

export const WIDTHS: { id: WidthName; name: string; dot: number }[] = [
  { id: 'fein', name: 'Fein', dot: 3 },
  { id: 'mittel', name: 'Mittel', dot: 5 },
  { id: 'breit', name: 'Breit', dot: 8 },
];

export const ERASER_SIZES: { id: EraserSize; name: string; dot: number }[] = [
  { id: 'klein', name: 'Radierer klein', dot: 6 },
  { id: 'mittel', name: 'Radierer mittel', dot: 11 },
  { id: 'gross', name: 'Radierer groß', dot: 17 },
];

export const ERASER_MODES: { id: EraserMode; name: string; kurz: string }[] = [
  { id: 'strich', name: 'Ganzer Strich', kurz: 'Strich' },
  { id: 'stueck', name: 'Nur Stück', kurz: 'Stück' },
];

export const mm = (w: WidthName) => `${String(WIDTH_MM[w]).replace('.', ',')} mm`;

export const MARKER_FARBEN: { id: MarkerColor; label: string }[] = [
  { id: 'gelb', label: 'Gelb' },
  { id: 'hellgruen', label: 'Grün' },
  { id: 'rosa', label: 'Rosa' },
  { id: 'orange', label: 'Orange' },
];

export const MARKER_BREITEN: { id: MarkerWidth; name: string; dot: number }[] = [
  { id: 'schmal', name: 'Schmal', dot: 8 },
  { id: 'mittel', name: 'Mittel', dot: 12 },
  { id: 'breit', name: 'Breit', dot: 16 },
];

export const markerMm = (w: MarkerWidth) => `${String(MARKER_WIDTH_MM[w]).replace('.', ',')} mm`;
