import { expect, test } from 'vitest';
import {
  aktuellerSperrenKey,
  ersterMonat,
  keineListe,
  mitFachlinie,
  neuerSperrenKey,
  parseSperrenKey,
  planungsSperrenKey,
  seitenMonate,
  seitenSchluessel,
  sperrenMonatsname,
  sperrenTitel,
  sperrenZiel,
  stepSperrenKey,
} from '../../src/lib/sperren';

test('parseSperrenKey liest nur Seiten mit erstem Monat 01, 03, 05, 07, 09 oder 11', () => {
  expect(parseSperrenKey('IB-2027-03')).toEqual({ fachlinie: 'IB', jahr: 2027, monat: 3 });
  expect(parseSperrenKey('Lehne-2026-11')).toEqual({ fachlinie: 'Lehne', jahr: 2026, monat: 11 });
  for (const bad of ['IB-2027-04', 'IB-2027-12', 'IB-2027-00', 'IB-2027-3', 'IB-2027-Q1', 'ib-2027-03', 'Lehne-9999-01', 'IB-0999-11', ' IB-2027-03'])
    expect(parseSperrenKey(bad)).toBeNull();
});

test('ersterMonat und aktuellerSperrenKey', () => {
  expect(ersterMonat('2027-04-15')).toBe(3);
  expect(ersterMonat('2027-01-31')).toBe(1);
  expect(ersterMonat('2027-12-01')).toBe(11);
  expect(aktuellerSperrenKey('2026-10-29')).toBe('IB-2026-09');
  expect(aktuellerSperrenKey('2026-11-25', 'Lehne')).toBe('Lehne-2026-11');
});

test('stepSperrenKey blättert um zwei Monate und bleibt am Rand', () => {
  expect(stepSperrenKey('IB-2027-03', 1)).toBe('IB-2027-05');
  expect(stepSperrenKey('IB-2027-11', 1)).toBe('IB-2028-01');
  expect(stepSperrenKey('IB-2028-01', -1)).toBe('IB-2027-11');
  expect(stepSperrenKey('IB-9998-11', 1)).toBe('IB-9998-11');
  expect(stepSperrenKey('IB-1000-01', -1)).toBe('IB-1000-01');
});

test('Monate, Speicherschlüssel und Titel der Seite', () => {
  expect(mitFachlinie('IB-2027-05', 'Lehne')).toBe('Lehne-2027-05');
  expect(seitenMonate({ fachlinie: 'IB', jahr: 2027, monat: 3 })).toEqual(['2027-03', '2027-04']);
  expect(seitenSchluessel({ fachlinie: 'IB', jahr: 2027, monat: 3 })).toBe('03');
  expect(seitenSchluessel({ fachlinie: 'IB', jahr: 2027, monat: 11 })).toBe('11');
  expect(sperrenTitel('IB-2027-03')).toBe('Sperren IB, März und April 2027');
  expect(sperrenTitel('Lehne-2027-01')).toBe('Sperren Lehne, Jänner und Februar 2027');
});

test('neuerSperrenKey führt alte Quartalsschlüssel auf die neue Seite', () => {
  expect(neuerSperrenKey('IB-2027-Q1')).toBe('IB-2027-01');
  expect(neuerSperrenKey('Lehne-2027-Q2')).toBe('Lehne-2027-03');
  expect(neuerSperrenKey('IB-2027-Q3')).toBe('IB-2027-07');
  expect(neuerSperrenKey('IB-2026-Q4')).toBe('IB-2026-09');
  expect(neuerSperrenKey('IB-2027-05')).toBe('IB-2027-05');
  for (const bad of ['IB-2027-Q5', 'IB-2027-04', 'Lehne-9999-Q1', '']) expect(neuerSperrenKey(bad)).toBeNull();
});

test('the Sperren page calls the first month Jänner', () => {
  expect(sperrenMonatsname('2027-01')).toBe('Jänner');
  expect(sperrenMonatsname('2027-12')).toBe('Dezember');
});

test('keineListe nennt Fachlinie und Jahr', () => {
  expect(keineListe('IB', 2026)).toBe('Noch keine Liste für IB 2026. Sie kommt mit der Abendroutine, sobald Sperren gelesen sind.');
  expect(keineListe('Lehne', 2027)).toBe('Noch keine Liste für Lehne 2027. Sie kommt mit der Abendroutine, sobald Sperren gelesen sind.');
});

test('planungsSperrenKey takes today plus 84 days', () => {
  expect(planungsSperrenKey('2026-12-16')).toBe('IB-2027-03');
  expect(planungsSperrenKey('2026-10-29')).toBe('IB-2027-01');
  expect(planungsSperrenKey('2026-11-25', 'Lehne')).toBe('Lehne-2027-01');
  expect(planungsSperrenKey('2026-12-31')).toBe('IB-2027-03');
  expect(planungsSperrenKey('2027-12-08')).toBe('IB-2028-03'); // Schaltjahr: 2028-03-01
});

test('planungsSperrenKey at the edge of JAHR_MAX (9998)', () => {
  // Heute liegt noch im Jahr 9998, die Planungsmonate auch: Die Seite ist gültig und liegt auf dem letzten erlaubten Jahr.
  expect(planungsSperrenKey('9998-06-01')).toBe('IB-9998-07');
  expect(parseSperrenKey(planungsSperrenKey('9998-06-01'))).toEqual({ fachlinie: 'IB', jahr: 9998, monat: 7 });
  expect(planungsSperrenKey('9998-09-30', 'Lehne')).toBe('Lehne-9998-11'); // 9998-12-23
  // Fallen die Planungsmonate schon ins Jahr 9999, rechnet die Funktion weiter. Die Seite gibt es nicht: Der Schlüssel ist ungültig.
  expect(planungsSperrenKey('9998-12-31')).toBe('IB-9999-03');
  expect(parseSperrenKey(planungsSperrenKey('9998-12-31'))).toBeNull();
});

test('sperrenZiel keeps a page from the planning months on and otherwise plans with its Fachlinie', () => {
  expect(sperrenZiel(undefined, '2026-12-16')).toBe('IB-2027-03');
  expect(sperrenZiel('Lehne-2027-05', '2026-12-16')).toBe('Lehne-2027-05'); // nach den Planungsmonaten
  expect(sperrenZiel('IB-2027-03', '2026-12-16')).toBe('IB-2027-03'); // die Planungsmonate selbst
  expect(sperrenZiel('IB-2026-11', '2026-12-16')).toBe('IB-2027-03'); // aktuelle Seite, vor den Planungsmonaten
  expect(sperrenZiel('IB-2027-01', '2026-12-16')).toBe('IB-2027-03'); // zwischen heute und den Planungsmonaten
  expect(sperrenZiel('Lehne-2026-07', '2026-12-16')).toBe('Lehne-2027-03');
  expect(sperrenZiel('Lehne-2027-Q2', '2026-10-29')).toBe('Lehne-2027-03'); // alter Quartalsschlüssel bleibt, Planung wäre Lehne-2027-01
  expect(sperrenZiel('kaputt', '2026-12-16')).toBe('IB-2027-03');
});

test('sperrenZiel tells taking over an old quarter key from planning', () => {
  // Heute 2026-12-16: Die Planungsmonate sind März und April 2027. Der Quartalsschlüssel wird übernommen, wenn sein erster Monat nicht davor liegt.
  expect(sperrenZiel('IB-2027-Q3', '2026-12-16')).toBe('IB-2027-07'); // übernommen: 07, Planung wäre 03
  expect(sperrenZiel('Lehne-2027-Q2', '2026-12-16')).toBe('Lehne-2027-03'); // übernommen, fällt mit der Planung zusammen
  expect(sperrenZiel('IB-2027-Q1', '2026-12-16')).toBe('IB-2027-03'); // übernommen wäre 01, davor: die Planung
  expect(sperrenZiel('IB-2026-Q4', '2026-12-16')).toBe('IB-2027-03'); // übernommen wäre 09 (2026), davor: die Planung
  expect(sperrenZiel('Lehne-2027-Q4', '2026-10-29')).toBe('Lehne-2027-09'); // übernommen: 09, Planung wäre 01
});
