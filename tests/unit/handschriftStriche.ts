import type { Stroke } from '../../src/ink/types';
import { kaestchen } from '../../src/pages/handschrift';

// Erfundene Striche auf dem Alphabet-Blatt, für die Tests der Zeichen und der Schriftdatei.

type Ort = readonly [number, number];

/** Ein Strich durch die Orte (Seiteneinheiten), überall gleich breit. */
export function strich(id: string, orte: readonly Ort[], tool: Stroke['tool'] = 'kugel'): Stroke {
  const color = tool === 'textmarker' ? 'gelb' : tool === 'bleistift' ? 'grau' : 'schwarz';
  return { id, tool, color, widthMm: 0.2, t: 1, w: 1.2, pts: orte.map(([x, y]) => ({ x, y, w: 1.2 })) };
}

/** Kästchen 0 ('a'): waagrecht, 10 Einheiten über der Grundlinie 228. */
export const linie = strich('linie', [[110, 218], [130, 218]]);

/** Ein kleiner Bogen im Kästchen `i`. */
export function bogen(id: string, i: number): Stroke {
  const [x, y] = kaestchen(i);
  const orte = Array.from({ length: 13 }, (_, k): Ort => {
    const a = (k / 12) * Math.PI * 1.5;
    return [x + 42 + 18 * Math.cos(a), y + 63 + 18 * Math.sin(a)];
  });
  return strich(id, orte);
}

/** Jedes Kästchen mit drei Zickzack-Strichen zu je 80 Punkten: gerade, gewellt und mit der Füllfeder. */
export function vollesBlatt(): Stroke[] {
  return Array.from({ length: 89 }, (_, i) => {
    const [x, y] = kaestchen(i);
    return [0, 1, 2].map((n) => {
      const orte = Array.from({ length: 80 }, (_, k): Ort => {
        const zack = Math.abs((k % 32) - 16) / 16;
        const welle = n ? 2 * Math.sin(k / 3) : 0;
        return [x + 10 + (k * 64) / 79, y + 40 + n * 8 + 40 * zack + welle];
      });
      const s = strich(`voll-${i}-${n}`, orte, n === 2 ? 'fueller' : 'kugel');
      if (n === 2) s.pts.forEach((p, k) => (p.w = 1.5 + Math.sin(k / 7)));
      return s;
    });
  }).flat();
}
