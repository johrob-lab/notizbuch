import type { JSX } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Box } from '../ink/bounds';
import type { GestureFilter, View } from '../ink/gestures';
import { GRIFF_TREFFER_PX, RAHMEN_PX } from '../ink/surface';
import { INK, type InkColor } from '../ink/types';
import { useActivation } from './pointerBits';

// Das Menü an der Auswahl des Lassos. Es schwebt auf der Bühne über dem Rahmen der Auswahl (ist oben kein Platz, darunter, ohne den
// Griff zu verdecken) und wandert mit der Seite, während eines Zugs ist es weg. Seine Knöpfe lösen aus wie die von Rad und Lasche
// (`useActivation`): Die Hand, die beim Schreiben aufliegt, löst nichts aus.

/** So weit bleibt ein Menü mindestens vom Rand der Bühne entfernt. */
const RAND = 8;
/** Abstand des Menüs zum Rahmen der Auswahl. */
const ABSTAND = 8;

/** Die Farben im Menü. Anders als in der Werkzeugleiste ohne „(offen)“ und „(erledigt)“: Umfärben ändert die Tagesnotiz nicht. */
const FARBEN: { id: InkColor; name: string }[] = [
  { id: 'schwarz', name: 'Schwarz' },
  { id: 'blau', name: 'Blau' },
  { id: 'rot', name: 'Rot' },
  { id: 'gruen', name: 'Grün' },
];

/**
 * Wo ein Menü der Größe `menue` an einem Rechteck `anker` steht, beides in Punkten auf der Bühne: waagrecht mittig, seine Unterkante
 * `abstand` über dem Anker, und ist oben kein Platz, `abstand` darunter. Es bleibt immer `RAND` vom Rand der Bühne entfernt. Gibt
 * seine obere linke Ecke zurück.
 */
export function menueOrt(anker: Box, abstand: number, menue: { w: number; h: number }, buehne: { w: number; h: number }): { x: number; y: number } {
  const klemme = (v: number, max: number) => Math.max(RAND, Math.min(v, max));
  const oben = anker[1] - abstand - menue.h;
  return {
    x: klemme((anker[0] + anker[2] - menue.w) / 2, buehne.w - RAND - menue.w),
    y: klemme(oben >= RAND ? oben : anker[3] + abstand, buehne.h - RAND - menue.h),
  };
}

type Props = {
  /** Die Auswahl, wie die Fläche sie meldet (`onAuswahl`): ihr Rahmen um die Striche in Seiteneinheiten, `zug` während eines Zugs. */
  auswahl: { box: Box; zug: boolean } | null;
  /** Die Ansicht der Fläche (`onView`): Ein Ort der Seite steht auf der Bühne bei `x + Ort * s`. */
  ansicht: View | null;
  /** Die Größe der Bühne in Punkten. */
  buehne: { w: number; h: number };
  /** Dasselbe Tor gegen Handballen wie das der Schreibfläche. */
  filter: GestureFilter;
  onLoeschen(): void;
  onFarbe(c: InkColor): void;
};

type Knopf = { key: string; tu(): void };

export function LassoMenue(p: Props): JSX.Element | null {
  const el = useRef<HTMLDivElement>(null);
  const press = useActivation(p.filter, (k: Knopf) => k.tu());
  const { auswahl, ansicht, buehne } = p;
  // Der Ort hängt an der Größe des Menüs: Erst gemessen steht es, wo es hingehört, noch vor dem nächsten Bild. Sein Anker ist der
  // Rahmen der Auswahl auf der Bühne, unten um die Trefferzone des Griffs verlängert: Steht das Menü darunter, bleibt der Griff frei.
  useLayoutEffect(() => {
    const menu = el.current;
    if (!menu || !auswahl || !ansicht) return;
    const { s, x, y } = ansicht;
    const [x0, y0, x1, y1] = auswahl.box;
    const anker: Box = [x0 * s + x - RAHMEN_PX, y0 * s + y - RAHMEN_PX, x1 * s + x + RAHMEN_PX, y1 * s + y + RAHMEN_PX + GRIFF_TREFFER_PX];
    const ort = menueOrt(anker, ABSTAND, { w: menu.offsetWidth, h: menu.offsetHeight }, buehne);
    menu.style.left = `${ort.x}px`;
    menu.style.top = `${ort.y}px`;
  });
  if (!auswahl || auswahl.zug || !ansicht) return null;
  return (
    <div class="lasso-menue" role="toolbar" aria-label="Auswahl" ref={el}>
      <button type="button" class="tb text" aria-label="Löschen" title="Löschen" {...press({ key: 'loeschen', tu: p.onLoeschen })}>
        Löschen
      </button>
      <div class="sep" aria-hidden="true" />
      {FARBEN.map((f) => (
        <button key={f.id} type="button" class="tb swatch" aria-label={f.name} title={f.name} {...press({ key: f.id, tu: () => p.onFarbe(f.id) })}>
          <span style={{ background: INK[f.id] }} />
        </button>
      ))}
    </div>
  );
}
