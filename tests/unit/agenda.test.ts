import { expect, test } from 'vitest';
import { agendaInfo, fitLines, geburtstagItem, jahrTagInfo, jahrTagZeilen, moreLabel, SEPARATOR, prioItems, terminItems, textWidth, withHead, type AgendaItem, type JahrTag } from '../../src/pages/agenda';
import type { Geburtstag } from '../../src/lib/geburtstage';
import type { Termin } from '../../src/lib/termine';
import { wocheLayout } from '../../src/pages/layouts';

const day = '2026-10-29';
const termin = (title: string, start?: string, end?: string): Termin => ({ date: day, start, end, allDay: start === undefined, title });

const items = (n: number, len = 10): AgendaItem[] =>
  Array.from({ length: n }, (_, i) => ({ text: String(i).repeat(len), tone: 'termin' as const }));
const lineText = (l: { items: AgendaItem[] }) => l.items.map((i) => i.text).join(' · ');

test('appointments: all day and 00:00 to 23:59 first with the title only, then by start', () => {
  const out = terminItems([
    termin('B', '10:00', '11:00'),
    termin('A'),
    termin('C', '08:00', '09:00'),
    termin('D', '00:00', '23:59'),
  ]);
  expect(out.map((i) => i.text)).toEqual(['A', 'D', '08:00 C', '10:00 B']);
  expect(out.every((i) => i.tone === 'termin')).toBe(true);
});

test('priorities get an arrow, done ones a check', () => {
  expect(
    prioItems([
      { text: 'X', done: false },
      { text: 'Y', done: true },
    ]),
  ).toEqual([
    { text: '▸ X', tone: 'prio' },
    { text: '✓ Y', tone: 'erledigt' },
  ]);
});

test('textWidth is 0.58 of the size per ordinary character', () => {
  expect(textWidth('abcd', 10)).toBeCloseTo(23.2, 10);
});

test('textWidth counts per character: capitals, wide, narrow and emoji', () => {
  expect(textWidth('A', 10)).toBeCloseTo(7.2, 10);
  expect(textWidth('Mw', 10)).toBeCloseTo(18, 10);
  expect(textWidth(' i.|', 10)).toBeCloseTo(12.8, 10);
  expect(textWidth('a🙂', 10)).toBeCloseTo(16.8, 10);
});

test('a title in capitals is estimated wider than the same title in lowercase', () => {
  const title = 'Koordinationsbesprechung Brücke';
  expect(textWidth(title.toUpperCase(), 13)).toBeGreaterThan(textWidth(title.toLowerCase(), 13) * 1.2);
});

test('a title in capitals with " +2" fits the week area when fitLines says it fits', () => {
  const [, , w] = wocheLayout('2026-W44').fields.find((f) => f.id.startsWith('tag-'))!.rect;
  const area = w - 190 - 14; // wie in agendaMarks, ohne Feiertag
  const title = 'BKM KAB FEBRUAR 2027';
  const lines = fitLines([{ text: title, tone: 'termin' }, ...items(3)], 1, area, 13);
  expect(lines[0].items[0].text).toBe(title);
  expect(textWidth(title + moreLabel(lines[0].more), 13)).toBeLessThanOrEqual(area);
  expect(lines[0].more).toBeGreaterThan(0);
});

test('fitLines puts items on a line with separators and counts the rest', () => {
  const width = textWidth(`${'0'.repeat(10)} · ${'1'.repeat(10)} +2`, 13) + 2;
  const lines = fitLines(items(4), 1, width, 13);
  expect(lines).toHaveLength(1);
  expect(lines[0].items).toHaveLength(2);
  expect(lines[0].more).toBe(2);
  expect(textWidth(`${lineText(lines[0])} +${lines[0].more}`, 13)).toBeLessThanOrEqual(width);
});

test('a single item that is too long is shortened with an ellipsis', () => {
  const lines = fitLines([{ text: 'x'.repeat(200), tone: 'termin' }], 1, 300, 13);
  expect(lines).toHaveLength(1);
  const t = lines[0].items[0].text;
  expect(t.endsWith('…')).toBe(true);
  expect(textWidth(t, 13)).toBeLessThanOrEqual(300);
  expect(lines[0].more).toBe(0);
});

test('two lines carry on where the first ends, the rest goes to the last line', () => {
  const list = items(7);
  const width = textWidth(`${'0'.repeat(10)} · ${'1'.repeat(10)}`, 13) + 2;
  const lines = fitLines(list, 2, width, 13);
  expect(lines).toHaveLength(2);
  expect(lines[0].more).toBe(0);
  expect(lines[0].items.map((i) => i.text)).toEqual([list[0].text, list[1].text]);
  expect(lines[1].items[0].text).toBe(list[2].text);
  const shown = lines[0].items.length + lines[1].items.length;
  expect(lines[1].more).toBe(7 - shown);
  expect(lines[1].more).toBeGreaterThan(0);
  expect(textWidth(`${lineText(lines[1])} +${lines[1].more}`, 13)).toBeLessThanOrEqual(width);
});

test('nothing in gives no lines', () => {
  expect(fitLines([], 2, 300, 13)).toEqual([]);
});

test('a too long first item on the second line is shortened there', () => {
  const list: AgendaItem[] = [
    { text: 'kurz', tone: 'termin' },
    { text: 'y'.repeat(200), tone: 'termin' },
  ];
  const lines = fitLines(list, 2, 300, 13);
  expect(lines).toHaveLength(2);
  expect(lines[0].items.map((i) => i.text)).toEqual(['kurz']);
  expect(lines[1].items[0].text.endsWith('…')).toBe(true);
  expect(textWidth(lines[1].items[0].text, 13)).toBeLessThanOrEqual(300);
  expect(lines[1].more).toBe(0);
});

test('a too long single item on the last line is shortened together with the rest label', () => {
  const list: AgendaItem[] = [{ text: 'y'.repeat(200), tone: 'termin' }, ...items(2)];
  const lines = fitLines(list, 1, 300, 13);
  expect(lines).toHaveLength(1);
  expect(lines[0].more).toBe(2);
  expect(lines[0].items[0].text.endsWith('…')).toBe(true);
  expect(textWidth(lines[0].items[0].text + moreLabel(2), 13)).toBeLessThanOrEqual(300);
});

test('shortening leaves no space before the ellipsis', () => {
  const lines = fitLines([{ text: 'Abstimmung mit dem Team', tone: 'termin' }], 1, textWidth('Abstimmung …', 13) + 1, 13);
  expect(lines[0].items[0].text).toBe('Abstimmung…');
});

test('an item that does not fit even as an ellipse is not drawn, so no line gets too wide', () => {
  const narrow = textWidth('…', 13) + 0.5;
  expect(fitLines(items(3), 1, 5, 13)).toEqual([]);
  // Die Ellipse passt, aber nicht mit " +2": nichts wird gezeichnet.
  expect(fitLines(items(3), 1, narrow, 13)).toEqual([]);
  // Ein einzelner Eintrag darf als Ellipse bleiben.
  expect(fitLines([{ text: 'abc', tone: 'termin' }], 1, narrow, 13)[0].items[0].text).toBe('…');
  // In einer Folgezeile fällt der Eintrag weg, die Zeile bleibt innerhalb der Breite.
  for (const l of fitLines(items(4), 2, 5, 13)) expect(textWidth(l.items.map((i) => i.text).join(SEPARATOR), 13)).toBeLessThanOrEqual(5);
});

const geb = (name: string, art: 'Geburtstag' | 'Jahrestag' = 'Geburtstag'): Geburtstag => ({ date: '2026-10-28', name, art });
const t = (title: string): Termin => ({ date: '2026-10-28', allDay: true, title });
const p = (text: string) => ({ text, done: false });

test('all birthdays of a day stand in one entry behind one cake, anniversaries behind one heart', () => {
  const g = (name: string, art: 'Geburtstag' | 'Jahrestag' = 'Geburtstag') => ({ date: '2026-10-29', name, art });
  expect(geburtstagItem([])).toBeUndefined();
  expect(geburtstagItem([g('Max Beispiel')])).toEqual({ text: '🎂 Max Beispiel', tone: 'geburtstag' });
  expect(geburtstagItem([g('Max Beispiel'), g('Paul Beispiel')], 11)).toEqual({ text: '🎂 Max Beispiel, Paul Beispiel', tone: 'geburtstag', size: 11 });
  expect(geburtstagItem([g('Anna und Ben Beispiel', 'Jahrestag'), g('Max Beispiel')])?.text).toBe('🎂 Max Beispiel ♥ Anna und Ben Beispiel');
  expect(geburtstagItem([g('Anna und Ben Beispiel', 'Jahrestag')])?.text).toBe('♥ Anna und Ben Beispiel');
});

test('fitLines takes a width per line, the last one repeats', () => {
  const items = ['Eins', 'Zwei', 'Drei'].map((text) => ({ text, tone: 'termin' as const }));
  const lines = fitLines(items, 3, [textWidth('Eins', 13) + 1, 1000], 13);
  expect(lines.map((l) => l.items.map((i) => i.text))).toEqual([['Eins'], ['Zwei', 'Drei']]);
});

test('an entry with its own size is measured with that size', () => {
  const head = { text: '🎂 Max Beispiel', tone: 'geburtstag' as const, size: 11 };
  const termin = { text: '08:00 Schulung', tone: 'termin' as const };
  const exact = textWidth(head.text, 11) + textWidth(SEPARATOR, 13) + textWidth(termin.text, 13);
  expect(fitLines([head, termin], 1, exact, 13)[0].items).toHaveLength(2);
  expect(fitLines([head, termin], 1, exact - 1, 13)[0].more).toBe(1);
});

test('with a long first appointment the birthdays keep 40 % of line 1 and the first appointment stands next to them', () => {
  const head = { text: '🎂 Max Beispiel, Paul Beispiel, Erika Muster, Hans Beispiel', tone: 'geburtstag' as const, size: 11 };
  const rest = ['08:00 Schulung Beispiel mit sehr langem Titel', '10:00 Abnahme Brücke'].map((text) => ({ text, tone: 'termin' as const }));
  const [line] = withHead(head, rest, 1, 300, 13);
  expect(line.items[0].text.endsWith('…')).toBe(true);
  expect(textWidth(line.items[0].text, 11)).toBeLessThanOrEqual(0.4 * 300);
  expect(line.items[1].tone).toBe('termin');
  expect(line.items[1].text.startsWith('08:00')).toBe(true);
  expect(line.more).toBe(1);
});

// P5e-R1: Passen Geburtstage und erster Termin rechnerisch genau in die Zeile, darf ein Rest aus der Rundung die Namen nicht
// kürzen. Gefunden mit einer Suche: Bei diesen Werten ist die Breite minus Trenner und Termin um einen Hauch kleiner als die Namen.
test('the birthdays stay whole when they fit exactly next to the first appointment, despite rounding', () => {
  const head = { text: '🎂 Erika Muster, Max Beispiel', tone: 'geburtstag' as const, size: 11 };
  const cases = ['09:30 Zahnarzt', 'Runde Werkstatt', '08:00 Planung'];
  for (const text of cases) {
    const first = { text, tone: 'termin' as const };
    const exact = textWidth(head.text, 11) + textWidth(SEPARATOR, 13) + textWidth(text, 13);
    expect(withHead(head, [first], 1, exact, 13)).toEqual([{ items: [head, first], more: 0 }]);
    expect(withHead(head, [first, { text: 'Zweiter Termin', tone: 'termin' }], 2, exact, 13)[0].items[0]).toEqual(head);
  }
});

test('without appointments the birthdays may use the whole width, without birthdays withHead is fitLines', () => {
  const head = { text: '🎂 Max Beispiel, Paul Beispiel, Erika Muster', tone: 'geburtstag' as const, size: 11 };
  expect(textWidth(head.text, 11)).toBeGreaterThan(0.4 * 300);
  expect(withHead(head, [], 2, 300, 13)).toEqual([{ items: [head], more: 0 }]);
  const rest = ['08:00 Schulung', '10:00 Abnahme'].map((text) => ({ text, tone: 'termin' as const }));
  expect(withHead(undefined, rest, 2, 300, 13)).toEqual(fitLines(rest, 2, 300, 13));
});

test('with two lines the appointments continue in line 2 in full width', () => {
  const head = { text: '🎂 Max Beispiel, Paul Beispiel, Erika Muster, Hans Beispiel', tone: 'geburtstag' as const, size: 11 };
  const rest = ['08:00 Schulung Beispiel mit sehr langem Titel', '10:00 Abnahme Brücke', '12:00 Mittag'].map((text) => ({ text, tone: 'termin' as const }));
  const lines = withHead(head, rest, 2, 300, 13);
  expect(lines).toHaveLength(2);
  expect(lines[0].items[1].text.startsWith('08:00')).toBe(true);
  expect(lines[0].more).toBe(0);
  expect(lines[1].items.map((i) => i.text)).toEqual(['10:00 Abnahme Brücke', '12:00 Mittag']);
  expect(textWidth(lines[1].items.map((i) => i.text).join(SEPARATOR), 13)).toBeLessThanOrEqual(300);
});

test('only an anniversary and a long first appointment: the entry starts with a heart and keeps 40 %', () => {
  const head = geburtstagItem([{ date: '2026-10-29', name: 'Anna und Ben Beispiel mit einem sehr langen Namen und noch mehr', art: 'Jahrestag' }], 11)!;
  const rest = [{ text: '08:00 Schulung Beispiel mit sehr langem Titel', tone: 'termin' as const }];
  const [line] = withHead(head, rest, 1, 300, 13);
  expect(line.items[0].text.startsWith('♥')).toBe(true);
  expect(line.items[0].text.endsWith('…')).toBe(true);
  expect(textWidth(line.items[0].text, 11)).toBeLessThanOrEqual(0.4 * 300);
  expect(line.items[1].text.startsWith('08:00 Schulung')).toBe(true);
});

test('the birthdays are only shortened as far as the first appointment needs; with two free lines both stand whole one below the other', () => {
  const head = { text: '🎂 Max Beispiel, Paul Beispiel, Erika Muster, Hans Beispiel', tone: 'geburtstag' as const, size: 11 };
  const rest = ['08:00 Abstimmung', '10:00 Abnahme Brücke'].map((text) => ({ text, tone: 'termin' as const }));
  // Eine Zeile: Platz bleibt für Trenner, ersten Termin und „ +1“. Der Eintrag bekommt mehr als 40 %, der Termin steht ganz da.
  const [one] = withHead(head, rest, 1, 396, 13);
  expect(one.items.map((i) => i.text)).toEqual(['🎂 Max Beispiel, Paul Beispiel, Erika Mus…', '08:00 Abstimmung']);
  expect(one.more).toBe(1);
  // Zwei Zeilen: Nebeneinander passen Eintrag und erster Termin nicht, untereinander schon. Dann wird nichts gekürzt.
  expect(withHead(head, rest, 2, 396, 13).map((l) => [lineText(l), l.more])).toEqual([
    ['🎂 Max Beispiel, Paul Beispiel, Erika Muster, Hans Beispiel', 0],
    ['08:00 Abstimmung · 10:00 Abnahme Brücke', 0],
  ]);
});

test('with two free lines the whole entry and the whole first appointment win, later appointments may go into +N', () => {
  const head = { text: '🎂 Max Beispiel, Erika Muster, Paul Beispiel', tone: 'geburtstag' as const, size: 11 };
  const rest = ['08:00 Abstimmung Werkstatt', '10:00 Abnahme Brücke', '12:00 Mittag'].map((text) => ({ text, tone: 'termin' as const }));
  expect(withHead(head, rest, 2, 396, 13).map((l) => [lineText(l), l.more])).toEqual([
    ['🎂 Max Beispiel, Erika Muster, Paul Beispiel', 0],
    ['08:00 Abstimmung Werkstatt · 10:00 Abnahme Brücke', 1],
  ]);
});

test('with two lines variant C stays when the entry and the first appointment would not both stand whole one below the other', () => {
  // Der erste Termin passt allein in Zeile 2, aber nicht mit „ +1“: Untereinander würde er gekürzt.
  const head = { text: '🎂 Max Beispiel, Paul Beispiel', tone: 'geburtstag' as const, size: 11 };
  const rest = ['08:00 Koordinationsbesprechung Brücke mit Baufirma Ost', '10:00 Abnahme Brücke'].map((text) => ({ text, tone: 'termin' as const }));
  expect(fitLines([head, ...rest], 2, 396, 13)[1].items[0].text.endsWith('…')).toBe(true);
  const lines = withHead(head, rest, 2, 396, 13);
  expect(lines.map((l) => [lineText(l), l.more])).toEqual([
    ['🎂 Max Beispiel, Paul Beisp… · 08:00 Koordinationsbesprechung…', 0],
    ['10:00 Abnahme Brücke', 0],
  ]);
  expect(textWidth(lines[0].items[0].text, 11)).toBeLessThanOrEqual(0.4 * 396);
  // Der Eintrag passt nicht einmal allein in eine Zeile: Er wird nur so weit gekürzt, wie der erste Termin es braucht
  // (mit zwei Zeilen ohne „ +1“), vor der Ellipse steht kein Komma.
  const six = { text: '🎂 Max Beispiel, Erika Muster, Paul Beispiel, Anna Beispiel, Ben Beispiel, Lena Muster', tone: 'geburtstag' as const, size: 11 };
  const two = ['08:00 Abstimmung', '10:00 Abnahme Brücke'].map((text) => ({ text, tone: 'termin' as const }));
  expect(withHead(six, two, 2, 396, 13).map((l) => [lineText(l), l.more])).toEqual([
    ['🎂 Max Beispiel, Erika Muster, Paul Beispiel… · 08:00 Abstimmung', 0],
    ['10:00 Abnahme Brücke', 0],
  ]);
});

test('exactly at the limit variant C keeps the first appointment whole, rounding does not shorten it', () => {
  const head = { text: '🎂 Max Beispiel, Paul Beispiel', tone: 'geburtstag' as const, size: 11 };
  const [first, second] = ['08:00 Abstimmung', '09:30 Zahnarzt'].map((text) => ({ text, tone: 'termin' as const }));
  // Die Breite ist genau Eintrag, Trenner und erster Termin (dazu „ +1“, wenn ein zweiter folgt). Beim Rechnen mit
  // Gleitkommazahlen bleibt davon ein winziger Rest, der den Termin nicht kürzen darf.
  const exact = textWidth(head.text, 11) + textWidth(SEPARATOR, 13) + textWidth(first.text, 13);
  expect(withHead(head, [first], 1, exact, 13)).toEqual([{ items: [head, first], more: 0 }]);
  expect(withHead(head, [first, second], 1, exact + textWidth(moreLabel(1), 13), 13)).toEqual([{ items: [head, first], more: 1 }]);
});

test('with room in line 1 nothing is shortened, with one line and with two', () => {
  const head = { text: '🎂 Max Beispiel, Paul Beispiel', tone: 'geburtstag' as const, size: 11 };
  const termin = { text: '08:00 Abstimmung', tone: 'termin' as const };
  for (const lines of [1, 2]) expect(withHead(head, [termin], lines, 396, 13)).toEqual([{ items: [head, termin], more: 0 }]);
  // Wie am 29.10. mit einer Priorität: eine Zeile und zwei Termine. Geburtstag und Jahrestag stehen ganz da, der zweite Termin in „+1“.
  const feier = { text: '🎂 Max Beispiel ♥ Anna und Ben Beispiel', tone: 'geburtstag' as const, size: 11 };
  const rest = ['09:30 Zahnarzt', '14:00 Runde Werkstatt'].map((text) => ({ text, tone: 'termin' as const }));
  expect(withHead(feier, rest, 1, 396, 13)).toEqual([{ items: [feier, rest[0]], more: 1 }]);
});

test('alone on two lines the birthday entry wraps after a name, behind one cake, the last line ends with an ellipsis if needed', () => {
  const wrap = (text: string) => withHead({ text, tone: 'geburtstag', size: 9 }, [], 2, 92, 10.5);
  const cases: [string, string[]][] = [
    ['🎂 Max Beispiel, Paul Beispiel', ['🎂 Max Beispiel,', 'Paul Beispiel']],
    ['🎂 Max Beispiel, Paul Beispiel, Erika Muster', ['🎂 Max Beispiel,', 'Paul Beispiel, Erik…']],
    ['🎂 Max Beispiel ♥ Anna und Ben Beispiel', ['🎂 Max Beispiel', '♥ Anna und Ben Bei…']],
    // Passt nicht einmal der erste Name in Zeile 1, wird er gekürzt, und Zeile 2 beginnt mit dem nächsten Namen.
    ['🎂 Maximilian Beispielmann, Paul Beispiel', ['🎂 Maximilian Beis…', 'Paul Beispiel']],
    // Ein einzelner Name bricht nicht um.
    ['🎂 Maximilian Beispielmann-Musterfrau', ['🎂 Maximilian Beis…']],
  ];
  for (const [text, want] of cases) {
    const lines = wrap(text);
    expect(lines.map(lineText)).toEqual(want);
    for (const l of lines) {
      expect(l.items).toHaveLength(1);
      expect(l.items[0]).toMatchObject({ tone: 'geburtstag', size: 9 });
      expect(l.more).toBe(0);
      expect(textWidth(l.items[0].text, 9)).toBeLessThanOrEqual(92);
    }
  }
});

test('alone on one line the birthday entry is shortened as before', () => {
  const head = { text: '🎂 Max Beispiel, Erika Muster, Paul Beispiel, Anna Beispiel, Ben Beispiel, Lena Muster', tone: 'geburtstag' as const, size: 11 };
  expect(withHead(head, [], 1, 396, 13)).toEqual([{ items: [{ ...head, text: '🎂 Max Beispiel, Erika Muster, Paul Beispiel, Anna Beispiel, Ben Beis…' }], more: 0 }]);
});

test('a shortened entry has no comma before the ellipsis', () => {
  // Breit genug für „Max Beispiel,…“, aber nicht für „Max Beispiel, P…“.
  const [line] = fitLines([{ text: 'Max Beispiel, Paul Beispiel', tone: 'termin' }], 1, textWidth('Max Beispiel, P…', 13) - 1, 13);
  expect(line.items[0].text).toBe('Max Beispiel…');
});

test('when line 1 next to the birthdays has no room for an ellipse the appointments start in line 2', () => {
  const head = { text: 'a', tone: 'geburtstag' as const, size: 9 };
  const rest = [{ text: '08:00 Schulung', tone: 'termin' as const }];
  const lines = withHead(head, rest, 2, 14, 10.5);
  expect(lines[0]).toEqual({ items: [head], more: 0 });
  expect(lines[1].items[0].tone).toBe('termin');
  // Mit nur einer Zeile zählt `more` den Rest.
  expect(withHead(head, rest, 1, 14, 10.5)).toEqual([{ items: [head], more: 1 }]);
});

test('the day list names birthdays, anniversaries, appointments and priorities, leaving out what is 0', () => {
  expect(agendaInfo({ geburtstage: [geb('A'), geb('B', 'Jahrestag')], termine: [t('x'), t('y')], prioritaeten: [p('z')] })).toBe('1 Geburtstag, 1 Jahrestag, 2 Termine, 1 Priorität');
  expect(agendaInfo({ geburtstage: [geb('A'), geb('B'), geb('C', 'Jahrestag'), geb('D', 'Jahrestag')], termine: [], prioritaeten: [] })).toBe('2 Geburtstage, 2 Jahrestage');
  expect(agendaInfo({ termine: [t('x')], prioritaeten: [p('y'), p('z'), p('w')] })).toBe('1 Termin, 3 Prioritäten');
  expect(agendaInfo({ termine: [t('x')], prioritaeten: [] })).toBe('1 Termin');
  expect(agendaInfo({ termine: [], prioritaeten: [p('y'), p('z')] })).toBe('2 Prioritäten');
  expect(agendaInfo({ geburtstage: [], termine: [], prioritaeten: [] })).toBe('');
});

test('jahrTagZeilen puts the holiday first, then birthdays, Sperren IB, Sperren Lehne, appointments', () => {
  const termine = [{ date: '2027-01-06', allDay: false, start: '09:00', end: '10:00', title: 'Abstimmung Beispiel' }];
  const t: JahrTag = { geburtstage: [{ date: '2027-01-06', name: 'Max Beispiel', art: 'Geburtstag' }], termine, sperrenIB: ['A'], sperrenLehne: ['B'] };
  expect(jahrTagZeilen('Heilige Drei Könige', t, 400, 10.5).flatMap((l) => l.items).map((i) => i.tone)).toEqual(['feiertag', 'geburtstag', 'sperre-ib', 'sperre-lehne', 'termin']);
  expect(jahrTagZeilen(undefined, t, 400, 10.5).flatMap((l) => l.items).map((i) => i.tone)).toEqual(['geburtstag', 'sperre-ib', 'sperre-lehne', 'termin']);
});

const leerTag: JahrTag = { geburtstage: [], termine: [], sperrenIB: [], sperrenLehne: [] };
/** Je Zeile ihr Text mit Trennern und ihr „+N“. */
const zeilenText = (lines: { items: AgendaItem[]; more: number }[]) => lines.map((l) => [lineText(l), l.more]);

test('in the half year a holiday or a birthday stays whole in line 1 when long Sperren follow', () => {
  const lang = ['Muster Abschnitt 1 08:00-14:00', 'Muster Abschnitt 2 08:00-14:00'];
  for (const s of lang) expect(textWidth(s, 9.5)).toBeGreaterThan(120);
  // Kein „Christi…“ neben einer gekürzten Sperre: Der Name steht ganz in Zeile 1, die Sperren folgen darunter.
  expect(jahrTagZeilen('Christi Himmelfahrt', { ...leerTag, sperrenIB: lang }, 120, 9.5)[0]).toEqual({ items: [{ text: 'Christi Himmelfahrt', tone: 'feiertag' }], more: 0 });
  // Ebenso die Geburtstage: kein zweiter, gekürzter Eintrag daneben.
  const geburtstage = [{ date: '2027-05-06', name: 'Max Beispiel', art: 'Geburtstag' as const }];
  expect(jahrTagZeilen(undefined, { ...leerTag, geburtstage, sperrenIB: lang }, 120, 9.5)[0]).toEqual({ items: [{ text: '🎂 Max Beispiel', tone: 'geburtstag' }], more: 0 });
});

test('a Sperre alone that does not fit one line takes both: the part before the time, then the time', () => {
  expect(jahrTagZeilen(undefined, { ...leerTag, sperrenIB: ['Muster Abschnitt 1 08:00-14:00'] }, 120, 9.5)).toEqual([
    { items: [{ text: 'Muster Abschnitt 1', tone: 'sperre-ib' }], more: 0 },
    { items: [{ text: '08:00-14:00', tone: 'sperre-ib' }], more: 0 },
  ]);
  // Passt auch der Teil davor nicht, wird er gekürzt. Die Zeit steht ganz in Zeile 2, in der Farbe der Sperre.
  const lang = jahrTagZeilen(undefined, { ...leerTag, sperrenLehne: ['Muster Abschnitt mit einem sehr langen Anzeigetext ab 22:00'] }, 120, 9.5);
  expect(lang).toHaveLength(2);
  expect(lang[0].items[0]).toMatchObject({ tone: 'sperre-lehne' });
  expect(lang[0].items[0].text.startsWith('Muster Abschnitt')).toBe(true);
  expect(lang[0].items[0].text.endsWith('…')).toBe(true);
  expect(textWidth(lang[0].items[0].text, 9.5)).toBeLessThanOrEqual(120);
  expect(lang[1]).toEqual({ items: [{ text: 'ab 22:00', tone: 'sperre-lehne' }], more: 0 });
});

test('a shortened Sperre keeps its whole time, shortened is the part before it', () => {
  // Zwei lange Sperren an einem Tag: Jede Zeile endet mit der ganzen Zeit.
  const zwei = jahrTagZeilen(undefined, { ...leerTag, sperrenIB: ['Muster Abschnitt 1 08:00-14:00'], sperrenLehne: ['Beispielstrecke Nord bis 06:00'] }, 120, 9.5);
  expect(zeilenText(zwei)).toEqual([
    ['Muster Ab… 08:00-14:00', 0],
    ['Beispielstrec… bis 06:00', 0],
  ]);
  // Ein Feiertag und eine lange Sperre: Zeile 2 endet mit der ganzen Zeit.
  expect(zeilenText(jahrTagZeilen('Christi Himmelfahrt', { ...leerTag, sperrenIB: ['Muster Abschnitt 3 ab 22:00'] }, 120, 9.5))).toEqual([
    ['Christi Himmelfahrt', 0],
    ['Muster Absch… ab 22:00', 0],
  ]);
  // In der letzten Zeile passt „ +N“ mit, die Zeit bleibt ganz.
  const viele = jahrTagZeilen(undefined, { ...leerTag, sperrenIB: ['Muster Abschnitt 1 08:00-14:00', 'Muster Abschnitt 2 08:00-14:00', 'Muster Abschnitt 3 08:00-14:00'] }, 120, 9.5);
  expect(zeilenText(viele)).toEqual([
    ['Muster Ab… 08:00-14:00', 0],
    ['Muster… 08:00-14:00', 1],
  ]);
  for (const l of [...zwei, ...viele]) expect(textWidth(lineText(l) + (l.more > 0 ? moreLabel(l.more) : ''), 9.5)).toBeLessThanOrEqual(120);
});

test('a Sperre text without a time in the form of the lists is shortened as before', () => {
  // Ohne Zeit oder mit einer Zeit, die nicht HH:MM ist: gekürzt am Ende, eine Zeile, wie bisher.
  for (const text of ['Muster Abschnitt mit einem sehr langen Anzeigetext', 'Muster Abschnitt 1 früh-spät', 'Muster Abschnitt 1 8:00-14:00']) {
    const lines = jahrTagZeilen(undefined, { ...leerTag, sperrenIB: [text] }, 120, 9.5);
    expect(lines).toEqual(fitLines([{ text, tone: 'sperre-ib' }], 2, 120, 9.5));
    expect(lines).toHaveLength(1);
    expect(lines[0].items[0].text.endsWith('…')).toBe(true);
  }
});

test('jahrTagInfo names Sperren and counts the rest', () => {
  const termin = (start: string) => ({ date: '2027-03-01', allDay: false, start, end: '10:00', title: 'Abstimmung Beispiel', place: undefined, source: undefined });
  expect(jahrTagInfo({ geburtstage: [{ date: '2027-03-01', name: 'Max Beispiel', art: 'Geburtstag' }], termine: [termin('08:00'), termin('09:00')], sperrenIB: ['Muster Abschnitt 1 08:00-14:00'], sperrenLehne: [] }))
    .toBe('1 Geburtstag, Sperre IB: Muster Abschnitt 1 08:00-14:00, 2 Termine');
  expect(jahrTagInfo({ geburtstage: [], termine: [], sperrenIB: [], sperrenLehne: ['Beispielstrecke Nord'] })).toBe('Sperre Lehne: Beispielstrecke Nord');
  expect(jahrTagInfo({ geburtstage: [], termine: [], sperrenIB: [], sperrenLehne: [] })).toBe('');
});
