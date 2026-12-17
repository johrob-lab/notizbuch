import { h, render } from 'preact';
import { expect, test } from 'vitest';
import { GestureFilter } from '../../src/ink/gestures';
import { LassoMenue, menueOrt } from '../../src/ui/LassoMenue';

test('the menu sits centred above the anchor, inside the stage', () => {
  expect(menueOrt([200, 300, 400, 380], 8, { w: 100, h: 50 }, { w: 1000, h: 800 })).toEqual({ x: 250, y: 242 });
  expect(menueOrt([0, 300, 40, 380], 8, { w: 100, h: 50 }, { w: 1000, h: 800 })).toEqual({ x: 8, y: 242 });
  expect(menueOrt([950, 300, 1000, 380], 8, { w: 100, h: 50 }, { w: 1000, h: 800 })).toEqual({ x: 892, y: 242 });
});

test('without room above, the menu goes below the anchor', () => {
  expect(menueOrt([200, 20, 400, 80], 8, { w: 100, h: 50 }, { w: 1000, h: 800 })).toEqual({ x: 250, y: 88 });
  expect(menueOrt([200, 20, 400, 790], 8, { w: 100, h: 50 }, { w: 1000, h: 800 })).toEqual({ x: 250, y: 742 });
});

/** Zeichnet das Menü der Auswahl mit den gegebenen Zusatz-Props und gibt die Beschriftungen aller Knöpfe zurück. */
function knoepfe(extra: Record<string, unknown>): string[] {
  const root = document.createElement('div');
  document.body.append(root);
  render(
    h(LassoMenue, {
      auswahl: { box: [0, 0, 10, 10], zug: false },
      ansicht: { s: 1, x: 0, y: 0 },
      buehne: { w: 800, h: 800 },
      filter: new GestureFilter(),
      onAusschneiden() {},
      onKopieren() {},
      onLoeschen() {},
      onFarbe() {},
      onBild() {},
      ...extra,
    }),
    root,
  );
  const namen = [...root.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? '');
  render(null, root);
  root.remove();
  return namen;
}

test('the menu shows the second row', () => {
  expect(knoepfe({ onText() {}, onFragen() {} })).toEqual([
    'Ausschneiden', 'Kopieren', 'Löschen', 'Schwarz', 'Blau', 'Rot', 'Grün', 'Als Bild kopieren', 'Als Text kopieren', 'Claude fragen',
  ]);
  expect(knoepfe({})).toEqual(['Ausschneiden', 'Kopieren', 'Löschen', 'Schwarz', 'Blau', 'Rot', 'Grün', 'Als Bild kopieren']);
  expect(knoepfe({ nurKopieren: true, onText() {}, onFragen() {} })).toEqual(['Als Bild kopieren', 'Als Text kopieren', 'Claude fragen']);
  expect(knoepfe({ nurKopieren: true })).toEqual(['Als Bild kopieren']);
});
