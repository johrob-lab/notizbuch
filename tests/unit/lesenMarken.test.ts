import { expect, test } from 'vitest';
import type { Lesung } from '../../src/lesen/anfrage';
import { markenAus, sichtbar, veraltet, woerterDerLesung, wortSchluessel, type Marke } from '../../src/lesen/marken';
import { strichSchluessel } from '../../src/lesen/schluessel';
import type { Zeile } from '../../src/lesen/zeilen';

// Aus einer Lesung werden Marken. Alles erfunden.

const zeile: Zeile = {
  feld: 'f',
  striche: ['a', 'b', 'c', 'd'],
  box: [0, 0, 400, 40],
  woerter: [
    { striche: ['a'], box: [0, 0, 80, 40] },
    { striche: ['b'], box: [100, 0, 80, 40] },
    { striche: ['c', 'd'], box: [200, 5, 100, 30] },
  ],
};
const lesung = (woerter: Lesung['woerter'], zusammen: number[][] = []): Lesung => ({ zeile: 'x', woerter, zusammen });
const sicher = (nr: number, text: string) => ({ nr, text, sicher: true });

test('zusammen vereint Kästchen zu einer Marke', () => {
  const l = lesung([sicher(1, 'Muster'), { nr: 2, text: 'Bei', sicher: true }, { nr: 3, text: 'spiel', sicher: false }], [[2, 3]]);
  const m = markenAus(zeile, l);
  expect(m).toEqual([{ striche: ['b', 'c', 'd'], box: [100, 0, 200, 40], text: 'Bei', art: 'unsicher' }]);
});

test('ein Schreibfehler gibt eine Fehlermarke mit Vorschlag und Art', () => {
  const l = lesung([sicher(1, 'Muster'), { nr: 2, text: 'Beispil', sicher: true, fehler: { vorschlag: 'Beispiel', art: 'Rechtschreibung' } }]);
  expect(markenAus(zeile, l)).toEqual([
    { striche: ['b'], box: [100, 0, 80, 40], text: 'Beispil', art: 'fehler', vorschlag: 'Beispiel', fehlerArt: 'Rechtschreibung' },
  ]);
});

test('unsicher schlägt Fehler', () => {
  const l = lesung([{ nr: 1, text: 'Muster', sicher: false, fehler: { vorschlag: 'Mustér', art: 'Grammatik' } }]);
  expect(markenAus(zeile, l)).toEqual([{ striche: ['a'], box: [0, 0, 80, 40], text: 'Muster', art: 'unsicher' }]);
});

test('leerer Text gibt keine Marke, ein sicheres Wort ohne Fehler auch nicht', () => {
  expect(markenAus(zeile, lesung([{ nr: 1, text: '  ', sicher: false }, sicher(2, 'Beispiel')]))).toEqual([]);
});

test('woerterDerLesung mit und ohne zusammen', () => {
  const l = lesung([sicher(1, 'a'), sicher(2, 'b'), sicher(3, 'c')]);
  expect(woerterDerLesung(zeile, l)).toEqual(['a', 'b', 'c d']);
  expect(woerterDerLesung(zeile, { ...l, zusammen: [[2, 3]] })).toEqual(['a', 'b c d']);
});

test('wortSchluessel ist der Schlüssel der Striche', () => {
  expect(wortSchluessel({ striche: ['b', 'a'] })).toBe(strichSchluessel(['a', 'b']));
});

test('veraltet meldet nur Bestätigungen, deren Wort sich geändert hat', () => {
  const zeilen = [{ striche: ['a', 'b', 'c', 'd'], woerter: ['a', 'b', 'c d'] }];
  const gleich = { wort: 'Muster', zeile: 'z', striche: ['a'] };
  // Das Wort bekam einen Strich dazu: Seine Striche waren a und b, jetzt ist das Wort „a b“ nicht mehr dabei.
  const geaendert = { wort: 'Beispiel', zeile: 'z', striche: ['c'] };
  const woanders = { wort: 'Text', zeile: 'z', striche: ['x', 'y'] };
  expect(veraltet([gleich, geaendert, woanders], zeilen)).toEqual([geaendert]);
});

const marke = (text: string, art: Marke['art'], striche = ['a']): Marke => ({ striche, box: [0, 0, 1, 1], text, art });
const frei = { striche: new Set(['a', 'b']), bestaetigt: [], ignoriert: new Set<string>(), woerterbuch: [] as string[] };

test('sichtbar blendet aus, was nicht mehr gilt', () => {
  const a = marke('Muster', 'unsicher');
  expect(sichtbar([a], frei)).toEqual([a]);
  expect(sichtbar([a], { ...frei, striche: new Set(['b']) })).toEqual([]);
  expect(sichtbar([a], { ...frei, bestaetigt: [{ wort: 'Muster', zeile: 'z', striche: ['a'] }] })).toEqual([]);
  expect(sichtbar([a], { ...frei, ignoriert: new Set(['a']) })).toEqual([]);
});

test('ein Fehler mit Wort aus dem Wörterbuch fällt weg, ein unsicheres Wort bleibt', () => {
  const f = marke('Muster', 'fehler');
  const u = marke('Muster', 'unsicher', ['b']);
  expect(sichtbar([f, u], { ...frei, woerterbuch: ['muster'] })).toEqual([u]);
  expect(sichtbar([f], { ...frei, woerterbuch: [' MUSTER '] })).toEqual([]);
});
