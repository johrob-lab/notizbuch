import { expect, test } from 'vitest';
import { parseGeburtstage } from '../../src/lib/geburtstage';
import { parseTermine } from '../../src/lib/termine';
import { termineTage } from '../../src/lib/termineTage';

// Erfundene Einträge, heute ist der 29.10.2026.
const HEUTE = '2026-10-29';

test('lässt vergangene Tage weg und sortiert ganztägige zuerst', () => {
  const termine = parseTermine(
    [
      '- 2026-10-28 08:00 bis 09:00 | Gestern Beispiel | | Outlook',
      '- 2026-10-29 09:00 bis 10:00 | Runde Werkstatt | Raum 1 | Outlook',
      '- 2026-10-29 ganztägig | Schulung Beispiel | | Outlook',
    ].join('\n'),
  );
  const tage = termineTage(termine, [], HEUTE);
  expect(tage.map((t) => t.tag)).toEqual([HEUTE]);
  expect(tage[0].termine.map((t) => t.title)).toEqual(['Schulung Beispiel', 'Runde Werkstatt']);
});

test('Geburtstage bis zum letzten Termin, Tage ohne Einträge fehlen', () => {
  const termine = parseTermine(['- 2026-10-30 10:00 bis 11:00 | Eins | | Outlook', '- 2026-11-02 10:00 bis 11:00 | Zwei | | Outlook'].join('\n'));
  const geburtstage = parseGeburtstage(['- 2026-10-31 | Erika Muster | Geburtstag', '- 2026-11-05 | Max Muster | Geburtstag'].join('\n'));
  const tage = termineTage(termine, geburtstage, HEUTE);
  expect(tage.map((t) => t.tag)).toEqual(['2026-10-30', '2026-10-31', '2026-11-02']);
  expect(tage[1].termine).toEqual([]);
  expect(tage[1].geburtstage.map((g) => g.name)).toEqual(['Erika Muster']);
});

test('ohne Termine zwei Wochen Geburtstage', () => {
  const geburtstage = parseGeburtstage(['- 2026-11-11 | Erika Muster | Geburtstag', '- 2026-11-12 | Max Muster | Geburtstag'].join('\n'));
  const tage = termineTage([], geburtstage, HEUTE);
  expect(tage.map((t) => t.tag)).toEqual(['2026-11-11']);
});
