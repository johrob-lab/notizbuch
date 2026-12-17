import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import type { GestureFilter } from '../ink/gestures';
import { PEN_CHOICES, PEN_NAMES, type PenKind } from '../ink/pens';
import { INK, type InkColor, type WidthName } from '../ink/types';
import type { EraserMode, EraserSize } from '../lib/settings';
import type { ButtonRect } from './FuellerPanel';
import { useLeistenKnopf, type Pressable } from './pointerBits';
import { COLORS, ERASER_MODES, ERASER_SIZES, WIDTHS, mm, type Tool } from './toolChoices';

export type { Tool };

type Props = {
  tool: Tool;
  pen: PenKind;
  color: InkColor;
  width: WidthName;
  canUndo: boolean;
  canRedo: boolean;
  eraserSize: EraserSize;
  eraserMode: EraserMode;
  onTool(tool: Tool): void;
  /** Ein Stift wurde angetippt. `from` ist das Rechteck seines Knopfs: Darunter öffnet ein zweiter Tipp das Fenster der Füllfeder. */
  onPen(pen: PenKind, from: ButtonRect): void;
  /** Das Regler-Fenster der Füllfeder ist offen. Ihr Knopf sagt es (`aria-expanded`), solange sie gewählt ist: Dann öffnet und schließt er es. */
  fuellerOpen: boolean;
  onEraserSize(size: EraserSize): void;
  onEraserMode(mode: EraserMode): void;
  onColor(color: InkColor): void;
  onWidth(width: WidthName): void;
  onUndo(): void;
  onRedo(): void;
  /**
   * Die ganze Seitenbreite auf den Bildschirm: der Weg zurück, wenn man sich hineingezoomt oder die Seite weggeschoben hat.
   * Wo es keine Werkzeugleiste gibt (Firmen-PC, Seite nicht lesbar oder nicht geladen), hat `PageView` einen eigenen Knopf dafür.
   */
  onFit(): void;
  /** Das Tor gegen Handballen der Seite: Der Stift auf einem Knopf meldet ihm sein Aufsetzen und Abheben. */
  filter: GestureFilter;
};

/** Ein Knopf der Leiste und was er tut, wenn er auslöst. */
type Knopf = Pressable & { run(): void };

/** Symbole als Pfade, 24 x 24. */
export const ICONS = {
  pen: 'M4 20l1-4L16.5 4.5a2 2 0 0 1 2.8 0l.2.2a2 2 0 0 1 0 2.8L8 19z M14 7l3 3',
  // schräg wie ein Stift im Griff: Kugelschreiber mit Clip. Die anderen drei stehen aufrecht, damit man sie auch klein auseinanderhält.
  // Fineliner: Schaft mit Kappenlinie und stumpfer, breiter Spitze
  fineliner: 'M8 3h8v11l-2.2 6.5h-3.6L8 14z M8 8h8',
  // Füllfeder: Feder mit Atemloch und Schlitz bis zur Spitze
  fueller: 'M9 3h6l2.5 8.5c0 3.4-2.6 6.4-5.5 9.5c-2.9-3.1-5.5-6.1-5.5-9.5z M12 9.6a1.3 1.3 0 1 0 0 2.6a1.3 1.3 0 1 0 0-2.6 M12 12.2V21',
  // Bleistift: sechskantiger Schaft (die Kante in der Mitte), gespitzter Kegel mit Mine
  bleistift: 'M8 3h8v12l-4 6-4-6z M8 7h8 M12 7v8 M10.1 18h3.8',
  eraser: 'M14.6 4.6a2 2 0 0 1 2.8 0l2 2a2 2 0 0 1 0 2.8L11 17.8H7l-2.4-2.4a2 2 0 0 1 0-2.8z M9.5 9.7l5 5 M11 17.8h8.5',
  // Lasso: gestrichelte Schlinge mit kurzem Schwanz
  lasso: 'M20 10A8 5.5 0 0 1 18.1 13.5 M16 14.8A8 5.5 0 0 1 10.6 15.4 M8 14.8A8 5.5 0 0 1 4.5 11.9 M4 10A8 5.5 0 0 1 5.9 6.5 M8 5.2A8 5.5 0 0 1 13.4 4.6 M16 5.2A8 5.5 0 0 1 19.5 8.1 M7.4 15.3c-.9 1.5-1.2 3.1-.6 4.7',
  undo: 'M9 14L4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'M15 14l5-5-5-5 M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  // vier Ecken, die nach außen zeigen: die Seite im ganzen Bild
  fit: 'M4 9V5a1 1 0 0 1 1-1h4 M15 4h4a1 1 0 0 1 1 1v4 M20 15v4a1 1 0 0 1-1 1h-4 M9 20H5a1 1 0 0 1-1-1v-4',
  // drei Punkte: mehr dahinter (das Rad, wenn es kein Werkzeug zu wechseln gibt)
  menu: 'M4.8 12a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0 M10.8 12a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0 M16.8 12a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0',
  // „Frag Claude“: ein großer und zwei kleine Funken, nicht das Logo von Claude
  funken: 'M10 6Q10 13 17 13Q10 13 10 20Q10 13 3 13Q10 13 10 6Z M18 2Q18 5 21 5Q18 5 18 8Q18 5 15 5Q18 5 18 2Z M19.5 16Q19.5 18.5 22 18.5Q19.5 18.5 19.5 21Q19.5 18.5 17 18.5Q19.5 18.5 19.5 16Z',
  // „Prüfen“: ein Haken über einer Wellenlinie, wie die Marke unter einem Schreibfehler
  pruefen: 'M6 9.5l3.5 3.5L18 4.5 M3 18.5q2.25-3 4.5 0t4.5 0t4.5 0t4.5 0',
  // „Antworten“ an einem Punkt im Morgenbriefing: eine Sprechblase
  antwort: 'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
};

export type IconName = keyof typeof ICONS;

/** Das Symbol je Stift. Der Kugelschreiber behält `pen`. */
export const PEN_ICON: Record<PenKind, IconName> = { kugel: 'pen', fineliner: 'fineliner', fueller: 'fueller', bleistift: 'bleistift' };

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

function Group({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="grp" role="group" aria-label={label}>
      {children}
    </div>
  );
}

/**
 * Werkzeugleiste: drei Stifte und Radierer, vier Farben und drei Breiten (beim Radierer drei Größen und zwei Arten), Rückgängig und
 * Wiederholen, ganze Seite. Der Stift löst jeden Knopf beim Abheben aus, Tastatur, Maus und Finger über den Klick (`useLeistenKnopf`).
 */
export function Toolbar(p: Props) {
  const knopf = useLeistenKnopf(p.filter, (b: Knopf) => b.run());
  /** Die Knöpfe der Stifte: `onPen` braucht das Rechteck des Knopfs, darunter öffnet das Fenster der Füllfeder. */
  const stifte = useRef<Partial<Record<PenKind, HTMLButtonElement | null>>>({});
  const stiftWaehlen = (k: PenKind) => {
    const el = stifte.current[k];
    if (el) p.onPen(k, el.getBoundingClientRect());
  };
  return (
    <div class="werkzeuge" role="toolbar" aria-label="Werkzeuge">
      <Group label="Werkzeug">
        {PEN_CHOICES.map((k) => {
          const chosen = p.tool === 'pen' && p.pen === k;
          return (
            <button
              key={k}
              ref={(el) => {
                stifte.current[k] = el;
              }}
              class="tb"
              type="button"
              aria-pressed={chosen}
              aria-expanded={k === 'fueller' && chosen ? p.fuellerOpen : undefined}
              aria-label={PEN_NAMES[k]}
              title={PEN_NAMES[k]}
              {...knopf({ key: `stift-${k}`, run: () => stiftWaehlen(k) })}
            >
              <Icon name={PEN_ICON[k]} />
            </button>
          );
        })}
        <button
          class="tb"
          type="button"
          aria-pressed={p.tool === 'eraser'}
          aria-label="Radierer"
          title="Radierer"
          {...knopf({ key: 'radierer', run: () => p.onTool('eraser') })}
        >
          <Icon name="eraser" />
        </button>
        <button
          class="tb"
          type="button"
          aria-pressed={p.tool === 'lasso'}
          aria-label="Lasso"
          title="Lasso"
          {...knopf({ key: 'lasso', run: () => p.onTool('lasso') })}
        >
          <Icon name="lasso" />
        </button>
      </Group>
      <div class="sep" aria-hidden="true" />
      {p.tool === 'lasso' ? null : p.tool === 'eraser' ? (
        <>
          <Group label="Radiergröße">
            {ERASER_SIZES.map((z) => (
              <button
                key={z.id}
                class="tb"
                type="button"
                aria-pressed={p.eraserSize === z.id}
                aria-label={z.name}
                title={z.name}
                {...knopf({ key: `groesse-${z.id}`, run: () => p.onEraserSize(z.id) })}
              >
                <span class="ring" style={{ width: `${z.dot}px`, height: `${z.dot}px` }} />
              </button>
            ))}
          </Group>
          <div class="sep" aria-hidden="true" />
          <Group label="Radierart">
            {ERASER_MODES.map((m) => (
              <button
                key={m.id}
                class="tb text"
                type="button"
                aria-pressed={p.eraserMode === m.id}
                aria-label={m.name}
                title={m.name}
                {...knopf({ key: `art-${m.id}`, run: () => p.onEraserMode(m.id) })}
              >
                <span class="lang">{m.name}</span>
                <span class="kurz">{m.kurz}</span>
              </button>
            ))}
          </Group>
        </>
      ) : (
        <>
      <Group label="Farbe">
        {COLORS.map((c) => (
          <button
            key={c.id}
            class="tb swatch"
            type="button"
            aria-pressed={p.color === c.id}
            aria-label={c.label}
            title={c.label}
            {...knopf({ key: `farbe-${c.id}`, run: () => p.onColor(c.id) })}
          >
            <span style={{ background: INK[c.id] }} />
          </button>
        ))}
      </Group>
      <div class="sep" aria-hidden="true" />
      <Group label="Breite">
        {WIDTHS.map((w) => (
          <button
            key={w.id}
            class="tb"
            type="button"
            aria-pressed={p.width === w.id}
            aria-label={`${w.name} (${mm(w.id)})`}
            title={`${w.name} (${mm(w.id)})`}
            {...knopf({ key: `breite-${w.id}`, run: () => p.onWidth(w.id) })}
          >
            <span class="dot" style={{ width: `${w.dot}px`, height: `${w.dot}px` }} />
          </button>
        ))}
      </Group>
        </>
      )}
      {/* Mit dem Lasso folgt der Verlauf gleich auf die Trennlinie nach den Werkzeugen. */}
      {p.tool !== 'lasso' && <div class="sep" aria-hidden="true" />}
      <Group label="Verlauf">
        <button
          class="tb"
          type="button"
          aria-label="Rückgängig"
          title="Rückgängig"
          disabled={!p.canUndo}
          {...knopf({ key: 'rueckgaengig', disabled: !p.canUndo, run: p.onUndo })}
        >
          <Icon name="undo" />
        </button>
        <button
          class="tb"
          type="button"
          aria-label="Wiederholen"
          title="Wiederholen"
          disabled={!p.canRedo}
          {...knopf({ key: 'wiederholen', disabled: !p.canRedo, run: p.onRedo })}
        >
          <Icon name="redo" />
        </button>
      </Group>
      <div class="sep" aria-hidden="true" />
      <Group label="Ansicht">
        <button class="tb" type="button" aria-label="Ganze Seite" title="Ganze Seite" {...knopf({ key: 'ganze-seite', run: p.onFit })}>
          <Icon name="fit" />
        </button>
      </Group>
    </div>
  );
}
