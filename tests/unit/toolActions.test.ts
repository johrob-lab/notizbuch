import { expect, test } from 'vitest';
import { INK, MARKER } from '../../src/ink/types';
import { DEFAULT_INK } from '../../src/lib/settings';
import { toolActions } from '../../src/ui/toolActions';

const ink = { ...DEFAULT_INK };
const base = { ink, canWrite: true, canUndo: true, canRedo: false, canBack: true, canForward: true, stepLabels: ['Voriger Tag', 'Nächster Tag'] as [string, string] };

test('pen shows colours and widths inside, everything else outside', () => {
  const { inner, outer } = toolActions(base);
  expect(inner.map((b) => b.label)).toEqual(['Schwarz', 'Blau', 'Rot (offen)', 'Grün (erledigt)', 'Fein (0,1 mm)', 'Mittel (0,2 mm)', 'Breit (0,4 mm)']);
  expect(outer.map((b) => b.label)).toEqual(['Kugelschreiber', 'Fineliner', 'Füllfeder', 'Textmarker', 'Radierer', 'Lasso', 'Rückgängig', 'Wiederholen', 'Voriger Tag', 'Heute', 'Nächster Tag', 'Ganze Seite', 'Vollbild aus']);
  expect(inner.find((b) => b.label === 'Schwarz')!.pressed).toBe(true);
  expect(outer.find((b) => b.label === 'Wiederholen')!.disabled).toBe(true);
  expect(outer.filter((b) => b.keepsOpen).map((b) => b.label)).toEqual(['Rückgängig', 'Wiederholen']);
});

test('there are four pens, the eraser and the lasso, and the chosen pen is pressed', () => {
  const { outer } = toolActions({ ...base, ink: { ...ink, pen: 'fueller' } });
  expect(outer.slice(0, 6).map((b) => b.key)).toEqual(['pen:kugel', 'pen:fineliner', 'pen:fueller', 'pen:textmarker', 'tool:eraser', 'tool:lasso']);
  expect(outer).toHaveLength(13);
  expect(outer.slice(0, 3).map((b) => b.action)).toEqual([
    { kind: 'pen', pen: 'kugel' },
    { kind: 'pen', pen: 'fineliner' },
    { kind: 'pen', pen: 'fueller' },
  ]);
  expect(outer.filter((b) => b.pressed).map((b) => b.key)).toEqual(['pen:fueller']);
});

test('with the lasso the ring offers it right after the eraser and has no inner buttons', () => {
  const lasso = toolActions({ ...base, ink: { ...ink, tool: 'lasso' } });
  expect(lasso.inner).toEqual([]);
  const at = lasso.outer.findIndex((b) => b.key === 'tool:eraser');
  expect(lasso.outer[at + 1]).toEqual({ key: 'tool:lasso', action: { kind: 'tool', tool: 'lasso' }, group: 'werkzeug', label: 'Lasso', pressed: true });
  const pen = toolActions({ ...base, ink: { ...ink, tool: 'pen' } });
  expect(pen.inner).not.toEqual([]);
  expect(pen.outer.find((b) => b.key === 'tool:lasso')).toEqual({ key: 'tool:lasso', action: { kind: 'tool', tool: 'lasso' }, group: 'werkzeug', label: 'Lasso', pressed: false });
});

test('eraser shows sizes and modes inside', () => {
  const { inner } = toolActions({ ...base, ink: { ...ink, tool: 'eraser', eraserSize: 'gross', eraserMode: 'stueck' } });
  expect(inner.map((b) => b.label)).toEqual(['Radierer klein', 'Radierer mittel', 'Radierer groß', 'Ganzer Strich', 'Nur Stück']);
  expect(inner.filter((b) => b.pressed).map((b) => b.label)).toEqual(['Radierer groß', 'Nur Stück']);
});

test('without writing only paging and the view are offered', () => {
  const { inner, outer } = toolActions({ ...base, canWrite: false, canForward: false });
  expect(inner).toEqual([]);
  expect(outer.map((b) => b.label)).toEqual(['Voriger Tag', 'Heute', 'Nächster Tag', 'Ganze Seite', 'Vollbild aus']);
  expect(outer.find((b) => b.label === 'Nächster Tag')!.disabled).toBe(true);
});

test('keys are unique', () => {
  const { inner, outer } = toolActions(base);
  const keys = [...inner, ...outer].map((b) => b.key);
  expect(new Set(keys).size).toBe(keys.length);
});

test('Frag Claude sits right after Ganze Seite', () => {
  const { outer } = toolActions({ ...base, canAsk: true });
  const fit = outer.findIndex((b) => b.key === 'fit');
  expect(outer[fit + 1]).toEqual({ key: 'ask', action: { kind: 'ask' }, group: 'ansicht', label: 'Frag Claude' });
  const hasAsk = (o: Parameters<typeof toolActions>[0]) => toolActions(o).outer.some((b) => b.key === 'ask');
  expect(hasAsk({ ...base, canAsk: false })).toBe(false);
  expect(hasAsk(base)).toBe(false);
  expect(hasAsk({ ...base, canWrite: false, canAsk: true })).toBe(false);
});

test('Prüfen sits right after Frag Claude, pressed when it is on, and only with Frag Claude and writing', () => {
  const on = toolActions({ ...base, canAsk: true, pruefenAn: true }).outer;
  const ask = on.findIndex((b) => b.key === 'ask');
  expect(on[ask + 1]).toEqual({ key: 'pruefen', action: { kind: 'pruefen' }, group: 'ansicht', label: 'Prüfen', pressed: true });
  expect(on[ask + 2].key).toBe('exit');
  const check = (o: Parameters<typeof toolActions>[0]) => toolActions(o).outer.find((b) => b.key === 'pruefen');
  expect(check({ ...base, canAsk: true, pruefenAn: false })?.pressed).toBe(false);
  expect(check({ ...base, canAsk: false, pruefenAn: true })).toBeUndefined();
  expect(check({ ...base, pruefenAn: true })).toBeUndefined();
  expect(check({ ...base, canWrite: false, canAsk: true, pruefenAn: true })).toBeUndefined();
  // Ohne Mitleser (keine Angabe zu „Prüfen“) gibt es den Knopf auch nicht.
  expect(check({ ...base, canAsk: true })).toBeUndefined();
});

test('a paused Prüfen says why in its title', () => {
  const check = (pause: string | null) => toolActions({ ...base, canAsk: true, pruefenAn: true, pruefenPause: pause }).outer.find((b) => b.key === 'pruefen')!;
  expect(check('Der KI-Schlüssel passt nicht.').pausiert).toBe('Prüfen pausiert: Der KI-Schlüssel passt nicht.');
  expect(check('Der KI-Schlüssel passt nicht.').label).toBe('Prüfen');
  expect(check(null).pausiert).toBeUndefined();
  // Ist „Prüfen“ aus, zeigt der Knopf die Pause nicht.
  expect(toolActions({ ...base, canAsk: true, pruefenAn: false, pruefenPause: 'Der KI-Schlüssel passt nicht.' }).outer.find((b) => b.key === 'pruefen')!.pausiert).toBeUndefined();
  const all = toolActions({ ...base, canAsk: true, pruefenAn: true, pruefenPause: 'Pause' });
  const keys = [...all.inner, ...all.outer].map((b) => b.key);
  expect(new Set(keys).size).toBe(keys.length);
});

test('with the highlighter the inner buttons are its four colours and three widths', () => {
  const { inner } = toolActions({ ...base, ink: { ...ink, pen: 'textmarker', markerColor: 'rosa', markerWidth: 'breit' } });
  expect(inner.map((b) => b.key)).toEqual([
    'markerColor:gelb', 'markerColor:hellgruen', 'markerColor:rosa', 'markerColor:orange', 'markerWidth:schmal', 'markerWidth:mittel', 'markerWidth:breit',
  ]);
  expect(inner.map((b) => b.label)).toEqual(['Gelb', 'Grün', 'Rosa', 'Orange', 'Schmal (3 mm)', 'Mittel (4,5 mm)', 'Breit (6 mm)']);
  expect(inner.map((b) => b.group)).toEqual(['farbe', 'farbe', 'farbe', 'farbe', 'breite', 'breite', 'breite']);
  expect(inner.filter((b) => b.pressed).map((b) => b.key)).toEqual(['markerColor:rosa', 'markerWidth:breit']);
  // Mit dem Radierer gilt weiter dessen Wahl, auch wenn der Textmarker der Stift ist.
  expect(toolActions({ ...base, ink: { ...ink, pen: 'textmarker', tool: 'eraser' } }).inner.map((b) => b.key)[0]).toBe('eraserSize:klein');
});

test('the pens come in order with the highlighter fourth, each with its colour', () => {
  const { outer } = toolActions({ ...base, ink: { ...ink, color: 'blau' } });
  expect(outer.slice(0, 6).map((b) => b.key)).toEqual(['pen:kugel', 'pen:fineliner', 'pen:fueller', 'pen:textmarker', 'tool:eraser', 'tool:lasso']);
  expect(outer.find((b) => b.key === 'pen:textmarker')!.farbe).toBe(MARKER.gelb);
  expect(outer.find((b) => b.key === 'pen:kugel')!.farbe).toBe(INK.blau);
});
