import type { JSX } from 'preact';
import type { PenKind } from '../ink/pens';
import type { Tool } from './toolChoices';

// Die Stiftbilder: kleine, dunkle Vektorzeichnungen im Stil einer Werkzeugpalette, damit man jedes Werkzeug auf einen Blick erkennt.
// Eigene Zeichnungen, aufrecht, die Spitze oben. Maße in Einheiten eines Stifts von 26 Breite (Entwurf im Konzept zu Paket 39).
// Keine Verläufe und keine `id`s: Dasselbe Bild steht mehrmals auf der Seite.

/** Welche Zeichnung ein Werkzeug hat. */
export type StiftArt = 'kugel' | 'fineliner' | 'fueller' | 'textmarker' | 'radierer' | 'lasso';

/** Die Zeichnung je Stift. Der Bleistift ist nicht wählbar und zeigt den Kugelschreiber. Als `Record`: Ein neuer Stift braucht hier ein Bild. */
export const PEN_ART: Record<PenKind, StiftArt> = { kugel: 'kugel', fineliner: 'fineliner', fueller: 'fueller', bleistift: 'kugel', textmarker: 'textmarker' };

/** Die Zeichnung des Werkzeugs, das gilt: Radierer und Lasso haben ihre eigene, sonst die des Stifts. */
export function stiftArt(tool: Tool, pen: PenKind): StiftArt {
  return tool === 'eraser' ? 'radierer' : tool === 'lasso' ? 'lasso' : PEN_ART[pen];
}

const KOERPER = '#2b2b2e';
const LICHT = '#3d3d42';
const RAND = '#c9ccd2';
/** Unterkante des Körpers: Das Bild schneidet ab. */
const UNTEN = 70;

/** Die Feder der Füllfeder (von Hannes am 20.12.2026 abgenommen). */
export const FEDER =
  'M8.5,24 C7.5,21 5,17.5 5,14.5 C5,12.5 8.5,11.5 10.5,6.5 C11.5,4 12.2,2 12.5,1 L13.5,1 C13.8,2 14.5,4 15.5,6.5 C17.5,11.5 21,12.5 21,14.5 C21,17.5 18.5,21 17.5,24 Z';
const FEDER_GLANZ = 'M8.5,24 C7.5,21 5,17.5 5,14.5 C5,12.5 8.5,11.5 10.5,6.5 C11.5,4 12.2,2 12.5,1 L13,1 L13,24 Z';
const FEDER_SCHATTEN = 'M17.5,24 C18.5,21 21,17.5 21,14.5 L19.8,14.5 C19.8,17.2 17.6,20.6 16.5,24 Z';

/** Körper mit Lichtkante, ab `von` bis zur Unterkante, von `x1` bis `x2`. */
function Koerper({ von, x1 = 4, x2 = 22 }: { von: number; x1?: number; x2?: number }) {
  return (
    <>
      <rect x={x1} y={von} width={x2 - x1} height={UNTEN - von} fill={KOERPER} />
      <rect x={x1 + 2} y={von} width={2} height={UNTEN - von} fill={LICHT} />
    </>
  );
}

/** Der Ring in der Farbe des Stifts, mit hellem Rand: So sieht man auch Schwarz auf dem dunklen Körper. */
function Ring({ y, hoch, farbe, x1 = 4, x2 = 22 }: { y: number; hoch: number; farbe: string; x1?: number; x2?: number }) {
  return <rect x={x1} y={y} width={x2 - x1} height={hoch} fill={farbe} stroke={RAND} stroke-width={0.6} />;
}

function Zeichnung({ art, farbe }: { art: StiftArt; farbe: string }) {
  switch (art) {
    case 'kugel':
      return (
        <>
          <Koerper von={24} />
          <polygon points="4,24 22,24 15,9 11,9" fill={LICHT} />
          <polygon points="11,9 15,9 13,3" fill={farbe} stroke={RAND} stroke-width={0.6} stroke-linejoin="round" />
          <Ring y={38} hoch={3} farbe={farbe} />
        </>
      );
    case 'fineliner':
      return (
        <>
          <Koerper von={24} />
          <rect x={8} y={13} width={10} height={11} fill={LICHT} />
          <line x1={13} y1={4} x2={13} y2={13} stroke="#b8b8bc" stroke-width={1.6} stroke-linecap="round" />
          <Ring y={38} hoch={3} farbe={farbe} />
        </>
      );
    case 'fueller':
      return (
        <>
          <Koerper von={34} />
          <rect x={6} y={26} width={14} height={9} fill="#1d1d20" />
          <path d={FEDER} fill="#b4b8bf" />
          <path d={FEDER_GLANZ} fill="#dde0e4" />
          <path d={FEDER_SCHATTEN} fill="#9a9ea6" />
          <line x1={13} y1={2} x2={13} y2={13.5} stroke="#1b1b1e" stroke-width={0.6} />
          <circle cx={13} cy={14} r={1.6} fill="#1b1b1e" />
          <rect x={7} y={23.5} width={12} height={3} fill="#111113" />
          <Ring y={44} hoch={3} farbe={farbe} />
        </>
      );
    case 'textmarker':
      return (
        <>
          <Koerper von={24} x1={3} x2={23} />
          <polygon points="6,24 20,24 20,8 6,15" fill={farbe} stroke={RAND} stroke-width={0.6} stroke-linejoin="round" />
          <Ring y={38} hoch={4} farbe={farbe} x1={3} x2={23} />
        </>
      );
    case 'radierer':
      return (
        <>
          <Koerper von={24} />
          <rect x={4} y={8} width={18} height={17} rx={4} fill="#f2a5a5" />
        </>
      );
    case 'lasso':
      return (
        <>
          <Koerper von={24} />
          <polygon points="4,24 22,24 13,4" fill={LICHT} />
          <path d="M7,23 L11.5,14 M11,23 L14.5,16 M15,23 L17,19" stroke="#7a7a80" stroke-width={1.4} stroke-linecap="round" fill="none" />
        </>
      );
  }
}

type Props = {
  art: StiftArt;
  /** Die Farbe von Ring und Spitze (Hex). Radierer und Lasso haben keinen Ring. */
  farbe: string;
  /** Der gewählte Stift steht höher als die anderen (nur im großen Bild). */
  gewaehlt?: boolean;
  /** Das kleine Bild für Rad, Lasche und Schnellwechsel: nie verschoben. */
  klein?: boolean;
  /** Heller Rand, damit sich der Stift auf der dunkelgrünen Scheibe des Schnellwechsels abhebt. */
  rand?: boolean;
};

export function StiftBild({ art, farbe, gewaehlt, klein, rand }: Props): JSX.Element {
  const klasse = `stiftbild${klein ? ' klein' : ''}${rand ? ' mit-rand' : ''}`;
  return (
    <svg class={klasse} data-stift={art} viewBox={klein ? '0 0 26 50' : '0 0 26 58'} aria-hidden="true">
      <g transform={klein || gewaehlt ? undefined : 'translate(0 10)'}>
        <Zeichnung art={art} farbe={farbe} />
      </g>
    </svg>
  );
}
