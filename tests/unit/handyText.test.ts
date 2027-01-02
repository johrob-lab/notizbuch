import { expect, test } from 'vitest';
import type { KopieStand } from '../../src/gehirn/kopie';
import { kopfDatum, kopieZeile, naechsterTag, tagUeberschrift, tastaturHoehe, ueberstand } from '../../src/ui/handy/handyText';

test('tagUeberschrift', () => {
  expect(tagUeberschrift('2026-10-29', '2026-10-29')).toBe('Heute');
  expect(tagUeberschrift('2026-10-30', '2026-10-29')).toBe('Morgen');
  expect(tagUeberschrift('2026-10-31', '2026-10-29')).toBe('Sa 31.10.');
});

// Winterzeit: 09:52 UTC ist 10:52 in Wien.
const JETZT = Date.parse('2026-11-30T09:52:00Z');
const stand = (teil: Partial<KopieStand>): KopieStand => ({ geladen: 5, gesamt: 5, vollstaendig: true, ohneNetz: false, ...teil });

test('kopieZeile: die sechs Regeln in ihrer Reihenfolge', () => {
  expect(kopieZeile(null, true, JETZT)).toBe('Kopie wird geöffnet …');
  expect(kopieZeile(stand({ geladen: 2, gesamt: 7 }), true, JETZT)).toBe('Notizen werden geladen … 2 von 7');
  expect(kopieZeile(stand({}), true, JETZT)).toBe('Wird aufgefrischt …');
  expect(kopieZeile(stand({ geladen: 0, gesamt: 0 }), false, JETZT)).toBe('Noch keine Kopie.');
  expect(kopieZeile(stand({ ohneNetz: true, zuletzt: JETZT }), false, JETZT)).toBe('Ohne Netz, Stand: heute 10:52');
  expect(kopieZeile(stand({ ohneNetz: true }), false, JETZT)).toBe('Ohne Netz');
  expect(kopieZeile(stand({ zuletzt: JETZT }), false, JETZT)).toBe('Stand: heute 10:52');
  expect(kopieZeile(stand({}), false, JETZT)).toBe('Stand: unbekannt');
});

test('kopieZeile: gestern und ein älterer Tag', () => {
  const gestern = Date.parse('2026-11-29T17:03:00Z');
  const alt = Date.parse('2026-11-28T17:03:00Z');
  expect(kopieZeile(stand({ zuletzt: gestern }), false, JETZT)).toBe('Stand: gestern 18:03');
  expect(kopieZeile(stand({ zuletzt: alt }), false, JETZT)).toBe('Stand: 28.11., 18:03');
});

test('kopfDatum: heute, gestern, morgen, sonst der kurze Tag', () => {
  expect(kopfDatum('2026-10-29', '2026-10-29')).toEqual({ wort: 'Heute, ', datum: 'Do 29.10.' });
  expect(kopfDatum('2026-10-28', '2026-10-29')).toEqual({ wort: 'Gestern, ', datum: 'Mi 28.10.' });
  expect(kopfDatum('2026-10-30', '2026-10-29')).toEqual({ wort: 'Morgen, ', datum: 'Fr 30.10.' });
  expect(kopfDatum('2026-10-31', '2026-10-29')).toEqual({ wort: '', datum: 'Sa 31.10.' });
});

test('naechsterTag: folgt dem neuen Heute nur, wer nicht geblättert hat', () => {
  expect(naechsterTag('2026-10-29', '2026-10-29', '2026-10-30', false)).toBe('2026-10-30');
  expect(naechsterTag('2026-10-28', '2026-10-29', '2026-10-30', false)).toBe('2026-10-28');
  expect(naechsterTag('2026-10-29', '2026-10-29', '2026-10-29', false)).toBe('2026-10-29');
  // Ein Tag, den ein Link geöffnet hat, gilt nur bis zum neuen Heute.
  expect(naechsterTag('2026-09-28', '2026-10-29', '2026-10-30', true)).toBe('2026-10-30');
});

test('ueberstand: wie weit ein Formular unter der Tastatur liegt', () => {
  const vv = { offsetTop: 0, height: 400 };
  expect(ueberstand(450, vv)).toBe(58); // 450 + 8 - 400
  expect(ueberstand(300, vv)).toBe(0); // oberhalb des Rands
  expect(ueberstand(392, vv)).toBe(0); // genau am Rand
  expect(ueberstand(393, vv)).toBe(1);
  expect(ueberstand(460, { offsetTop: 50, height: 400 })).toBe(18);
  expect(ueberstand(450, vv, 0)).toBe(50);
});

test('tastaturHoehe: wie weit die Tastatur das Fenster von unten verdeckt', () => {
  expect(tastaturHoehe(844, { offsetTop: 0, height: 844 })).toBe(0); // keine Tastatur
  expect(tastaturHoehe(844, { offsetTop: 0, height: 508 })).toBe(336); // 844 - 508
  expect(tastaturHoehe(844, { offsetTop: 120, height: 508 })).toBe(216); // iOS hat den sichtbaren Teil nach unten geschoben: 844 - 628
  expect(tastaturHoehe(844, { offsetTop: 0, height: 507.5 })).toBe(336.5);
  expect(tastaturHoehe(844, { offsetTop: 400, height: 508 })).toBe(0); // reicht der sichtbare Teil weiter als das Fenster, nie weniger als 0
});
