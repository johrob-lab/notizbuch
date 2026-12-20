import { beforeEach, expect, test } from 'vitest';
import { ablageVon, auswahlBox, auswahlIn, bestaetigungenUmfaerben, bestaetigungenUmziehen, einfuegeUmbau, FAKTOR, freiVonKarten, herkunftVon, KEIN_UMBAU, keinUmbau, klemmeFaktor, klemmeVersatz, kopienAus, schluesselUmziehen, umbauBox, umbauen, umbauPunkt, umbauRect, type AblageInhalt } from '../../src/ink/lasso';
import { storedForm } from '../../src/ink/svg';
import type { Stroke } from '../../src/ink/types';

function strich(id: string, pts: [number, number][], o: Partial<Stroke> = {}): Stroke {
  return { id, tool: 'kugel', color: 'schwarz', widthMm: 0.2, t: 1000, w: 1.2, pts: pts.map(([x, y]) => ({ x, y, w: 1.2 })), ...o };
}
const QUADRAT = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
const FELDER = [{ id: 'oben', rect: [0, 0, 500, 500] as [number, number, number, number] }, { id: 'unten', rect: [0, 600, 500, 500] as [number, number, number, number] }];
let n = 0;
const neueId = () => `neu${++n}`;
beforeEach(() => { n = 0; });

test('selects strokes with more than half their length inside the loop, in page order', () => {
  const ganz = strich('ganz', [[10, 10], [90, 10]]);
  const mehr = strich('mehr', [[20, 50], [140, 50]]);
  const weniger = strich('weniger', [[60, 80], [180, 80]]);
  const punkt = strich('punkt', [[20, 90]]);
  const draussen = strich('draussen', [[120, 120]]);
  expect(auswahlIn([weniger, ganz, mehr, punkt, draussen], QUADRAT)).toEqual(['ganz', 'mehr', 'punkt']);
});

test('a loop with fewer than three points or without area selects nothing', () => {
  const s = strich('s', [[10, 10], [20, 10]]);
  expect(auswahlIn([s], [{ x: 0, y: 0 }, { x: 100, y: 100 }])).toEqual([]);
  expect(auswahlIn([s], [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }])).toEqual([]);
});

test('the box covers all points with half the stroke width', () => {
  const b = strich('b', [[50, 5]], { w: 4, pts: [{ x: 50, y: 5, w: 4 }] });
  expect(auswahlBox([strich('a', [[10, 20], [30, 40]]), b])).toEqual([9.4, 3, 52, 40.6]);
});

test('points, boxes and rectangles are scaled about the origin and then shifted', () => {
  const u = { dx: 5, dy: -5, k: 2, ox: 10, oy: 10 };
  expect(umbauPunkt({ x: 20, y: 30 }, u)).toEqual({ x: 35, y: 45 });
  expect(umbauBox([10, 10, 20, 30], u)).toEqual([15, 5, 35, 45]);
  expect(umbauRect([10, 10, 10, 20], u)).toEqual([15, 5, 20, 40]);
});

test('umbauen gives new ids, leaves the originals alone and keeps the time while a stroke stays in its field', () => {
  const a = strich('a', [[10, 10], [20, 20]], { t: 100 });
  const b = strich('b', [[30, 10], [40, 20]], { t: 50 });
  const { striche, ids } = umbauen([a, b], { umbau: { ...KEIN_UMBAU, dy: 20 }, felder: FELDER, jetzt: 9000, neueId });
  expect(striche.map((s) => [s.id, s.t])).toEqual([['neu1', 100], ['neu2', 50]]);
  expect(striche[0].pts.map((p) => [p.x, p.y])).toEqual([[10, 30], [20, 40]]);
  expect([...ids]).toEqual([['a', 'neu1'], ['b', 'neu2']]);
  expect(a.pts[0].y).toBe(10);
});

test('a stroke that lands in another field gets the time of the action, in the order of the old times', () => {
  const a = strich('a', [[10, 10], [20, 20]], { t: 100 });
  const b = strich('b', [[30, 10], [40, 20]], { t: 50 });
  expect(umbauen([a, b], { umbau: { ...KEIN_UMBAU, dy: 700 }, felder: FELDER, jetzt: 9000, neueId }).striche.map((s) => s.t)).toEqual([9001, 9000]);
  const frei = strich('c', [[600, 10], [610, 20]], { t: 70 }); // außerhalb aller Felder: Feld „frei“, vorher wie nachher
  expect(umbauen([frei], { umbau: { ...KEIN_UMBAU, dy: 700 }, felder: FELDER, jetzt: 9000, neueId }).striche[0].t).toBe(70);
});

test('scaling grows points and widths, but no stroke gets thinner than 0.1 mm', () => {
  const breit = strich('b', [], { widthMm: 0.4, w: 2.4, pts: [{ x: 10, y: 10, w: 2.4 }, { x: 20, y: 10, w: 2.4 }] });
  const fein = strich('f', [], { widthMm: 0.1, w: 0.6, pts: [{ x: 10, y: 10, w: 0.6 }, { x: 20, y: 10, w: 0.6 }] });
  const doppelt = umbauen([breit], { umbau: { dx: 0, dy: 0, k: 2, ox: 10, oy: 10 }, felder: [], jetzt: 0, neueId }).striche[0];
  expect(doppelt.widthMm).toBeCloseTo(0.8);
  expect(doppelt.w).toBeCloseTo(4.8);
  expect(doppelt.pts[1].x).toBeCloseTo(30);
  expect(doppelt.pts[1].w).toBeCloseTo(4.8);
  const [klein, kleinFein] = umbauen([breit, fein], { umbau: { dx: 0, dy: 0, k: 0.25, ox: 10, oy: 10 }, felder: [], jetzt: 0, neueId }).striche;
  expect([klein.widthMm, klein.w, klein.pts[1].w].map((v) => Math.round(v * 1000) / 1000)).toEqual([0.1, 0.6, 0.6]);
  expect([kleinFein.widthMm, kleinFein.w, kleinFein.pts[1].w, kleinFein.pts[1].x].map((v) => Math.round(v * 1000) / 1000)).toEqual([0.1, 0.6, 0.6, 12.5]);
});

/** Ein feiner Strich mit leichtem Druck: im Mittel 0,4 Einheiten breit, dünner als 0,1 mm (0,6 Einheiten). */
const duenn = () => strich('d', [], { widthMm: 0.1, w: 0.4, pts: [{ x: 10, y: 10, w: 0.3 }, { x: 20, y: 10, w: 0.5 }] });
const breiten = (s: Stroke) => [s.w, ...s.pts.map((p) => p.w)].map((v) => Math.round(v * 1000) / 1000);

test('a colour change keeps the width of a stroke thinner than 0.1 mm, also of every point', () => {
  const [s] = umbauen([duenn()], { umbau: KEIN_UMBAU, farbe: 'blau', felder: [], jetzt: 0, neueId }).striche;
  expect([s.color, ...breiten(s)]).toEqual(['blau', 0.4, 0.3, 0.5]);
});

test('shrinking stops at 0.1 mm', () => {
  const [s] = umbauen([strich('a', [[10, 10], [20, 10]])], { umbau: { ...KEIN_UMBAU, k: 0.25 }, felder: [], jetzt: 0, neueId }).striche;
  expect(breiten(s)).toEqual([0.6, 0.6, 0.6]);
});

test('shrinking keeps a stroke that is already thinner than 0.1 mm as it is', () => {
  const [s] = umbauen([duenn()], { umbau: { ...KEIN_UMBAU, k: 0.5 }, felder: [], jetzt: 0, neueId }).striche;
  expect(breiten(s)).toEqual([0.4, 0.3, 0.5]);
});

test('the nominal width comes in the precision of the file, at least 0.1 mm', () => {
  const [s] = umbauen([strich('a', [[10, 10], [20, 10]])], { umbau: { ...KEIN_UMBAU, k: 1.37 }, felder: [], jetzt: 0, neueId }).striche;
  expect(s.widthMm).toBe(0.3); // 0,2 mm mal 1,37 sind 0,274 mm, die Datei schreibt eine Nachkommastelle
  const [fein] = umbauen([strich('f', [[10, 10], [20, 10]], { widthMm: 0.1 })], { umbau: { ...KEIN_UMBAU, k: 0.25 }, felder: [], jetzt: 0, neueId }).striche;
  expect(fein.widthMm).toBe(0.1);
});

test('only enlarging makes a stroke thicker', () => {
  const [s] = umbauen([duenn()], { umbau: { ...KEIN_UMBAU, k: 2 }, felder: [], jetzt: 0, neueId }).striche;
  expect(breiten(s)).toEqual([0.8, 0.6, 1]);
});

test('moved and scaled strokes come in the precision of the file', () => {
  const aufHundertstel = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
  const kugel = strich('k', [[10, 10], [20.5, 30.25]]);
  const [k] = umbauen([kugel], { umbau: { ...KEIN_UMBAU, dx: 0.123, dy: 0.456 }, felder: [], jetzt: 0, neueId }).striche;
  expect(k.pts.every((p) => aufHundertstel(p.x) && aufHundertstel(p.y))).toBe(true);
  expect(storedForm(k)).toEqual(k);
  const feder: Stroke = { id: 'f', tool: 'fueller', color: 'blau', widthMm: 0.5, t: 1000, w: 2.5, pts: [{ x: 10.5, y: 10.25, w: 2.1 }, { x: 30.75, y: 15.5, w: 2.9 }] };
  const [f] = umbauen([feder], { umbau: { dx: 0, dy: 0, k: 1.37, ox: 3, oy: 4 }, felder: [], jetzt: 0, neueId }).striche;
  expect(f.pts.every((p) => aufHundertstel(p.x) && aufHundertstel(p.y))).toBe(true);
  expect(storedForm(f)).toEqual(f);
});

test('a colour recolours every stroke but the pencil', () => {
  const blei = strich('p', [[10, 10]], { tool: 'bleistift', color: 'grau' });
  expect(umbauen([strich('a', [[1, 1]]), blei], { umbau: KEIN_UMBAU, farbe: 'blau', felder: [], jetzt: 0, neueId }).striche.map((s) => s.color)).toEqual(['blau', 'grau']);
});

test('recolouring leaves a highlight in its colour', () => {
  const schrift = strich('schrift', [[10, 10], [50, 12]]);
  const marker = strich('marker', [[10, 10], [50, 10]], { tool: 'textmarker', color: 'gelb', widthMm: 4.5, w: 27, pts: [{ x: 10, y: 10, w: 27 }, { x: 50, y: 10, w: 27 }] });
  const { striche } = umbauen([schrift, marker], { umbau: KEIN_UMBAU, farbe: 'rot', felder: [], jetzt: 0, neueId });
  expect(striche.map((s) => [s.tool, s.color])).toEqual([['kugel', 'rot'], ['textmarker', 'gelb']]);
});

test('klemmeVersatz keeps the box on the page but never pushes a box that already sticks out', () => {
  expect(klemmeVersatz([100, 100, 200, 200], 2000, -500)).toEqual({ dx: 992, dy: -100 });
  expect(klemmeVersatz([100, 100, 200, 200], -50, 30)).toEqual({ dx: -50, dy: 30 });
  expect(klemmeVersatz([-2, 100, 50, 200], -10, 0)).toEqual({ dx: 0, dy: 0 });
});

test('klemmeFaktor stays between a quarter and four times and keeps the box on the page', () => {
  expect(klemmeFaktor([100, 100, 200, 200], 10)).toBe(FAKTOR.max);
  expect(klemmeFaktor([100, 100, 200, 200], 0.1)).toBe(FAKTOR.min);
  expect(klemmeFaktor([1000, 100, 1100, 200], 3)).toBeCloseTo(1.92);
});

test('klemmeFaktor lets a box that already sticks out shrink, but neither grow nor shrink by itself', () => {
  // Rechts über den Rand (die Seite ist 1192 breit): Größer geht es nicht weiter hinaus, kleiner schon.
  expect(klemmeFaktor([1100, 100, 1200, 200], 2)).toBe(1);
  expect(klemmeFaktor([1100, 100, 1200, 200], 0.5)).toBe(0.5);
  // Unten über den Rand (die Seite ist 1590 hoch).
  expect(klemmeFaktor([100, 1500, 200, 1600], 3)).toBe(1);
});

test('freiVonKarten checks every point against the rectangles, edges included', () => {
  const karte = [[0, 0, 100, 100]] as const;
  expect(freiVonKarten([strich('a', [[150, 150], [101, 50]])], karte)).toBe(true);
  expect(freiVonKarten([strich('a', [[150, 150], [100, 100]])], karte)).toBe(false);
});

test('einfuegeUmbau centres the box on the point and moves it back onto the page', () => {
  expect(einfuegeUmbau([0, 0, 100, 50], { x: 500, y: 500 })).toEqual({ dx: 450, dy: 475, k: 1, ox: 0, oy: 0 });
  expect(einfuegeUmbau([0, 0, 100, 50], { x: 1180, y: 10 })).toEqual({ dx: 1092, dy: 0, k: 1, ox: 0, oy: 0 });
});

test('ablageVon keeps the field of each stroke and only fully copied confirmations', () => {
  const a = strich('a', [[10, 10], [20, 20]]);
  const b = strich('b', [[10, 700], [20, 720]]);
  const bestaetigt = [{ wort: 'Probe', zeile: 'Probe', striche: ['a'] }, { wort: 'Muster', zeile: 'Muster', striche: ['a', 'x'] }];
  expect(ablageVon([a, b], { pfad: 'P', felder: FELDER, bestaetigt })).toEqual({ pfad: 'P', striche: [a, b], felder: ['oben', 'unten'], bestaetigt: [bestaetigt[0]] });
});

test('kopienAus keeps the time only on the same page in the same field', () => {
  const inhalt: AblageInhalt = { pfad: 'P', striche: [strich('a', [[10, 10], [20, 20]], { t: 5 })], felder: ['oben'], bestaetigt: [] };
  const gleich = kopienAus(inhalt, { umbau: KEIN_UMBAU, pfad: 'P', felder: FELDER, jetzt: 9000, neueId });
  expect(gleich.striche.map((s) => [s.id, s.t])).toEqual([['neu1', 5]]);
  expect([...gleich.ids]).toEqual([['a', 'neu1']]);
  expect(kopienAus(inhalt, { umbau: KEIN_UMBAU, pfad: 'Q', felder: FELDER, jetzt: 9000, neueId }).striche[0].t).toBe(9000);
  expect(kopienAus(inhalt, { umbau: { ...KEIN_UMBAU, dy: 700 }, pfad: 'P', felder: FELDER, jetzt: 9000, neueId }).striche[0].t).toBe(9000);
});

test('herkunftVon names id, time and page of the source for every new stroke whose time changed', () => {
  const a = strich('a', [[10, 10], [20, 20]], { t: 100 }); // bleibt im Feld „oben“
  const c = strich('c', [[10, 450], [20, 460]], { t: 50 }); // kommt ins Feld „unten“
  const { striche } = umbauen([a, c], { umbau: { ...KEIN_UMBAU, dy: 200 }, felder: FELDER, jetzt: 9000, neueId });
  expect(striche.map((s) => s.t)).toEqual([100, 9000]);
  expect([...herkunftVon([a, c], striche, 'P')]).toEqual([['neu2', { id: 'c', t: 50, pfad: 'P', neuT: 9000 }]]);
});

test('herkunftVon keeps the new time', () => {
  // Der Mitleser sperrt die neue Zeit auch auf einer Seite, die nie bei ihm angemeldet war: Er liest sie aus der Herkunft.
  const alt = strich('alt', [[10, 10], [20, 20]], { t: 50 });
  const neu = strich('neu', [[10, 610], [20, 620]], { t: 9004 });
  expect([...herkunftVon([alt], [neu], 'P')]).toEqual([['neu', { id: 'alt', t: 50, pfad: 'P', neuT: 9004 }]]);
});

test('bestaetigungenUmziehen moves only words whose strokes all moved', () => {
  const liste = [{ wort: 'Probe', zeile: 'Probe Muster', striche: ['a', 'b'] }, { wort: 'Muster', zeile: 'Probe Muster', striche: ['b', 'c'] }];
  expect(bestaetigungenUmziehen(liste, new Map([['a', 'x'], ['b', 'y']]))).toEqual([{ wort: 'Probe', zeile: 'Probe Muster', striche: ['x', 'y'] }]);
});

test('bestaetigungenUmfaerben keeps a partly recoloured word with the new ids, its other strokes point to themselves', () => {
  const seite = ['a', 'b', 'c', 'd'].map((id) => strich(id, [[1, 1]]));
  const probe = { wort: 'Probe', zeile: 'Probe Muster Weg', striche: ['a', 'b'] }; // nur b wurde umgefärbt
  const muster = { wort: 'Muster', zeile: 'Probe Muster Weg', striche: ['c'] }; // nicht umgefärbt: steht schon so in der Liste
  const weg = { wort: 'Weg', zeile: 'Probe Muster Weg', striche: ['b', 'z'] }; // z ist nicht auf der Seite
  expect(bestaetigungenUmfaerben([probe, muster, weg], new Map([['b', 'y']]), seite)).toEqual([{ ...probe, striche: ['a', 'y'] }]);
});

test('a partly selected confirmed word keeps its confirmation when recoloured but loses it when dragged', () => {
  const seite = ['a', 'b'].map((id) => strich(id, [[1, 1]]));
  const probe = { wort: 'Probe', zeile: 'Probe', striche: ['a', 'b'] }; // nur b ist ausgewählt
  const auswahl = new Map([['b', 'y']]);
  expect(bestaetigungenUmfaerben([probe], auswahl, seite)).toEqual([{ ...probe, striche: ['a', 'y'] }]);
  // Ziehen bleibt, wie es war: Das Wort zieht nicht ganz um, die Bestätigung kommt nicht dazu.
  expect(bestaetigungenUmziehen([probe], auswahl)).toEqual([]);
});

test('keinUmbau is true only for no shift and factor 1', () => {
  expect(keinUmbau(KEIN_UMBAU)).toBe(true);
  expect(keinUmbau({ ...KEIN_UMBAU, ox: 5, oy: 7 })).toBe(true);
  expect(keinUmbau({ ...KEIN_UMBAU, dx: 1 })).toBe(false);
  expect(keinUmbau({ ...KEIN_UMBAU, dy: -1 })).toBe(false);
  expect(keinUmbau({ ...KEIN_UMBAU, k: 1.5 })).toBe(false);
});

test('schluesselUmziehen maps a key only when all its ids moved', () => {
  expect(schluesselUmziehen('a b', new Map([['a', 'z'], ['b', 'c']]))).toBe('c z');
  expect(schluesselUmziehen('a b', new Map([['a', 'z']]))).toBeNull();
});
