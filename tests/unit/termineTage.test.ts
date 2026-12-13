import { expect, test } from 'vitest';
import { addDays, type Day } from '../../src/lib/dates';
import { geburtstageAm, parseGeburtstage, type Geburtstag } from '../../src/lib/geburtstage';
import { parseTermine, termineAm, type Termin } from '../../src/lib/termine';
import { termineTage, type TerminTag } from '../../src/lib/termineTage';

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

// Bezugsfassung: die bisherige Schleife, Tag für Tag.
function tagFuerTag(termine: Termin[], geburtstage: Geburtstag[], heute: Day): TerminTag[] {
  let ende = addDays(heute, 13);
  const kommende = termine.filter((t) => t.date >= heute).map((t) => t.date);
  if (kommende.length > 0) ende = kommende.reduce((a, b) => (b > a ? b : a));
  const tage: TerminTag[] = [];
  for (let tag = heute; tag <= ende; tag = addDays(tag, 1)) {
    const dieTermine = termineAm(termine, tag);
    const dieGeburtstage = geburtstageAm(geburtstage, tag);
    if (dieTermine.length > 0 || dieGeburtstage.length > 0) tage.push({ tag, termine: dieTermine, geburtstage: dieGeburtstage });
  }
  return tage;
}

function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('termineTage geht nur belegte Tage durch und liefert dasselbe wie Tag für Tag', () => {
  const random = seeded(1234);
  const pick = (n: number) => Math.floor(random() * n);
  for (let lauf = 0; lauf < 200; lauf++) {
    const tag = () => (random() < 0.05 ? ['2026-02-30', '2026-00-10', '1999-99-99'][pick(3)] : addDays('2026-10-20', pick(60) - 5));
    const termine: Termin[] = Array.from({ length: pick(8) }, (_, i) => {
      const ganz = random() < 0.3;
      return { date: tag(), allDay: ganz, title: `Termin ${i}`, ...(ganz ? {} : { start: `${String(8 + pick(10)).padStart(2, '0')}:00`, end: '23:00' }) };
    });
    const geburtstage: Geburtstag[] = Array.from({ length: pick(6) }, (_, i) => ({ date: tag(), name: `Name ${i}`, art: random() < 0.5 ? 'Geburtstag' : 'Jahrestag' }));
    expect(termineTage(termine, geburtstage, HEUTE)).toEqual(tagFuerTag(termine, geburtstage, HEUTE));
  }
});

test('ein Termin weit in der Zukunft ist der letzte Tag', () => {
  const termine = parseTermine('- 2099-12-31 10:00 bis 11:00 | Weit weg | | Outlook');
  const tage = termineTage(termine, [], '2026-12-11');
  expect(tage.map((t) => t.tag)).toEqual(['2099-12-31']);
});

test('ein ungültiger Tag zwischen heute und dem letzten Termin zählt nicht', () => {
  const termine: Termin[] = [
    { date: '2026-11-05', allDay: true, title: 'Muster eins' },
    { date: '2026-11-31', allDay: true, title: 'Muster kaputt' },
    { date: '2026-12-05', allDay: true, title: 'Muster zwei' },
  ];
  expect(termineTage(termine, [], HEUTE).map((t) => t.tag)).toEqual(['2026-11-05', '2026-12-05']);
});
