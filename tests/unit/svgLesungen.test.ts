import { expect, test } from 'vitest';
import { mergePages, parsePage, serializePage } from '../../src/ink/svg';
import type { Bestaetigung, FieldBox, Page, Stroke } from '../../src/ink/types';

const DAY = '2026-10-29';
const FIELDS: FieldBox[] = [{ id: 'notizen', rect: [0, 0, 600, 800], datum: DAY }];

function strich(id: string): Stroke {
  return {
    id,
    tool: 'kugel',
    color: 'schwarz',
    widthMm: 0.2,
    t: 1000,
    w: 1.2,
    pts: [
      { x: 295, y: 400, w: 1.2 },
      { x: 305, y: 400, w: 1.2 },
    ],
  };
}

function seite(ids: string[], bestaetigt?: Bestaetigung[]): Page {
  const p: Page = { kind: 'tag', key: DAY, meta: {}, strokes: ids.map(strich) };
  if (bestaetigt) p.bestaetigt = bestaetigt;
  return p;
}

function datei(ids: string[], bestaetigt?: Bestaetigung[]): string {
  return serializePage(seite(ids, bestaetigt), FIELDS, '');
}

const A: Bestaetigung = { wort: 'Alpha', zeile: 'Zeile A', striche: ['a1', 'a2'] };
const B: Bestaetigung = { wort: 'Beta', zeile: 'Zeile B', striche: ['b1'] };
const ALLE = ['a1', 'a2', 'b1'];

function woerter(svg: string): string[] {
  return (parsePage(svg).bestaetigt ?? []).map((b) => b.wort);
}

test('schreibt und liest bestätigte Wörter', () => {
  const liste: Bestaetigung[] = [{ wort: 'Größe <5> & „Maß“', zeile: 'Zeile mit Größe', striche: ['a', 'b'] }];
  const svg = datei(['a', 'b'], liste);
  expect(svg.split('<metadata data-lesungen="1">')).toHaveLength(2);
  expect(parsePage(svg).bestaetigt).toEqual(liste);
});

test('ohne Bestätigungen kein metadata', () => {
  expect(datei([])).toBe(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1192 1590" width="1192" height="1590" data-notizbuch="1" data-seite="tag" data-schluessel="2026-10-29">\n  <g data-hintergrund="1"></g>\n</svg>\n',
  );
  const ohne = datei(['a', 'b']);
  expect(ohne).not.toContain('metadata');
  expect(datei(['a', 'b'], [])).toBe(ohne);
  expect(parsePage(ohne).bestaetigt).toBeUndefined();
});

test('lässt Bestätigungen ohne alle Striche weg', () => {
  const halb: Bestaetigung = { wort: 'Halb', zeile: 'Z', striche: ['a', 'x'] };
  const nurHalb = datei(['a'], [halb]);
  expect(nurHalb).not.toContain('metadata');
  expect(nurHalb).not.toContain('Halb');
  // Eine Datei, die sie trotzdem enthält: Der Block wird beim Lesen aussortiert.
  const mitBlock = datei(['a']).replace(
    '</svg>',
    `<metadata data-lesungen="1">${JSON.stringify([halb, { wort: 'Ganz', zeile: 'Z', striche: ['a'] }])}</metadata></svg>`,
  );
  expect(woerter(mitBlock)).toEqual(['Ganz']);
});

test('kaputter Block lässt die Seite lesbar', () => {
  const kaputt = datei(['a', 'b']).replace('</svg>', '<metadata data-lesungen="1">{kaputt</metadata></svg>');
  const p1 = parsePage(kaputt);
  expect(p1.strokes.map((s) => s.id)).toEqual(['a', 'b']);
  expect(p1.bestaetigt).toBeUndefined();

  const falsch = datei(['a', 'b']).replace(
    '</svg>',
    `<metadata data-lesungen="1">${JSON.stringify([{ wort: 5, zeile: 'Z', striche: ['a'] }])}</metadata></svg>`,
  );
  const p2 = parsePage(falsch);
  expect(p2.strokes.map((s) => s.id)).toEqual(['a', 'b']);
  expect(p2.bestaetigt).toBeUndefined();
});

test('prüft Länge und Form der Einträge', () => {
  const eintraege = [
    { wort: '', zeile: 'Z', striche: ['a'] },
    { wort: 'w'.repeat(101), zeile: 'Z', striche: ['a'] },
    { wort: 'ok', zeile: 'z'.repeat(501), striche: ['a'] },
    { wort: 'ok', zeile: 'Z', striche: [] },
    { wort: 'ok', zeile: 'Z', striche: [1] },
    { wort: 'w'.repeat(100), zeile: 'z'.repeat(500), striche: ['a'] },
  ];
  const svg = datei(['a']).replace(
    '</svg>',
    `<metadata data-lesungen="1">${JSON.stringify(eintraege)}</metadata></svg>`,
  );
  expect(parsePage(svg).bestaetigt).toEqual([eintraege[5]]);
});

test('Zusammenführen ohne Ausgangsfassung: Vereinigung, bei gleichem Schlüssel gilt ours', () => {
  const ours = datei(ALLE, [A]);
  const theirs = datei(ALLE, [B]);
  expect(woerter(mergePages(ours, theirs)).sort()).toEqual(['Alpha', 'Beta']);

  const aAnders: Bestaetigung = { ...A, wort: 'Anders' };
  expect(woerter(mergePages(datei(ALLE, [A]), datei(ALLE, [aAnders])))).toEqual(['Alpha']);
});

test('Zusammenführen mit Ausgangsfassung ohne Block: Bestätigung von ours bleibt', () => {
  const base = datei(ALLE);
  expect(woerter(mergePages(datei(ALLE, [A]), datei(ALLE), base))).toEqual(['Alpha']);
});

test('Zusammenführen: was eine Seite herausgenommen hat, bleibt weg', () => {
  const base = datei(ALLE, [A]);
  expect(woerter(mergePages(datei(ALLE), datei(ALLE, [A]), base))).toEqual([]);
  expect(woerter(mergePages(datei(ALLE, [A]), datei(ALLE), base))).toEqual([]);
  expect(mergePages(datei(ALLE), datei(ALLE, [A]), base)).not.toContain('metadata');
});

test('Zusammenführen: Bestätigung mit radiertem Strich fällt weg', () => {
  const base = datei(ALLE, [A]);
  const theirs = datei(['a1', 'b1'], [A]);
  const merged = mergePages(datei(ALLE, [A]), theirs, base);
  expect(parsePage(merged).strokes.map((s) => s.id)).toEqual(['a1', 'b1']);
  expect(merged).not.toContain('metadata');
});

test('Zusammenführen ist stabil und behält neue Bestätigungen beider Seiten', () => {
  const base = datei(ALLE);
  const merged = mergePages(datei(ALLE, [A]), datei(ALLE, [B]), base);
  expect(woerter(merged).sort()).toEqual(['Alpha', 'Beta']);
  expect(mergePages(merged, merged, merged)).toBe(merged);
});

test('Formatversion bleibt 3', () => {
  const kopf = (svg: string) => /data-notizbuch="(\d)"/.exec(svg)?.[1];
  expect(kopf(datei(['a', 'b'], [{ wort: 'W', zeile: 'Z', striche: ['a'] }]))).toBe(kopf(datei(['a', 'b'])));
  expect(kopf(datei(['a'], [{ wort: 'W', zeile: 'Z', striche: ['a'] }]))).toBe('1');
});
