import type { View } from '../ink/gestures';
import type { Rect } from '../pages/layouts';

/** Ort und Größe einer Karte auf der Seite. Seiteneinheiten sind Pixel der Ebene; als Zahl bekäme das Element keine Länge. */
export function cardStyle([x, y, w, h]: Rect): { left: string; top: string; width: string; height: string } {
  return { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` };
}

/**
 * Legt eine Ebene in Seiteneinheiten auf die Seite (die Karten, die Marken des Mitlesens): Punkte der Seite werden mit demselben
 * Maßstab und Versatz wie die Schreibfläche auf den Bildschirm gerechnet. Direkt am Element statt über den Zustand, denn das
 * geschieht bei jedem Bild einer Geste.
 */
export function placeLayer(layer: HTMLElement | null, view: View): void {
  if (!layer) return;
  layer.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
  layer.dataset.bereit = ''; // erst jetzt sichtbar: vorher läge sie an der falschen Stelle
}
