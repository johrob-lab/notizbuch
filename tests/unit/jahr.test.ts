import { expect, test } from 'vitest';
import type { Rect } from '../../src/pages/layouts';
import { halbjahrMonate, parseHalbjahr, planerMonat, planerZiele, uebersichtSpalten, uebersichtZiele } from '../../src/pages/jahr';

/** Teilen zwei Rechtecke eine Fläche größer als 0? */
function overlaps([ax, ay, aw, ah]: Rect, [bx, by, bw, bh]: Rect): boolean {
  return ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah;
}

test('half-year keys', () => {
  expect(parseHalbjahr('2027-1')).toEqual({ jahr: 2027, haelfte: 1 });
  expect(parseHalbjahr('2027-3')).toBeNull();
  expect(parseHalbjahr('27-1')).toBeNull();
  expect(halbjahrMonate(2)).toEqual([7, 8, 9, 10, 11, 12]);
});

test('the year planner has every day once, twelve titles and three switches', () => {
  const ziele = planerZiele(2027);
  const tage = ziele.filter((z) => z.art === 'tag').map((z) => z.key);
  expect(tage).toHaveLength(365);
  expect(new Set(tage).size).toBe(365);
  expect(ziele.filter((z) => z.art === 'monat').map((z) => z.key)).toEqual(['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11', '2027-12']);
  expect(ziele.slice(0, 3).map((z) => [z.art, z.key, z.label])).toEqual([['jahr', '2027', '12 Monate'], ['halbjahr', '2027-1', 'Jänner bis Juni'], ['halbjahr', '2027-2', 'Juli bis Dezember']]);
  expect(ziele.find((z) => z.key === '2027-01-01')).toEqual({ art: 'tag', key: '2027-01-01', label: 'Fr 01.01.2027, Neujahr', rect: [252, 278, 39, 40] });
  expect(ziele.find((z) => z.art === 'woche')).toEqual({ art: 'woche', key: '2026-W53', label: 'KW 53, Mo 28.12.2026 bis So 03.01.2027', rect: [56, 278, 36, 40] });
  expect(planerMonat(2027, 3).titel).toEqual([758, 206, 330, 44]);
  expect(planerMonat(2027, 12).rahmen).toEqual([758, 1208, 330, 316]);
});

test('all targets stay on the page and day cells never overlap', () => {
  for (const ziele of [planerZiele(2027), uebersichtZiele(2027, 1), uebersichtZiele(2028, 2)]) {
    for (const { rect: [x, y, w, h] } of ziele) {
      expect(x).toBeGreaterThanOrEqual(48);
      expect(x + w).toBeLessThanOrEqual(1088);
      expect(y).toBeGreaterThanOrEqual(138);
      expect(y + h).toBeLessThanOrEqual(1524);
    }
    const tage = ziele.filter((z) => z.art === 'tag');
    // Erst sammeln, dann einmal prüfen: So nennt eine Meldung die betroffenen Tage.
    const paare = tage.flatMap((a, i) => tage.slice(i + 1).filter((b) => overlaps(a.rect, b.rect)).map((b) => `${a.key}/${b.key}`));
    expect(paare).toEqual([]);
  }
});

test('half years have a row for each day of their months', () => {
  const h1 = uebersichtZiele(2027, 1);
  expect(h1.filter((z) => z.art === 'tag')).toHaveLength(181);
  expect(h1.filter((z) => z.art === 'monat').map((z) => z.label)).toEqual(['Jänner 2027', 'Februar 2027', 'März 2027', 'April 2027', 'Mai 2027', 'Juni 2027']);
  expect(h1.some((z) => z.key === '2027-02-29')).toBe(false);
  expect(uebersichtZiele(2028, 1).some((z) => z.key === '2028-02-29')).toBe(true);
  expect(uebersichtZiele(2027, 2).filter((z) => z.art === 'tag')).toHaveLength(184);
  expect(h1.find((z) => z.key === '2027-06-30')?.rect).toEqual([918, 1441, 166, 41]);
  expect(uebersichtSpalten(2027, 1)[0].zeilen[0].eintraege).toEqual([90, 254, 120, 37]);
});
