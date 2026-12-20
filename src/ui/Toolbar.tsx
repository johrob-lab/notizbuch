import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import type { GestureFilter } from '../ink/gestures';
import { PEN_CHOICES, PEN_NAMES, type PenKind } from '../ink/pens';
import { INK, MARKER, type InkColor, type MarkerColor, type MarkerWidth, type WidthName } from '../ink/types';
import type { EraserMode, EraserSize } from '../lib/settings';
import type { ButtonRect } from './FuellerPanel';
import { PEN_ART, StiftBild } from './StiftBild';
import { useLeistenKnopf, type Pressable } from './pointerBits';
import { COLORS, ERASER_MODES, ERASER_SIZES, MARKER_BREITEN, MARKER_FARBEN, WIDTHS, markerMm, mm, type Tool } from './toolChoices';

export type { Tool };

type Props = {
  tool: Tool;
  pen: PenKind;
  color: InkColor;
  width: WidthName;
  /** Farbe und Breite des Textmarkers: Sie zeigt die Leiste, solange er der gewählte Stift ist. */
  markerColor: MarkerColor;
  markerWidth: MarkerWidth;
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
  onMarkerColor(color: MarkerColor): void;
  onMarkerWidth(width: MarkerWidth): void;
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
              class="tb stift"
              type="button"
              aria-pressed={chosen}
              aria-expanded={k === 'fueller' && chosen ? p.fuellerOpen : undefined}
              aria-label={PEN_NAMES[k]}
              title={PEN_NAMES[k]}
              {...knopf({ key: `stift-${k}`, run: () => stiftWaehlen(k) })}
            >
              <StiftBild art={PEN_ART[k]} farbe={k === 'textmarker' ? MARKER[p.markerColor] : INK[p.color]} gewaehlt={chosen} />
            </button>
          );
        })}
        <button
          class="tb stift"
          type="button"
          aria-pressed={p.tool === 'eraser'}
          aria-label="Radierer"
          title="Radierer"
          {...knopf({ key: 'radierer', run: () => p.onTool('eraser') })}
        >
          <StiftBild art="radierer" farbe={INK[p.color]} gewaehlt={p.tool === 'eraser'} />
        </button>
        <button
          class="tb stift"
          type="button"
          aria-pressed={p.tool === 'lasso'}
          aria-label="Lasso"
          title="Lasso"
          {...knopf({ key: 'lasso', run: () => p.onTool('lasso') })}
        >
          <StiftBild art="lasso" farbe={INK[p.color]} gewaehlt={p.tool === 'lasso'} />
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
      ) : p.pen === 'textmarker' ? (
        <>
          <Group label="Farbe">
            {MARKER_FARBEN.map((c) => (
              <button
                key={c.id}
                class="tb swatch"
                type="button"
                aria-pressed={p.markerColor === c.id}
                aria-label={c.label}
                title={c.label}
                {...knopf({ key: `marker-farbe-${c.id}`, run: () => p.onMarkerColor(c.id) })}
              >
                <span style={{ background: MARKER[c.id] }} />
              </button>
            ))}
          </Group>
          <div class="sep" aria-hidden="true" />
          <Group label="Breite">
            {MARKER_BREITEN.map((w) => (
              <button
                key={w.id}
                class="tb"
                type="button"
                aria-pressed={p.markerWidth === w.id}
                aria-label={`${w.name} (${markerMm(w.id)})`}
                title={`${w.name} (${markerMm(w.id)})`}
                {...knopf({ key: `marker-breite-${w.id}`, run: () => p.onMarkerWidth(w.id) })}
              >
                <span class="dot markerdot" style={{ width: `${w.dot}px`, height: `${w.dot}px`, background: MARKER[p.markerColor] }} />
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
