import type { JSX, RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Box } from '../ink/bounds';
import type { GestureFilter, Pt2, View } from '../ink/gestures';
import { GRIFF_TREFFER_PX, RAHMEN_PX } from '../ink/surface';
import { INK, type InkColor } from '../ink/types';
import { useActivation } from './pointerBits';

// Die Menüs des Lassos: das an der Auswahl und das zum Einfügen. Sie schweben auf der Bühne, das an der Auswahl über ihrem Rahmen (ist
// oben kein Platz, darunter, ohne den Griff zu verdecken), das zum Einfügen über der Stelle, an der der Stift getippt hat. Beide wandern
// mit der Seite, das an der Auswahl ist während eines Zugs weg. Ihre Knöpfe lösen aus wie die von Rad und Lasche (`useActivation`): Die
// Hand, die beim Schreiben aufliegt, löst nichts aus.

/** So weit bleibt ein Menü mindestens vom Rand der Bühne entfernt. */
const RAND = 8;
/** Abstand des Menüs zum Rahmen der Auswahl. */
const ABSTAND = 8;
/** Abstand des Menüs „Einfügen“ zu der Stelle, an der der Stift getippt hat. */
const ABSTAND_EINFUEGEN = 12;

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

/**
 * Stellt das Menü `el` an den `anker` (Rechteck auf der Bühne, `menueOrt`). Der Ort hängt an der Größe des Menüs: Erst gemessen steht es,
 * wo es hingehört, noch vor dem nächsten Bild. Ohne Anker oder ohne Menü geschieht nichts.
 */
function useMenueOrt(el: RefObject<HTMLDivElement | null>, anker: Box | null, abstand: number, buehne: { w: number; h: number }): void {
  useLayoutEffect(() => {
    const menu = el.current;
    if (!menu || !anker) return;
    const ort = menueOrt(anker, abstand, { w: menu.offsetWidth, h: menu.offsetHeight }, buehne);
    menu.style.left = `${ort.x}px`;
    menu.style.top = `${ort.y}px`;
  });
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
  onAusschneiden(): void;
  onKopieren(): void;
  onLoeschen(): void;
  onFarbe(c: InkColor): void;
  /** „Als Bild kopieren“: die zweite Reihe hat immer diesen Knopf. */
  onBild(): void;
  /** „Als Text kopieren“ und „Claude fragen“: Ohne die Funktion fehlt der Knopf (es gibt kein „Frag Claude“). */
  onText?: () => void;
  onFragen?: () => void;
  /** Nur die zweite Reihe, ohne Ausschneiden, Kopieren, Löschen und Farben (Auswahl ohne Schreibrecht, Firmen-PC). */
  nurKopieren?: boolean;
};

type Knopf = { key: string; tu(): void };

export function LassoMenue(p: Props): JSX.Element | null {
  const el = useRef<HTMLDivElement>(null);
  const press = useActivation(p.filter, (k: Knopf) => k.tu());
  const { auswahl, ansicht } = p;
  // Der Anker ist der Rahmen der Auswahl auf der Bühne, unten um die Trefferzone des Griffs verlängert: Steht das Menü darunter, bleibt
  // der Griff frei.
  let anker: Box | null = null;
  if (auswahl && ansicht) {
    const { s, x, y } = ansicht;
    const [x0, y0, x1, y1] = auswahl.box;
    anker = [x0 * s + x - RAHMEN_PX, y0 * s + y - RAHMEN_PX, x1 * s + x + RAHMEN_PX, y1 * s + y + RAHMEN_PX + GRIFF_TREFFER_PX];
  }
  useMenueOrt(el, anker, ABSTAND, p.buehne);
  if (!auswahl || auswahl.zug || !ansicht) return null;
  const worte: (Knopf & { name: string })[] = [
    { key: 'ausschneiden', name: 'Ausschneiden', tu: p.onAusschneiden },
    { key: 'kopieren', name: 'Kopieren', tu: p.onKopieren },
    { key: 'loeschen', name: 'Löschen', tu: p.onLoeschen },
  ];
  const kopieren: (Knopf & { name: string })[] = [{ key: 'bild', name: 'Als Bild kopieren', tu: p.onBild }];
  if (p.onText) kopieren.push({ key: 'text', name: 'Als Text kopieren', tu: p.onText });
  if (p.onFragen) kopieren.push({ key: 'fragen', name: 'Claude fragen', tu: p.onFragen });
  return (
    <div class="lasso-menue" role="toolbar" aria-label="Auswahl" ref={el}>
      {!p.nurKopieren && (
        <div class="lasso-reihe">
          {worte.map((w) => (
            <button key={w.key} type="button" class="tb text" aria-label={w.name} title={w.name} {...press(w)}>
              {w.name}
            </button>
          ))}
          <div class="sep" aria-hidden="true" />
          {FARBEN.map((f) => (
            <button key={f.id} type="button" class="tb swatch" aria-label={f.name} title={f.name} {...press({ key: f.id, tu: () => p.onFarbe(f.id) })}>
              <span style={{ background: INK[f.id] }} />
            </button>
          ))}
        </div>
      )}
      <div class="lasso-reihe">
        {kopieren.map((w) => (
          <button key={w.key} type="button" class="tb text" aria-label={w.name} title={w.name} {...press(w)}>
            {w.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Das Menü „Einfügen“ mit seinem einen Knopf an der Stelle, an der der Stift mit dem Lasso getippt hat (`ort`, Seiteneinheiten, wie die
 * Fläche sie meldet, `onEinfuegenOrt`): Die Tippstelle auf der Bühne ist sein Anker, seine Unterkante steht `ABSTAND_EINFUEGEN` darüber,
 * ist oben kein Platz, darunter.
 */
export function EinfuegenMenue(p: { ort: Pt2 | null; ansicht: View | null; buehne: { w: number; h: number }; filter: GestureFilter; onEinfuegen(): void }): JSX.Element | null {
  const el = useRef<HTMLDivElement>(null);
  const press = useActivation(p.filter, (k: Knopf) => k.tu());
  const { ort, ansicht } = p;
  let anker: Box | null = null;
  if (ort && ansicht) {
    const x = ort.x * ansicht.s + ansicht.x;
    const y = ort.y * ansicht.s + ansicht.y;
    anker = [x, y, x, y];
  }
  useMenueOrt(el, anker, ABSTAND_EINFUEGEN, p.buehne);
  if (!anker) return null;
  return (
    <div class="lasso-menue" role="toolbar" aria-label="Einfügen" ref={el}>
      <button type="button" class="tb text" aria-label="Einfügen" title="Einfügen" {...press({ key: 'einfuegen', tu: p.onEinfuegen })}>
        Einfügen
      </button>
    </div>
  );
}
