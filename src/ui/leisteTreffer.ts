// Wohin ein Stifttipp an der Werkzeugleiste gehört. Die Knöpfe sind 44 x 44, rundherum hat die Leiste Ränder (oben und unten 8
// Punkte), Abstände und Trennlinien, die zu keinem Knopf gehören. Ein Stifttipp dort zählt für den nächsten Knopf, wenn er nah genug
// liegt. Gleich unter der Leiste beginnt die Seite: Ein Tipp im Schutzstreifen dort zählt, als läge er auf der Unterkante der Leiste.
// Reine Rechnung mit Rechtecken in Bildschirmpunkten, dazu `knopfFuer`, das die Knöpfe im DOM sucht.

/** So weit (Punkte) darf ein Stifttipp höchstens neben einem Knopf liegen, damit er noch für ihn zählt. */
export const LEISTE_TREFFER_PX = 16;
/** So hoch (Punkte) ist der Schutzstreifen unter der Unterkante der Leiste. */
export const SCHUTZSTREIFEN_PX = 12;

/** Ein Rechteck in Bildschirmpunkten. `DOMRect` passt dazu. */
export type Kasten = { left: number; top: number; right: number; bottom: number };

/** Wie weit ein Punkt von einem Rechteck entfernt ist, 0 auf ihm (Ränder eingeschlossen). */
function abstand(k: Kasten, x: number, y: number): number {
  return Math.hypot(Math.max(k.left - x, 0, x - k.right), Math.max(k.top - y, 0, y - k.bottom));
}

/**
 * Index des nächsten Knopfs (Abstand Punkt zu Rechteck), höchstens `max` Punkte; ein Punkt unter der Leiste zählt, als läge er auf
 * ihrer Unterkante. Sonst -1.
 */
export function naechsterKnopf(knoepfe: readonly Kasten[], leiste: Kasten, x: number, y: number, max = LEISTE_TREFFER_PX): number {
  // In einer Leiste mit zwei Reihen ist so für einen Tipp darunter die untere Reihe die nächste.
  const yInLeiste = Math.min(y, leiste.bottom);
  let best = -1;
  let bestAbstand = Infinity;
  for (const [i, k] of knoepfe.entries()) {
    const d = abstand(k, x, yInLeiste);
    if (d <= max && d < bestAbstand) {
      best = i;
      bestAbstand = d;
    }
  }
  return best;
}

/** Der Schutzstreifen unter der Leiste: gleiche Breite, `SCHUTZSTREIFEN_PX` hoch, oben an ihrer Unterkante. */
export function schutzstreifenVon(leiste: Kasten): Kasten {
  return { left: leiste.left, top: leiste.bottom, right: leiste.right, bottom: leiste.bottom + SCHUTZSTREIFEN_PX };
}

/** Im DOM: der nächste nicht gesperrte, sichtbare Knopf (`button` mit Größe) in der Leiste für einen Bildschirmpunkt, sonst null. */
export function knopfFuer(leiste: HTMLElement, x: number, y: number): HTMLButtonElement | null {
  const offen = [...leiste.querySelectorAll('button')]
    .filter((b) => !b.disabled)
    .map((b) => ({ b, k: b.getBoundingClientRect() }))
    .filter(({ k }) => k.width > 0 && k.height > 0);
  const i = naechsterKnopf(offen.map(({ k }) => k), leiste.getBoundingClientRect(), x, y);
  return i < 0 ? null : offen[i].b;
}
